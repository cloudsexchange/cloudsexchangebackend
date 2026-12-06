import { Redis } from "@upstash/redis";
import type { LiveTrade } from "./live";

/**
 * Consumer for the standalone Railway Solana indexer.
 *
 * The worker publishes bounded, newest-first JSON records to Upstash Redis over
 * its public REST endpoint, which Vercel can reach without Railway private
 * networking. This adapter polls only while a live SSE subscriber exists, so a
 * quiet app does not spend Redis commands.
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
  lastEventAt?: string | null;
  lastTradeAt?: string | null;
  lastSignature?: string | null;
  lastTokenMint?: string | null;
  redis?: string;
  mode?: string;
  tradesKey?: string | null;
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
  onStatus?: (status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
  /** Return false to skip polling (for example when no SSE listener is open). */
  active: () => boolean;
}

export interface RemoteSolanaHandle {
  available: boolean;
  stop: () => void;
}

interface WorkerRecord {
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

const DEFAULT_TRADES_KEY = "clouds:solana:trades";
const DEFAULT_HEALTH_KEY = "clouds:worker:solana:health";
const MAX_SEEN = 10_000;
const MAX_TRADE_AGE_MS = 15 * 60_000;
const TOKEN_HINT_INTERVAL_MS = 30_000;

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

function tradesKey(): string {
  return process.env.SOLANA_INDEXER_TRADES_KEY?.trim() || DEFAULT_TRADES_KEY;
}

function healthKey(): string {
  return process.env.SOLANA_INDEXER_HEALTH_KEY?.trim() || DEFAULT_HEALTH_KEY;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseTrade(raw: string): LiveTrade | null {
  let record: WorkerRecord;
  try {
    record = JSON.parse(raw) as WorkerRecord;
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
  return {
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

export function startRemoteSolanaIndexer(handlers: RemoteSolanaHandlers): RemoteSolanaHandle {
  const config = redisConfig();
  if (!config) {
    const detail = "External Solana indexer selected but UPSTASH_REDIS_REST_URL/TOKEN are missing.";
    console.warn(JSON.stringify({ level: "warn", message: detail }));
    handlers.onStatus?.("error", detail);
    return { available: false, stop: () => undefined };
  }

  const redis = new Redis({ ...config, automaticDeserialization: false });
  const key = tradesKey();
  const health = healthKey();
  const pollMs = Math.max(1_000, Math.min(30_000, Number(process.env.SOLANA_INDEXER_POLL_MS) || 4_000));
  const seen = new Set<string>();
  const tokenHints = new Map<string, number>();
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let lastStatus = "";
  let lastErrorLog = 0;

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

  async function pollTrades(): Promise<void> {
    if (stopped) return;
    if (!handlers.active()) {
      pollTimer = setTimeout(() => void pollTrades(), pollMs);
      return;
    }
    try {
      const raw = await redis.lrange<string>(key, 0, 199);
      const records = raw
        .map(parseTrade)
        .filter((trade): trade is LiveTrade => trade != null)
        .reverse();
      const now = Date.now();
      for (const trade of records) {
        const age = now - new Date(trade.timestamp).getTime();
        if (age > MAX_TRADE_AGE_MS) continue;
        const id = `${trade.txHash}:${trade.side}:${trade.tokenAddress}`;
        if (seen.has(id)) continue;
        remember(id);
        handlers.onTrade(trade);

        const tokenKey = trade.tokenAddress;
        const lastHint = tokenHints.get(tokenKey) ?? 0;
        if (now - lastHint > TOKEN_HINT_INTERVAL_MS) {
          tokenHints.set(tokenKey, now);
          handlers.onToken("solana", trade.tokenAddress, "helius-worker");
        }
      }
    } catch (error) {
      const now = Date.now();
      if (now - lastErrorLog > 60_000) {
        lastErrorLog = now;
        console.warn(JSON.stringify({
          level: "warn",
          message: "Failed to read Solana indexer trades from Redis",
          detail: error instanceof Error ? error.message : String(error),
        }));
      }
      status("error", "Redis trade read failed");
    }
    if (!stopped) pollTimer = setTimeout(() => void pollTrades(), pollMs);
  }

  async function pollHealth(): Promise<void> {
    if (stopped) return;
    const report = await readHealth(redis, health);
    if (!report.configured) return;
    if (report.fresh && report.health?.connected) {
      const trades = report.health.counters?.trades ?? 0;
      status("open", `external worker · ${trades} trades`);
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
  void pollTrades();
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
