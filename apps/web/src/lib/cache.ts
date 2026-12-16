import { Redis } from "@upstash/redis";
import { instrumentRedis, noteCacheAccess } from "@/lib/redis-ops";

type Entry = { value: unknown; expiresAt: number; staleUntil: number };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 800;

const redis =
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? instrumentRedis(new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
        automaticDeserialization: true,
      }))
    : null;

export const cacheBackend = redis ? "redis" : "memory";

function prune() {
  if (memory.size <= MAX_ENTRIES) return;
  const now = Date.now();
  for (const [key, entry] of memory) {
    if (entry.staleUntil < now) memory.delete(key);
  }
  while (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next();
    if (oldest.done) break;
    memory.delete(oldest.value);
  }
}

async function readRedis<T>(key: string): Promise<T | null> {
  if (!redis) return null;
  try {
    const value = await redis.get<T>(key);
    return value ?? null;
  } catch {
    return null;
  }
}

async function writeRedis(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch {
    // Redis is a cache; outages must not take down market pages.
  }
}

export interface CachedResult<T> {
  value: T;
  stale: boolean;
}

/**
 * Cache a short-lived read. On upstream failure a stale value is served while
 * it is still within `staleSeconds`, and the caller is told it is stale.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
  staleSeconds = ttlSeconds * 6,
): Promise<CachedResult<T>> {
  const now = Date.now();
  const local = memory.get(key);
  if (local && local.expiresAt > now) {
    noteCacheAccess(true);
    return { value: local.value as T, stale: false };
  }

  // Coalesce concurrent misses so a burst of requests performs one upstream
  // call. This matters for rate-limited providers (GeckoTerminal) where a
  // dozen table mounts can otherwise fire a dozen identical requests.
  const pending = inflight.get(key);
  if (pending) return pending as Promise<CachedResult<T>>;

  const run = (async (): Promise<CachedResult<T>> => {
    const remote = await readRedis<T>(key);
    if (remote != null) {
      noteCacheAccess(true);
      memory.set(key, { value: remote, expiresAt: now + ttlSeconds * 1000, staleUntil: now + staleSeconds * 1000 });
      return { value: remote, stale: false };
    }
    noteCacheAccess(false);

    try {
      const value = await loader();
      memory.set(key, {
        value,
        expiresAt: now + ttlSeconds * 1000,
        staleUntil: now + staleSeconds * 1000,
      });
      prune();
      await writeRedis(key, value, Math.max(ttlSeconds, staleSeconds));
      return { value, stale: false };
    } catch (error) {
      if (local && local.staleUntil > now) {
        return { value: local.value as T, stale: true };
      }
      const fallback = await readRedis<T>(key);
      if (fallback != null) return { value: fallback, stale: true };
      throw error;
    }
  })();

  inflight.set(key, run);
  try {
    return await run;
  } finally {
    inflight.delete(key);
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const local = memory.get(key);
  if (local && local.expiresAt > Date.now()) return local.value as T;
  return readRedis<T>(key);
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000, staleUntil: Date.now() + ttlSeconds * 6000 });
  await writeRedis(key, value, ttlSeconds);
}

/**
 * Synchronous look at the in-process cache, including stale entries. Used by
 * stale-while-revalidate readers that must return instantly and refresh in
 * the background instead of blocking a page on a slow provider.
 */
export function cachePeek<T>(key: string): T | null {
  const entry = memory.get(key);
  return entry ? (entry.value as T) : null;
}

export async function cacheDelete(key: string): Promise<void> {
  memory.delete(key);
  if (redis) {
    try {
      await redis.del(key);
    } catch {
      // ignore
    }
  }
}
