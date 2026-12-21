import { Redis } from "@upstash/redis";
import { instrumentRedis } from "@/lib/redis-ops";
import {
  MOBULA_PRICE_QUEUE_KEY,
  MOBULA_PRIORITY,
  MOBULA_QUEUE_KEY,
  MOBULA_RETRY_KEY,
  MOBULA_STATS_KEY,
  mobulaAddressKey,
  mobulaDayKey,
  mobulaBlockchain,
  mobulaMetaKey,
  mobulaPriceKey,
  mobulaScore,
  mobulaSeenKey,
  type MobulaPriceRecord,
  type MobulaTokenMeta,
} from "@clouds/core";
import { cacheGet, cacheSet } from "@/lib/cache";
import { readTokenEnrichment, upsertTokenEnrichment } from "@/lib/db/enrichment";

/**
 * Producer side of the Mobula enrichment pipeline.
 *
 * The Vercel app NEVER calls Mobula — it only enqueues deduplicated jobs onto
 * the shared Redis queue that the Railway solana-indexer drains under a strict
 * global rate limit. Everything here is best-effort: failures are swallowed so
 * enrichment can never break market pages.
 */

const redis =
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? instrumentRedis(new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
        automaticDeserialization: false,
        retry: { retries: 1, backoff: () => 150 },
      }))
    : null;

export { MOBULA_PRIORITY };

export interface MobulaStatsMeta {
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  poolAddress: string | null;
  dex: string | null;
  createdAt: string | null;
  launchpad: string | null;
  holders: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
}

/**
 * Enqueue a metadata enrichment job. Deduped per token via a SET NX marker so
 * bursts of events for the same mint collapse into one job. Returns silently
 * when Redis is unavailable or the chain is unsupported by Mobula.
 */
export async function enqueueMobulaMeta(
  chain: string,
  address: string,
  priority: number = MOBULA_PRIORITY.missingMeta,
): Promise<boolean> {
  if (!redis || !mobulaBlockchain(chain)) return false;
  try {
    const enqueuedAt = Date.now();
    const seen = mobulaSeenKey("meta", chain, address);
    const claimed = await redis.set(seen, "1", { nx: true, ex: 6 * 3600 });
    if (!claimed) return false;
    const member = JSON.stringify({
      v: 1,
      kind: "meta",
      chain,
      address,
      priority,
      enqueuedAt,
      attempts: 0,
    });
    await redis.zadd(MOBULA_QUEUE_KEY, { score: mobulaScore(priority, enqueuedAt), member });
    return true;
  } catch {
    return false;
  }
}

/** Full normalized Mobula record (metadata + socials + security flags + ATH/ATL). */
export async function readMobulaMeta(chain: string, address: string): Promise<MobulaTokenMeta | null> {
  try {
    const cachedMeta = await cacheGet<MobulaTokenMeta>(mobulaMetaKey(chain, address));
    if (cachedMeta) return cachedMeta;
    // Redis miss/expiry: fall back to the durable Supabase copy and repopulate
    // the fast cache so subsequent reads stay cheap.
    const persisted = await readTokenEnrichment(chain, mobulaAddressKey(chain, address), "mobula");
    if (persisted && typeof persisted === "object") {
      const meta = persisted as unknown as MobulaTokenMeta;
      if (meta.provider === "mobula") {
        await cacheSet(mobulaMetaKey(chain, address), meta, 3600).catch(() => undefined);
        return meta;
      }
    }
    return null;
  } catch {
    return null;
  }
}

const PERSIST_MIN_INTERVAL_MS = 10 * 60 * 1000;
const lastPersisted = new Map<string, number>();

/**
 * Persist a Mobula record to Supabase (durable backup behind the Redis fast
 * path). Throttled per token per instance — at most one upsert per 10 minutes
 * — and fully best-effort.
 */
