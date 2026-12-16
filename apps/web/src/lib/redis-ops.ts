/**
 * Redis command instrumentation.
 *
 * Every Upstash client in this app is wrapped with `instrumentRedis`, which
 * counts commands by method through a Proxy. Counts are per serverless
 * instance — treat them as a lower bound for fleet-wide usage, since each
 * warm instance keeps its own counters.
 *
 * Exposed read-only via `redisOpsSnapshot()` for the admin overview; there
 * is intentionally no public endpoint.
 */

export interface RedisOpsSnapshot {
  commands: number;
  reads: number;
  writes: number;
  hits: number;
  misses: number;
  byMethod: Record<string, number>;
}

const READ_METHODS = new Set([
  "get", "mget", "lrange", "hgetall", "hget", "zrange", "zrangebyscore", "zcard",
  "scard", "smembers", "keys", "scan", "exists", "ttl", "pttl", "type", "llen",
  "hkeys", "hvals", "zcount", "xread", "xrevrange", "xlen", "strlen", "lpos",
]);
const WRITE_METHODS = new Set([
  "set", "mset", "setex", "psetex", "setnx", "getset", "append", "incr", "incrby",
  "decr", "expire", "pexpire", "persist", "lpush", "rpush", "lpop", "rpop",
  "ltrim", "lrem", "lset", "linsert", "sadd", "srem", "zadd", "zrem", "zincrby",
  "zremrangebyscore", "hset", "hdel", "hmset", "hincrby", "del", "unlink",
  "rename", "renamenx", "copy", "xadd", "xtrim", "xdel", "eval", "evalsha",
  "pipeline", "multi", "watch", "unwatch", "publish", "subscribe",
]);

const counters = {
  commands: 0,
  reads: 0,
  writes: 0,
  byMethod: new Map<string, number>(),
};

let cacheGets = 0;
let cacheHits = 0;

/** Called by the shared cache layer to report hit/miss separately. */
export function noteCacheAccess(hit: boolean): void {
  cacheGets += 1;
  if (hit) cacheHits += 1;
}

export function resetRedisOps(): void {
  counters.commands = 0;
  counters.reads = 0;
  counters.writes = 0;
  counters.byMethod.clear();
  cacheGets = 0;
  cacheHits = 0;
}

/**
 * Wrap an Upstash Redis client so every method call is counted. Works with
 * the real client and with `.pipeline()` chains (each chained method on the
 * pipeline proxy is counted when invoked; `exec`/`execTyped` count the
 * pipeline itself as one command group).
 */
export function instrumentRedis<T extends object>(client: T): T {
  const wrap = (target: object, depth: number): object =>
    new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, receiver);
        if (typeof value !== "function") return value;
        if (prop === "then") return undefined;
        return (...args: unknown[]) => {
          const name = String(prop);
          counters.commands += 1;
          counters.byMethod.set(name, (counters.byMethod.get(name) ?? 0) + 1);
          if (READ_METHODS.has(name)) counters.reads += 1;
          else if (WRITE_METHODS.has(name)) counters.writes += 1;
          const result = (value as (...a: unknown[]) => unknown).apply(obj, args);
          // Promises must pass through untouched: wrapping one hides its
          // `then`, so `await` would resolve to the proxy itself instead of
          // the value — silently breaking every caller.
          if (result != null && typeof (result as { then?: unknown }).then === "function") {
            return result;
          }
          // Chainable builders (pipeline/multi) return `this`; hand back the
          // same proxy so every chained sub-command — including exec — is
          // still counted instead of escaping through the raw object.
          if (result === obj) return receiver;
          // Pipeline builders return chainable proxies; keep counting their
          // sub-commands but cap recursion depth for safety.
          if (depth < 2 && result != null && typeof result === "object" && name !== "exec" && name !== "execTyped") {
            try {
              return wrap(result as object, depth + 1);
            } catch {
              return result;
            }
          }
          return result;
        };
      },
    });
  return wrap(client, 0) as T;
}

export function redisOpsSnapshot(): RedisOpsSnapshot {
  const byMethod: Record<string, number> = {};
  for (const [key, value] of counters.byMethod) byMethod[key] = value;
  return {
    commands: counters.commands,
    reads: counters.reads,
    writes: counters.writes,
    hits: cacheHits,
    misses: Math.max(0, cacheGets - cacheHits),
    byMethod,
  };
}
