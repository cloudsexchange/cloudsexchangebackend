import { Redis } from "@upstash/redis";
import { instrumentRedis } from "@/lib/redis-ops";
import type { LiveEvent, LiveTrade } from "./live";

/**
 * Cross-instance live-event bus.
 *
 * On serverless, exactly one warm instance is the feed leader: it polls
 * providers and holds the upstream sockets. Before this bus existed, only
 * that instance could emit LiveEvents to its own SSE subscribers — clients
 * pinned to any other instance saw the shared 60s snapshot hydration but no
 * live stream, which is why coin pages updated inconsistently.
 *
 * The leader XADDs each flushed event batch to a bounded Redis stream; every
 * other instance tails it with the same exclusive-range read pattern the
 * Solana worker feed uses. Upserts are idempotent merges and trade events
 * are deduplicated downstream by (txHash, side, timestamp), so overlap
 * between the bus and the worker feed is harmless.
 */

const STREAM_KEY = "clouds:live:events:v1";
const STREAM_MAXLEN = 2_000;
/** Entries per poll — a leader burst larger than this drains over ticks. */
const POLL_BATCH = 300;
const ACTIVE_POLL_MS = 1_200;
/** Idle cadence keeps non-SSE store state warm for REST reads without
 *  spending a command every second per warm instance. */
const IDLE_POLL_MS = 15_000;
const ERROR_BACKOFF_MS = 10_000;

let redis: Redis | null | undefined;
function client(): Redis | null {
  if (redis !== undefined) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  redis = url && token ? instrumentRedis(new Redis({ url, token, automaticDeserialization: false })) : null;
  return redis;
}

/** Publish one flushed batch. Fire-and-forget: never block ingestion. */
export function publishLiveEvents(events: LiveEvent[]): void {
  const r = client();
  if (!r || events.length === 0) return;
  // stats events are per-instance diagnostics, not market data — strip them
  // so subscribers never receive another instance's provider counters.
  const payload = events.filter((e) => e.type !== "stats");
  if (payload.length === 0) return;
  // A flush batch can exceed one entry under load; chunk instead of dropping
  // the tail, and sequence the writes so stream order matches flush order.
  const chunks: LiveEvent[][] = [];
  for (let i = 0; i < payload.length; i += POLL_BATCH) chunks.push(payload.slice(i, i + POLL_BATCH));
  void (async () => {
    for (const chunk of chunks) {
      await r.xadd(
        STREAM_KEY,
        "*",
        { e: JSON.stringify(chunk) },
        { trim: { type: "MAXLEN", threshold: STREAM_MAXLEN, comparison: "~" } },
      );
    }
  })().catch(() => undefined);
}

/**
 * Parse raw Upstash stream entries ([id, [field, value, ...]]) into live
 * events plus the newest consumed id. Exported for tests.
 */
export function parseLiveBusEntries(entries: unknown, first: boolean): { events: LiveEvent[]; lastId: string | null } {
  const events: LiveEvent[] = [];
  let lastId: string | null = null;
  if (!Array.isArray(entries)) return { events, lastId };
  const ordered = first ? [...entries].reverse() : entries;
  for (const entry of ordered) {
    const id = Array.isArray(entry) && typeof entry[0] === "string" ? entry[0] : null;
    const fields = Array.isArray(entry) ? entry[1] : null;
    if (!id || !Array.isArray(fields)) continue;
    for (let i = 0; i + 1 < fields.length; i += 2) {
      if (fields[i] !== "e" || typeof fields[i + 1] !== "string") continue;
      try {
        const parsed = JSON.parse(fields[i + 1] as string) as LiveEvent[];
        if (Array.isArray(parsed)) events.push(...parsed);
      } catch { /* malformed entry — skip */ }
    }
    lastId = id;
  }
  return { events, lastId };
}

/**
 * EVM trades are produced only on the feed leader (Alchemy sockets live in
 * startLeaderFeeds), so REST routes on sibling instances cannot see them in
 * memory. Mirror each print to a small per-token Redis list — the same role
 * the Solana worker's `*:mint:*` lists play — so candles/trades routes on any
 * instance get the live tail. Solana is excluded: the Railway worker already
 * publishes its own per-mint lists.
 */
const EVM_TRADE_PREFIX = "clouds:evm:trades:";
const EVM_TRADE_MAX = 200;
const EVM_TRADE_TTL_S = 600;

export function publishEvmTrade(trade: LiveTrade): void {
  const r = client();
  if (!r || trade.chain === "solana") return;
  const key = `${EVM_TRADE_PREFIX}${trade.chain}:${trade.tokenAddress}`;
  const payload = JSON.stringify(trade);
  void r
    .pipeline()
    .lpush(key, payload)
    .ltrim(key, 0, EVM_TRADE_MAX - 1)
    .expire(key, EVM_TRADE_TTL_S)
    .exec()
    .catch(() => undefined);
}

/** Recent mirrored EVM trades for one token, newest first. */
export async function readEvmTrades(chain: string, tokenAddress: string, limit = 200): Promise<LiveTrade[]> {
  const r = client();
  if (!r || chain === "solana") return [];
  try {
    const raw = await r.lrange<string>(`${EVM_TRADE_PREFIX}${chain}:${tokenAddress}`, 0, Math.max(limit, 50) - 1);
    const out: LiveTrade[] = [];
    for (const item of raw ?? []) {
      try {
        const trade = JSON.parse(item) as LiveTrade;
        if (trade && typeof trade.txHash === "string" && (trade.side === "buy" || trade.side === "sell")) {
          out.push(trade);
        }
      } catch { /* malformed entry — skip */ }
    }
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

export interface LiveBusHandlers {
  /** True while this instance holds feed leadership — it already emitted
   *  these events locally and must not re-apply its own writes. */
  isLeader: () => boolean;
  /** True while at least one SSE subscriber is attached locally. */
  active: () => boolean;
  onBatch: (events: LiveEvent[]) => void;
}

/**
 * Tail the leader's event stream. Runs for the lifetime of the feed; polls
 * fast while subscribers exist and slowly otherwise.
 */
export function startLiveBusConsumer(handlers: LiveBusHandlers): { stop: () => void } {
  let stopped = false;
  let lastId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoffUntil = 0;

  async function tick() {
    if (stopped) return;
    try {
      const r = client();
      if (r && !handlers.isLeader()) {
        const first = lastId === null;
        // First contact starts at the newest entries only — the shared
        // snapshot already covers anything older.
        const entries = (first
          ? await r.xrevrange(STREAM_KEY, "+", "-", POLL_BATCH)
          : await r.xrange(STREAM_KEY, `(${lastId}`, "+", POLL_BATCH)) as unknown as unknown[];
        if (Array.isArray(entries) && entries.length > 0) {
          const { events: batch, lastId: newestId } = parseLiveBusEntries(entries, first);
          if (newestId) lastId = newestId;
          if (batch.length > 0) handlers.onBatch(batch);
        }
      }
      backoffUntil = 0;
    } catch {
      backoffUntil = Date.now() + ERROR_BACKOFF_MS;
    }
    if (!stopped) {
      const delay = Date.now() < backoffUntil
        ? ERROR_BACKOFF_MS
        : handlers.active() ? ACTIVE_POLL_MS : IDLE_POLL_MS;
      timer = setTimeout(() => void tick(), delay);
    }
  }

  timer = setTimeout(() => void tick(), ACTIVE_POLL_MS);
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
