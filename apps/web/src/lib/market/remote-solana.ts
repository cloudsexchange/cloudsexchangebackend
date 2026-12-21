import { Redis } from "@upstash/redis";
import { instrumentRedis } from "@/lib/redis-ops";
import type { LiveTrade } from "./live";
import type { Candle } from "./types";

/**
 * Consumer for the standalone Railway Solana indexer.
 *
 * The worker publishes bounded, newest-first JSON records to Upstash Redis over
 * its public REST endpoint, which Vercel can reach without Railway private
 * networking. This adapter polls only while a live SSE subscriber exists, so a
 * quiet app does not spend Redis commands.
 *
 * Two keys are read:
 *  - `clouds:solana:events` (v2) — every decoded event (BUY/SELL, NEW_TOKEN,
 *    NEW_POOL, NEW_PAIR, INITIAL_LIQUIDITY, PRICE_UPDATE, LIQUIDITY_UPDATE).
 *  - `clouds:solana:trades` (v1) — swap-only projection, kept as a fallback
 *    for workers deployed before the events key existed.
 */

export interface WorkerHealth {
  ok?: boolean;
  service?: string;
  version?: string;
  workerId?: string;
  pid?: number;
  status?: string;
  startedAt?: string;
  uptimeSec?: number;
  connected?: boolean;
  connectedAt?: string | null;
  /** Per-feed liveness reported by the worker. */
  feeds?: { helius?: boolean; pumpportal?: boolean };
  subscriptions?: { requested?: number; acknowledged?: number };
  solPriceUsd?: number | null;
  solPriceUpdatedAt?: string | null;
  counters?: Record<string, number>;
  queue?: Record<string, number>;
  latency?: Record<string, number | null>;
  lastEventAt?: string | null;
  lastTradeAt?: string | null;
  lastSignature?: string | null;
  lastTokenMint?: string | null;
  wsHost?: string;
  wsEndpoints?: number;
  redis?: string;
  mode?: string;
  pumpportal?: string;
  /** PumpPortal API-key presence / metered trade-watch state (diagnostics). */
  pumpportalKeyConfigured?: boolean;
  pumppointerTradeBlocked?: boolean;
  pumpportalKeyFingerprint?: string | null;
  pumpportalLastReject?: string | null;
  /** Mobula enrichment worker stats (requests/day budget, queue depth, errors). */
  mobula?: {
    startedAt?: string;
    requests?: number;
    ok?: number;
    missing?: number;
    failed?: number;
    ratelimited?: number;
    retries?: number;
    expired?: number;
    queueDepth?: number;
    dailyRequests?: number;
    lastError?: string | null;
    lastLatencyMs?: number | null;
  } | null;
  tradesKey?: string | null;
  eventsKey?: string | null;
  heartbeatAt?: string;
}

export interface WorkerHealthReport {
  configured: boolean;
  fresh: boolean;
  ageMs: number | null;
  key: string | null;
  health: WorkerHealth | null;
}