export async function persistMobulaMeta(meta: MobulaTokenMeta): Promise<void> {
  const key = `${meta.chain}:${meta.address}`;
  const last = lastPersisted.get(key) ?? 0;
  if (Date.now() - last < PERSIST_MIN_INTERVAL_MS) return;
  lastPersisted.set(key, Date.now());
  if (lastPersisted.size > 10_000) {
    const cutoff = Date.now() - PERSIST_MIN_INTERVAL_MS * 6;
    for (const [k, at] of lastPersisted) if (at < cutoff) lastPersisted.delete(k);
  }
  await upsertTokenEnrichment(
    meta.chain,
    mobulaAddressKey(meta.chain, meta.address),
    "mobula",
    meta as unknown as Record<string, unknown>,
  );
}

/** enrichmeta-shaped projection the worker writes alongside the full record. */
export async function readMobulaStatsMeta(chain: string, address: string): Promise<MobulaStatsMeta | null> {
  try {
    return await cacheGet<MobulaStatsMeta>(`mobula:statsmeta:${chain}:${mobulaAddressKey(chain, address)}`);
  } catch {
    return null;
  }
}

/**
 * Batch enqueue Lua: claim each token's seen marker and ZADD its job in ONE
 * command. Without the EXISTS claim every refresh cycle would stack duplicate
 * members (enqueuedAt differs → different ZSET member → unbounded growth).
 * KEYS[1] = price queue; KEYS[2..] = per-token seen keys.
 * ARGV[1] = item count, ARGV[2] = seen TTL seconds, ARGV[3] = score,
 * ARGV[4..] = member JSON strings.
 */
const ENQUEUE_PRICES_LUA = `
local queued = 0
local n = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local score = tonumber(ARGV[3])
for i = 1, n do
  local seen = KEYS[i + 1]
  if redis.call('EXISTS', seen) == 0 then
    redis.call('SET', seen, '1', 'EX', ttl)
    redis.call('ZADD', KEYS[1], score, ARGV[3 + i])
    queued = queued + 1
  end
end
return queued
`;

/**
 * Batch price producer. Enqueues `{kind:"price"}` jobs onto the shared queue;
 * the worker drains them into single POST /api/2/token/price calls (up to
 * 500 items). Dedupe markers expire after 90s so a token is re-priced roughly
 * once per refresh cycle, not once per enqueue attempt. Costs ONE Redis
 * command per call regardless of batch size.
 */
export async function enqueueMobulaPrices(chain: string, addresses: string[]): Promise<number> {
  if (!redis || !mobulaBlockchain(chain) || addresses.length === 0) return 0;
  const unique = [...new Set(addresses.filter((a) => typeof a === "string" && a.length >= 20))].slice(0, 200);
  if (unique.length === 0) return 0;
  try {
    const now = Date.now();
    const members = unique.map((address) =>
      JSON.stringify({ v: 1, kind: "price", chain, address, enqueuedAt: now, attempts: 0 }),
    );
    const keys = [MOBULA_PRICE_QUEUE_KEY, ...unique.map((a) => mobulaSeenKey("price", chain, a))];
    const result = await redis.eval(
      ENQUEUE_PRICES_LUA,
      keys,
      [String(unique.length), "90", String(now), ...members],
    );
    return Number(result) || 0;
  } catch {
    return 0;
  }
}

/** Latest Mobula batch-price snapshot for one token (worker-written, ~5min TTL). */
export async function readMobulaPrice(chain: string, address: string): Promise<MobulaPriceRecord | null> {
  try {
    return await cacheGet<MobulaPriceRecord>(mobulaPriceKey(chain, address));
  } catch {
    return null;
  }
}

/**
 * Admin health snapshot: queue depths, lifetime outcome counters and today's
 * request count. Read-only; returns null when Redis is not configured.
 */
export async function mobulaQueueHealth(): Promise<Record<string, unknown> | null> {
  if (!redis) return null;
  try {
    const [queueDepth, retryDepth, stats, daily] = await Promise.all([
      redis.zcard(MOBULA_QUEUE_KEY),
      redis.zcard(MOBULA_RETRY_KEY),
      redis.hgetall<Record<string, number>>(MOBULA_STATS_KEY),
      redis.get<number>(mobulaDayKey()),
    ]);
    return {
      queueDepth,
      retryDepth,
      dailyRequests: daily ?? 0,
      ...(stats ?? {}),
    };
  } catch {
    return null;
  }
}
