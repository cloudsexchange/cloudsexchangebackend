import { Redis } from "@upstash/redis";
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
  redis?: string;
  mode?: string;
  pumpportal?: string;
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

async function readHealth(redis: Redis, key: string): Promise<WorkerHealthReport> {
  try {
    const raw = await redis.get<string>(key);
    if (!raw) return { configured: true, fresh: false, ageMs: null, key, health: null };
    const health = JSON.parse(raw) as WorkerHealth;
    const heartbeatMs = health.heartbeatAt ? new Date(health.heartbeatAt).getTime() : NaN;
    const ageMs = Number.isFinite(heartbeatMs) ? Date.now() - heartbeatMs : null;
    return {
      configured: true,
      fresh: ageMs != null && ageMs >= 0 && ageMs < 45_000,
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
  const redis = new Redis({ ...config, automaticDeserialization: false });
  return readHealth(redis, healthKey());
}

let sharedRedis: Redis | null = null;
function sharedClient(): Redis | null {
  const config = redisConfig();
  if (!config) return null;
  if (!sharedRedis) sharedRedis = new Redis({ ...config, automaticDeserialization: false });
  return sharedRedis;
}

/**
 * Point-read of the worker's trade stream for one mint. The in-memory
 * tradeBuffer only exists on the serverless instance that happens to poll
 * Redis, so REST routes (candles, trades) would see an empty "live" overlay
 * most of the time. Reading the bounded Redis lists directly gives every
 * instance the same fresh swaps the indexer just published.
 */
export async function readWorkerTradesForToken(tokenAddress: string, limit = 300): Promise<LiveTrade[]> {
  const redis = sharedClient();
  if (!redis || typeof tokenAddress !== "string" || tokenAddress.length < 20) return [];
  try {
    const rawEvents = await redis.lrange<string>(eventsKey(), 0, 1999);
    let records: ParsedRecord[];
    if (rawEvents.length > 0) {
      records = rawEvents
        .map(parseEventRecord)
        .filter((record): record is ParsedRecord => record != null);
    } else {
      const rawTrades = await redis.lrange<string>(tradesKey(), 0, 999);
      records = rawTrades
        .map(parseTradeRecord)
        .filter((record): record is ParsedRecord => record != null);
    }
    // Lists are newest-first; keep that order and cap per token.
    const out: LiveTrade[] = [];
    for (const record of records) {
      if (record.kind !== "trade" || record.trade.tokenAddress !== tokenAddress) continue;
      out.push(record.trade);
      if (out.length >= limit) break;
    }
    return out;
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

  const redis = new Redis({ ...config, automaticDeserialization: false });
  const eventKey = eventsKey();
  const tradeKey = tradesKey();
  const health = healthKey();
  const pollMs = Math.max(1_000, Math.min(30_000, Number(process.env.SOLANA_INDEXER_POLL_MS) || 4_000));
  // Serverless reality: the SSE stream instance has listeners, but REST routes
  // (/api/v1/market/live, /search) run in sibling instances with none. Poll at
  // a reduced cadence when idle so those snapshots still see worker events —
  // skipping entirely would leave search and REST snapshots permanently stale.
  const idlePollMs = Math.max(pollMs, Math.min(60_000, Number(process.env.SOLANA_INDEXER_IDLE_POLL_MS) || 15_000));
  const seen = new Set<string>();
  const tokenHints = new Map<string, number>();
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let lastStatus = "";
  let lastErrorLog = 0;
  let readEvents = true;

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

  async function pollRecords(): Promise<void> {
    if (stopped) return;
    const active = handlers.active();
    try {
      const rawEvents = readEvents ? await redis.lrange<string>(eventKey, 0, 299) : [];
      let records = rawEvents
        .map(parseEventRecord)
        .filter((record): record is ParsedRecord => record != null);

      // Older workers only wrote the trades key; fall back without double-reads
      // once the events key is known to be populated.
      if (rawEvents.length === 0) {
        readEvents = false;
        const rawTrades = await redis.lrange<string>(tradeKey, 0, 199);
        records = rawTrades
          .map(parseTradeRecord)
          .filter((record): record is ParsedRecord => record != null);
      } else {
        readEvents = true;
      }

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
    if (report.fresh && report.health?.connected) {
      const trades = report.health.counters?.trades ?? 0;
      const discoveries = report.health.counters?.discoveries ?? 0;
      status("open", `external worker · ${trades} trades · ${discoveries} discoveries`);
    } else if (report.health) {
      status("error", report.ageMs == null
        ? "external worker heartbeat has no timestamp"
        : `external worker heartbeat stale (${Math.round(report.ageMs / 1000)}s)`);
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