export interface RemoteSolanaHandlers {
  onTrade: (trade: LiveTrade) => void;
  onToken: (chain: string, address: string, source: string) => void;
  /** A NEW_TOKEN / NEW_POOL / NEW_PAIR event decoded by the worker. */
  onDiscovery?: (event: {
    chain: string;
    tokenAddress: string;
    poolAddress: string | null;
    type: string;
    at: number | null;
  }) => void;
  onStatus?: (status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
  /** Latest worker heartbeat (fresh flag false when stale/missing). */
  onWorkerHealth?: (health: WorkerHealth | null, fresh: boolean) => void;
  /** Return false to skip polling (for example when no SSE listener is open). */
  active: () => boolean;
}

export interface RemoteSolanaHandle {
  available: boolean;
  stop: () => void;
}

interface WorkerEventRecord {
  v?: number;
  workerId?: string;
  publishedAt?: string;
  receivedAt?: string | null;
  event?: {
    type?: string;
    category?: string;
    signature?: string;
    tokenMint?: string | null;
    poolAddress?: string | null;
    side?: string | null;
    priceUsd?: number | null;
    volumeUsd?: number | null;
    baseAmount?: number | null;
    quoteAmount?: number | null;
    wallet?: string | null;
    blockTime?: number | null;
    programLabel?: string | null;
  };
}

interface WorkerTradeRecord {
  v?: number;
  workerId?: string;
  publishedAt?: string;
  trade?: {
    chain?: string;
    tokenAddress?: string;
    poolAddress?: string | null;
    txHash?: string;
    side?: string;
    priceUsd?: number | null;
    volumeUsd?: number | null;
    baseAmount?: number | null;
    quoteAmount?: number | null;
    wallet?: string | null;
    timestamp?: string;
    ingestedAt?: string;
  };
}

type ParsedRecord =
  | { kind: "trade"; id: string; trade: LiveTrade }
  | { kind: "discovery"; id: string; tokenMint: string; poolAddress: string | null; type: string; at: number | null };

const DEFAULT_TRADES_KEY = "clouds:solana:trades";
const DEFAULT_EVENTS_KEY = "clouds:solana:events";
const DEFAULT_HEALTH_KEY = "clouds:worker:solana:health";
const MAX_SEEN = 20_000;
const MAX_EVENT_AGE_MS = 15 * 60_000;
const TOKEN_HINT_INTERVAL_MS = 30_000;
/** Max stream entries per poll; a burst larger than this is picked up next tick. */
const STREAM_BATCH = 500;
/**
 * First contact only needs the newest window: entries are packed with many
 * events each, and anything older than MAX_EVENT_AGE_MS is discarded anyway.
 */
const STREAM_FIRST_BATCH = 120;

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

function tradesKey(): string {
  return process.env.SOLANA_INDEXER_TRADES_KEY?.trim() || DEFAULT_TRADES_KEY;
}

function eventsKey(): string {
  return process.env.SOLANA_INDEXER_EVENTS_KEY?.trim() || DEFAULT_EVENTS_KEY;
}

/**
 * Stream key the worker appends to. Derived from the events key so a custom
 * key needs no second variable; override only for unusual deployments.
 */
function eventsStreamKey(): string {
  return process.env.SOLANA_INDEXER_EVENTS_STREAM_KEY?.trim() || `${eventsKey()}:stream`;
}

/** Upstash returns [id, [field, value, ...]] entries with deserialization off. */
export function streamEntryEvent(entry: unknown): string | null {
  if (!Array.isArray(entry) || entry.length < 2) return null;
  const fields = entry[1];
  if (!Array.isArray(fields)) return null;
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (fields[index] === "e" && typeof fields[index + 1] === "string") return fields[index + 1] as string;
  }
  return null;
}

/**
 * Expand one stream entry into event payloads. The worker packs several events
 * per XADD to keep command billing low, writing a JSON array; single-event
 * entries from older workers stay plain JSON objects.
 */
export function streamEntryEvents(entry: unknown): string[] {
  const payload = streamEntryEvent(entry);
  if (!payload) return [];
  if (!payload.startsWith("[")) return [payload];
  try {
    const parsed = JSON.parse(payload) as unknown;
    if (!Array.isArray(parsed)) return [payload];
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string") out.push(item);
      else if (item && typeof item === "object") out.push(JSON.stringify(item));
    }
    return out;
  } catch {
    return [payload];
  }
}

