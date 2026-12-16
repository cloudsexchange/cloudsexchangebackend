import { Redis } from "@upstash/redis";
import { instrumentRedis } from "@/lib/redis-ops";

const redis =
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? instrumentRedis(new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
      }))
    : null;

interface Window {
  count: number;
  resetAt: number;
}

const windows = new Map<string, Window>();

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  resetAt: number;
  limit: number;
}

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const redisKey = `rl:${key}:${bucket}`;
  const resetAt = (bucket + 1) * windowSeconds * 1000;

  if (redis) {
    try {
      const count = await redis.incr(redisKey);
      if (count === 1) await redis.expire(redisKey, windowSeconds + 2);
      return { ok: count <= limit, remaining: Math.max(0, limit - count), resetAt, limit };
    } catch {
      // fall through to memory
    }
  }

  const now = Date.now();
  const existing = windows.get(redisKey);
  const window = existing && existing.resetAt > now ? existing : { count: 0, resetAt };
  window.count += 1;
  windows.set(redisKey, window);
  if (windows.size > 5000) {
    for (const [k, w] of windows) if (w.resetAt < now) windows.delete(k);
  }
  return { ok: window.count <= limit, remaining: Math.max(0, limit - window.count), resetAt: window.resetAt, limit };
}

export function rateLimitKey(parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(":").slice(0, 180);
}