function healthKey(): string {
  return process.env.SOLANA_INDEXER_HEALTH_KEY?.trim() || DEFAULT_HEALTH_KEY;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseTradeRecord(raw: string): ParsedRecord | null {
  let record: WorkerTradeRecord;
  try {
    record = JSON.parse(raw) as WorkerTradeRecord;
  } catch {
    return null;
  }
  const t = record.trade;
  if (!t || t.chain !== "solana") return null;
  if (typeof t.tokenAddress !== "string" || t.tokenAddress.length < 20) return null;
  if (typeof t.txHash !== "string" || t.txHash.length < 20) return null;
  if (t.side !== "buy" && t.side !== "sell") return null;
  if (typeof t.timestamp !== "string") return null;
  const timestampMs = new Date(t.timestamp).getTime();
  if (!Number.isFinite(timestampMs)) return null;
  const trade: LiveTrade = {
    chain: "solana",
    tokenAddress: t.tokenAddress,
    poolAddress: typeof t.poolAddress === "string" ? t.poolAddress : null,
    txHash: t.txHash,
    side: t.side,
    priceUsd: finite(t.priceUsd),
    volumeUsd: finite(t.volumeUsd),
    baseAmount: finite(t.baseAmount),
    quoteAmount: finite(t.quoteAmount),
    wallet: typeof t.wallet === "string" ? t.wallet : null,
    timestamp: t.timestamp,
    ingestedAt: typeof t.ingestedAt === "string" ? t.ingestedAt : new Date().toISOString(),
  };
  return { kind: "trade", id: `${trade.txHash}:${trade.side}:${trade.tokenAddress}`, trade };
}

function parseEventRecord(raw: string): ParsedRecord | null {
  let record: WorkerEventRecord;
  try {
    record = JSON.parse(raw) as WorkerEventRecord;
  } catch {
    return null;
  }
  const e = record.event;
  if (!e || typeof e.signature !== "string" || e.signature.length < 20) return null;
  if (typeof e.tokenMint !== "string" || e.tokenMint.length < 20) return null;

  if (e.type === "BUY" || e.type === "SELL") {
    const side = e.type === "BUY" ? "buy" : "sell";
    const blockTime = typeof e.blockTime === "number" ? e.blockTime : null;
    const timestamp = blockTime != null
      ? new Date(blockTime * 1_000).toISOString()
      : typeof record.receivedAt === "string"
        ? record.receivedAt
        : typeof record.publishedAt === "string"
          ? record.publishedAt
          : null;
    if (!timestamp) return null;
    const trade: LiveTrade = {
      chain: "solana",
      tokenAddress: e.tokenMint,
      poolAddress: typeof e.poolAddress === "string" ? e.poolAddress : null,
      txHash: e.signature,
      side,
      priceUsd: finite(e.priceUsd),
      volumeUsd: finite(e.volumeUsd),
      baseAmount: finite(e.baseAmount),
      quoteAmount: finite(e.quoteAmount),
      wallet: typeof e.wallet === "string" ? e.wallet : null,
      timestamp,
      ingestedAt: typeof record.publishedAt === "string" ? record.publishedAt : new Date().toISOString(),
    };
    return { kind: "trade", id: `${trade.txHash}:${trade.side}:${trade.tokenAddress}`, trade };
  }

  if (e.type === "NEW_TOKEN" || e.type === "NEW_POOL" || e.type === "NEW_PAIR") {
    const blockTime = typeof e.blockTime === "number" ? e.blockTime * 1_000 : null;
    const received = typeof record.receivedAt === "string" ? new Date(record.receivedAt).getTime() : NaN;
    return {
      kind: "discovery",
      id: `${e.signature}:${e.type}:${e.tokenMint}`,
      tokenMint: e.tokenMint,
      poolAddress: typeof e.poolAddress === "string" ? e.poolAddress : null,
      type: e.type,
      at: blockTime ?? (Number.isFinite(received) ? received : null),
    };
  }

  // PRICE_UPDATE / LIQUIDITY_UPDATE / INITIAL_LIQUIDITY are carried on the
  // same swap or pool-creation transaction and must not double-count trades.
  return null;
}

/** A heartbeat older than this is stale; small negative age is clock skew. */
export const HEALTH_MAX_AGE_MS = 45_000;
/** Worker and Vercel clocks differ by a few hundred ms; tolerate a minute. */
export const HEALTH_MAX_FUTURE_SKEW_MS = 60_000;

export function isHeartbeatFresh(ageMs: number | null): boolean {
  return ageMs != null && Number.isFinite(ageMs) && ageMs < HEALTH_MAX_AGE_MS && ageMs > -HEALTH_MAX_FUTURE_SKEW_MS;
}

async function readHealth(redis: Redis, key: string): Promise<WorkerHealthReport> {
  try {
    const raw = await redis.get<string>(key);
    if (!raw) return { configured: true, fresh: false, ageMs: null, key, health: null };
    const health = JSON.parse(raw) as WorkerHealth;
    const heartbeatMs = health.heartbeatAt ? new Date(health.heartbeatAt).getTime() : NaN;
    const ageMs = Number.isFinite(heartbeatMs) ? Date.now() - heartbeatMs : null;
    return {
      configured: true,
      fresh: isHeartbeatFresh(ageMs),
      ageMs,
      key,
      health,
    };
  } catch {
    return { configured: true, fresh: false, ageMs: null, key, health: null };
  }
}

/** Read the worker's Redis heartbeat for the public diagnostics route. */
export async function readWorkerHealth(): Promise<WorkerHealthReport> {
  const config = redisConfig();
  if (!config) return { configured: false, fresh: false, ageMs: null, key: null, health: null };
  const redis = instrumentRedis(new Redis({ ...config, automaticDeserialization: false }));
  return readHealth(redis, healthKey());
}

let sharedRedis: Redis | null = null;
function sharedClient(): Redis | null {
  const config = redisConfig();
  if (!config) return null;
  if (!sharedRedis) sharedRedis = instrumentRedis(new Redis({ ...config, automaticDeserialization: false }));
  return sharedRedis;
}

interface TradeCacheEntry {
  at: number;
  trades: LiveTrade[];
}

/** One read serves every timeframe a client has open on the same instance. */
const tradeCache = new Map<string, TradeCacheEntry>();
const TRADE_CACHE_MS = 1_500;
const TRADE_READ = 400;

/**
 * Point-read of the worker's recent swaps for one mint. The in-memory
 * tradeBuffer only exists on the serverless instance that happens to poll
 * Redis, so REST routes (candles, trades) would see an empty "live" overlay
 * most of the time. Reading the swap projection directly gives every instance
 * the same fresh prints.
 *
 * Current workers keep a bounded per-mint list, so one small key read gives
 * this token's swaps. The global lists are fallbacks for older deployments;
 * scanning them (2,000 events, ~1 MB) per chart poll is what this replaced.
 */
export async function readWorkerTradesForToken(tokenAddress: string, limit = 300): Promise<LiveTrade[]> {
  if (typeof tokenAddress !== "string" || tokenAddress.length < 20) return [];
  const cached = tradeCache.get(tokenAddress);
  if (cached && Date.now() - cached.at < TRADE_CACHE_MS) return cached.trades.slice(0, limit);
  const redis = sharedClient();
  if (!redis) return [];
  try {
    const wanted = Math.max(limit, 200);
    let raw = await redis.lrange<string>(`${tradesKey()}:mint:${tokenAddress}`, 0, wanted - 1);
    let parse = parseTradeRecord;
    if (raw.length === 0) {
      raw = await redis.lrange<string>(tradesKey(), 0, TRADE_READ - 1);
    }
    if (raw.length === 0) {
      raw = await redis.lrange<string>(eventsKey(), 0, TRADE_READ - 1);
      parse = parseEventRecord;
    }
    const out: LiveTrade[] = [];
    for (const item of raw) {
      const record = parse(item);
      if (!record || record.kind !== "trade") continue;
      if (record.trade.tokenAddress !== tokenAddress) continue;
      out.push(record.trade);
      if (out.length >= wanted) break;
    }
    if (tradeCache.size > 200) tradeCache.clear();
    tradeCache.set(tokenAddress, { at: Date.now(), trades: out });
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

interface WorkerCandlePoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/**
 * Interest hash shared with the worker. Members are `<mint>:<intervalSec>`;
 * interval 0 means "token page open, keep its trade list" rather than a chart
 * interval. The worker persists candles and per-mint swaps only for fresh
 * members, so Redis writes scale with viewers instead of every launch.
 * Must match CANDLE_FOCUS_KEY in the indexer.
 */
const CANDLE_FOCUS_KEY = "clouds:solana:candle-focus";
/**
 * A chart polls every 1-3s; refreshing interest on every request would cost two
 * commands per poll. One write per minute keeps the worker's 180s freshness
 * window comfortably alive at a fraction of the cost.
 */
const FOCUS_WRITE_MS = 60_000;
const focusWrites = new Map<string, number>();

/**
 * Ask the worker to keep this (mint, interval) candle tail warm. Best effort:
 * a failed write only delays the tail, since the chart still merges live
 * trades and provider OHLCV.
 */
export async function noteCandleFocus(tokenAddress: string, intervalSec: number): Promise<void> {
  const redis = sharedClient();
  if (!redis || typeof tokenAddress !== "string" || tokenAddress.length < 20) return;
  if (!Number.isFinite(intervalSec) || intervalSec < 0) return;
  const member = `${tokenAddress}:${intervalSec}`;
  const now = Date.now();
  const last = focusWrites.get(member);
  if (last != null && now - last < FOCUS_WRITE_MS) return;
  if (focusWrites.size > 2_000) focusWrites.clear();
  focusWrites.set(member, now);
  try {
    await redis
      .pipeline()
      .hset(CANDLE_FOCUS_KEY, { [member]: now })
      .expire(CANDLE_FOCUS_KEY, 300)
      .exec();
  } catch {
    // Ignored — the chart falls back to trades + provider candles.
    focusWrites.delete(member);
  }
}

/**
 * Mark a token page as open so the worker keeps its recent swaps. Interval 0
 * is token-level interest: no candle key is written for it.
 */
export async function noteTokenFocus(tokenAddress: string): Promise<void> {
  return noteCandleFocus(tokenAddress, 0);
}

/**
 * Read the worker's aggregated OHLCV buckets for one mint + interval. The
 * indexer maintains these continuously from every decoded swap, so they
 * carry the live tail (and deeper recent history) that provider OHLCV and
 * the bounded trade lists cannot. Returns [] when absent or malformed.
 */
export async function readWorkerCandles(tokenAddress: string, intervalSec: number): Promise<Candle[]> {
  const redis = sharedClient();
  if (!redis || typeof tokenAddress !== "string" || tokenAddress.length < 20 || intervalSec <= 0) return [];
  try {
    const raw = await redis.get<string>(`clouds:solana:candles:${tokenAddress}:${intervalSec}`);
    if (!raw) return [];
    const points = JSON.parse(raw) as WorkerCandlePoint[];
    if (!Array.isArray(points)) return [];
    return points
      .filter(
        (p) =>
          Number.isFinite(p.t) && Number.isFinite(p.o) && Number.isFinite(p.h) &&
          Number.isFinite(p.l) && Number.isFinite(p.c),
      )
      .map((p) => ({ time: p.t, open: p.o, high: p.h, low: p.l, close: p.c, volume: p.v }));
  } catch {
    return [];
  }
}

export function startRemoteSolanaIndexer(handlers: RemoteSolanaHandlers): RemoteSolanaHandle {
  const config = redisConfig();
  if (!config) {
    const detail = "External Solana indexer selected but UPSTASH_REDIS_REST_URL/TOKEN are missing.";
    console.warn(JSON.stringify({ level: "warn", message: detail }));
    handlers.onStatus?.("error", detail);
    return { available: false, stop: () => undefined };
  }

  const redis = instrumentRedis(new Redis({ ...config, automaticDeserialization: false }));
  const eventKey = eventsKey();
  const streamKey = eventsStreamKey();
  const tradeKey = tradesKey();
  const health = healthKey();
  // Active SSE instances poll the Redis stream roughly once a second — the
  // practical floor for Upstash REST round-trips. The clamp still permits
  // faster polling for latency-sensitive deployments.
  const pollMs = Math.max(250, Math.min(30_000, Number(process.env.SOLANA_INDEXER_POLL_MS) || 1_000));
  // Serverless reality: the SSE stream instance has listeners, but REST routes
  // (/api/v1/market/live, /search) run in sibling instances with none. Poll at
  // a reduced cadence when idle so those snapshots still see worker events —
  // skipping entirely would leave search and REST snapshots permanently stale.
  const idlePollMs = Math.max(pollMs, Math.min(60_000, Number(process.env.SOLANA_INDEXER_IDLE_POLL_MS) || 20_000));
  const seen = new Set<string>();
  const tokenHints = new Map<string, number>();
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let lastStatus = "";
  let lastErrorLog = 0;
  let readEvents = true;
  /** Last stream id consumed; null until the stream is first read. */
  let lastStreamId: string | null = null;
  let streamDisabled = false;

  const status = (next: "connecting" | "open" | "error" | "closed", detail?: string) => {
    const signature = `${next}:${detail ?? ""}`;
    if (signature === lastStatus) return;
    lastStatus = signature;
    handlers.onStatus?.(next, detail);
  };

  const remember = (id: string) => {
    seen.add(id);
    if (seen.size <= MAX_SEEN) return;
    const oldest = seen.values().next().value;
    if (oldest) seen.delete(oldest);
  };

  /**
   * Fetch only unseen events. The stream is tailed from the last consumed id,
   * so a poll during a quiet market moves a few hundred bytes instead of the
   * whole 300-event list. Bounded lists remain a fallback for indexers that
   * predate the stream.
   */
  async function fetchRecords(): Promise<ParsedRecord[]> {
    if (!streamDisabled) {
      try {
        const first = lastStreamId === null;
        const entries = (first
          ? await redis.xrevrange(streamKey, "+", "-", STREAM_FIRST_BATCH)
          : await redis.xrange(streamKey, `(${lastStreamId}`, "+", STREAM_BATCH)) as unknown as string[][];
        if (!first || entries.length > 0) {
          const ordered = first ? [...entries].reverse() : entries;
          const parsed: ParsedRecord[] = [];
          for (const entry of ordered) {
            // A single entry may carry a batch of events (one XADD per flush).
            for (const raw of streamEntryEvents(entry)) {
              const record = parseEventRecord(raw);
              if (record) parsed.push(record);
            }
          }
          const newest = first ? entries[0] : entries[entries.length - 1];
          if (Array.isArray(newest) && typeof newest[0] === "string") lastStreamId = newest[0];
          return parsed;
        }
      } catch (error) {
        streamDisabled = true;
        console.warn(JSON.stringify({
          level: "warn",
          message: "Solana event stream unavailable; falling back to list reads",
          detail: error instanceof Error ? error.message : String(error),
        }));
      }
    }

    if (!readEvents) return [];
    const rawEvents = await redis.lrange<string>(eventKey, 0, 299);
    if (rawEvents.length > 0) {
      return rawEvents
        .map(parseEventRecord)
        .filter((record): record is ParsedRecord => record != null);
    }
    // Older workers only wrote the trades key; fall back without double-reads
    // once the events key is known to be populated.
    readEvents = false;
    const rawTrades = await redis.lrange<string>(tradeKey, 0, 199);
    return rawTrades
      .map(parseTradeRecord)
      .filter((record): record is ParsedRecord => record != null);
  }

  async function pollRecords(): Promise<void> {
    if (stopped) return;
    const active = handlers.active();
    try {
      const records = await fetchRecords();
      const now = Date.now();
      // Redis list is newest-first; reverse to apply oldest-first.
      for (const record of records.reverse()) {
        if (seen.has(record.id)) continue;
        remember(record.id);

        if (record.kind === "trade") {
          const age = now - new Date(record.trade.timestamp).getTime();
          if (age > MAX_EVENT_AGE_MS) continue;
          handlers.onTrade(record.trade);
          const tokenKey = record.trade.tokenAddress;
          const lastHint = tokenHints.get(tokenKey) ?? 0;
          if (now - lastHint > TOKEN_HINT_INTERVAL_MS) {
            tokenHints.set(tokenKey, now);
            handlers.onToken("solana", record.trade.tokenAddress, "helius-worker");
          }
          continue;
        }

        const lastHint = tokenHints.get(record.tokenMint) ?? 0;
        if (record.at != null && now - record.at > MAX_EVENT_AGE_MS) continue;
        handlers.onDiscovery?.({
          chain: "solana",
          tokenAddress: record.tokenMint,
          poolAddress: record.poolAddress,
          type: record.type,
          at: record.at,
        });
        if (now - lastHint > TOKEN_HINT_INTERVAL_MS) {
          tokenHints.set(record.tokenMint, now);
          handlers.onToken("solana", record.tokenMint, `helius-worker:${record.type.toLowerCase()}`);
        }
      }
    } catch (error) {
      const now = Date.now();
      if (now - lastErrorLog > 60_000) {
        lastErrorLog = now;
        console.warn(JSON.stringify({
          level: "warn",
          message: "Failed to read Solana indexer events from Redis",
          detail: error instanceof Error ? error.message : String(error),
        }));
      }
      status("error", "Redis event read failed");
    }
    if (!stopped) pollTimer = setTimeout(() => void pollRecords(), active ? pollMs : idlePollMs);
  }

  async function pollHealth(): Promise<void> {
    if (stopped) return;
    const report = await readHealth(redis, health);
    if (!report.configured) return;
    // Helius may be down or unkeyed while PumpPortal keeps the feed live, so
    // treat either socket as a working pipeline.
    const workerHealth = report.health;
    handlers.onWorkerHealth?.(report.fresh ? workerHealth : null, report.fresh);
    const feedUp = workerHealth?.connected === true || workerHealth?.feeds?.pumpportal === true;
    if (report.fresh && feedUp) {
      const trades = workerHealth?.counters?.trades ?? 0;
      const discoveries = workerHealth?.counters?.discoveries ?? 0;
      status("open", `external worker up — ${trades} trades, ${discoveries} discoveries`);
    } else if (report.fresh) {
      const pp = workerHealth?.pumpportal ? ` (PumpPortal: ${workerHealth.pumpportal.slice(0, 80)})` : "";
      status("error", `external worker reachable but no live feed connected${pp}`);
    } else if (workerHealth) {
      status("error", report.ageMs == null
        ? "external worker heartbeat has no timestamp"
        : `external worker heartbeat stale (${Math.max(0, Math.round(report.ageMs / 1000))}s)`);
    } else {
      status("error", "external worker heartbeat missing");
    }
  }

  status("connecting", "external worker");
  void pollHealth();
  void pollRecords();
  healthTimer = setInterval(() => void pollHealth(), 15_000);

  return {
    available: true,
    stop: () => {
      stopped = true;
      if (pollTimer) clearTimeout(pollTimer);
      if (healthTimer) clearInterval(healthTimer);
      status("closed", "external worker consumer stopped");
    },
  };
}
