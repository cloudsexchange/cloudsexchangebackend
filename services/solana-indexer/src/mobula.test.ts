import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Redis } from "@upstash/redis";
import { MOBULA_PRIORITY } from "@clouds/core";
import { MobulaWorker, type MobulaConfig } from "./mobula";

/**
 * In-memory Redis stub covering exactly the commands MobulaWorker issues.
 * Shared between worker instances in a test = shared limiter/queue, which is
 * what makes the global-1-RPS assertions meaningful.
 */
class FakeRedis {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, number>>();
  zsets = new Map<string, Map<string, number>>();
  /** Slot-limiter state: key -> next allowed epoch ms. */
  slots = new Map<string, number>();

  private zset(key: string): Map<string, number> {
    let z = this.zsets.get(key);
    if (!z) {
      z = new Map();
      this.zsets.set(key, z);
    }
    return z;
  }

  async set(key: string, value: string, opts?: { nx?: boolean; ex?: number }): Promise<string | null> {
    if (opts?.nx && this.strings.has(key)) return null;
    this.strings.set(key, value);
    return "OK";
  }
  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null;
  }
  async del(...keys: string[]): Promise<number> {
    let n = 0;
    for (const k of keys) {
      if (this.strings.delete(k)) n += 1;
      if (this.zsets.delete(k)) n += 1;
      if (this.hashes.delete(k)) n += 1;
    }
    return n;
  }
  async exists(key: string): Promise<number> {
    return this.strings.has(key) || this.zsets.has(key) || this.hashes.has(key) ? 1 : 0;
  }
  async incr(key: string): Promise<number> {
    return this.incrby(key, 1);
  }
  async incrby(key: string, by: number): Promise<number> {
    const v = Number(this.strings.get(key) ?? "0") + by;
    this.strings.set(key, String(v));
    return v;
  }
  async expire(): Promise<number> {
    return 1;
  }
  async zadd(key: string, entry: { score: number; member: string }): Promise<number> {
    this.zset(key).set(entry.member, entry.score);
    return 1;
  }
  async zpopmax(key: string, count = 1): Promise<Array<{ member: string; score: number }>> {
    const z = this.zsets.get(key);
    if (!z || z.size === 0) return [];
    const top = [...z.entries()].sort((a, b) => b[1] - a[1]).slice(0, count);
    for (const [member] of top) z.delete(member);
    return top.map(([member, score]) => ({ member, score }));
  }
  async zrange(key: string, start: number, stop: number): Promise<string[]> {
    const z = this.zsets.get(key);
    if (!z) return [];
    return [...z.entries()].sort((a, b) => a[1] - b[1]).slice(start, stop + 1).map(([m]) => m);
  }
  async zscore(key: string, member: string): Promise<number | null> {
    return this.zsets.get(key)?.get(member) ?? null;
  }
  async zrem(key: string, member: string): Promise<number> {
    return this.zsets.get(key)?.delete(member) ? 1 : 0;
  }
  async zcard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0;
  }
  async hincrby(key: string, field: string, incr: number): Promise<number> {
    let h = this.hashes.get(key);
    if (!h) {
      h = new Map();
      this.hashes.set(key, h);
    }
    const v = (h.get(field) ?? 0) + incr;
    h.set(field, v);
    return v;
  }
  /** Minimal pipeline: buffers set() calls, exec() runs them in order. */
  pipeline() {
    const ops: Array<() => Promise<unknown>> = [];
    const p = {
      set: (key: string, value: string, opts?: { ex?: number }) => {
        ops.push(() => this.set(key, value, opts));
        return p;
      },
      exec: async () => {
        const out: unknown[] = [];
        for (const op of ops) out.push(await op());
        return out;
      },
    };
    return p;
  }
  /** Emulates the SLOT_LUA script: one grant per interval, globally. */
  async eval(script: string, keys: string[], args: string[]): Promise<unknown> {
    // ENQUEUE_LUA: claim seen key, enforce depth, enqueue.
    if (script.includes("ZCARD")) {
      const [seenKey, queueKey] = keys;
      if (this.strings.has(seenKey)) return -1;
      const z = this.zsets.get(queueKey);
      if ((z?.size ?? 0) >= Number(args[0])) return -2;
      this.strings.set(seenKey, "1");
      this.zset(queueKey).set(args[3], Number(args[2]));
      return 1;
    }
    const [key] = keys;
    const now = Number(args[0]);
    const interval = Number(args[1]);
    const next = this.slots.get(key) ?? 0;
    if (next > now) return [0, Math.ceil(next - now)];
    this.slots.set(key, now + interval);
    return [1, 0];
  }
}

function config(overrides: Partial<MobulaConfig> = {}): MobulaConfig {
  return {
    enabled: true,
    apiKey: "test-key",
    maxRps: 1,
    maxDailyRequests: 250,
    baseUrl: "https://mobula.test",
    metaTtlSeconds: 3600,
    maxAttempts: 3,
    jobMaxAgeMs: 86_400_000,
    tickMs: 900,
    ...overrides,
  };
}

function worker(redis: FakeRedis | null, cfg = config()): MobulaWorker {
  return new MobulaWorker(redis as unknown as Redis, cfg);
}

function okResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const MINT = "So11111111111111111111111111111111111111112";

describe("MobulaWorker", () => {
  let redis: FakeRedis;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    redis = new FakeRedis();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is disabled without an API key and never fetches", async () => {
    const w = worker(redis, config({ apiKey: null }));
    expect(w.enabled).toBe(false);
    await w.enqueue("solana", MINT, MOBULA_PRIORITY.discovery);
    await w.runOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dedupes enqueue for the same token", async () => {
    const w = worker(redis);
    expect(await w.enqueue("solana", MINT, 1)).toBe(true);
    expect(await w.enqueue("solana", MINT, 4)).toBe(false);
    expect(await redis.zcard("clouds:mobula:queue")).toBe(1);
  });

  it("stops enqueuing at the queue cap so it cannot grow without bound", async () => {
    const w = worker(redis);
    for (let index = 0; index < 500; index += 1) {
      expect(await w.enqueue("solana", `Mint${index}`, 1)).toBe(true);
    }
    expect(await w.enqueue("solana", "OneTooMany", 1)).toBe(false);
    expect(await redis.zcard("clouds:mobula:queue")).toBe(500);
  });

  it("rejects unsupported chains", async () => {
    const w = worker(redis);
    expect(await w.enqueue("tron", "TAddr", 1)).toBe(false);
  });

  it("prioritizes higher-priority jobs", async () => {
    const w = worker(redis);
    await w.enqueue("solana", "MintLow111", MOBULA_PRIORITY.discovery);
    await w.enqueue("solana", "MintHigh111", MOBULA_PRIORITY.userView);
    fetchMock.mockResolvedValue(okResponse({ data: { name: "X", symbol: "X" } }));
    await w.runOnce();
    const called = String(fetchMock.mock.calls[0]?.[0]);
    expect(called).toContain("MintHigh111");
  });

  it("enforces the global rate limit across worker instances", async () => {
    const a = worker(redis);
    const b = worker(redis, config({ maxRps: 1 }));
    await a.enqueue("solana", "MintA111", 3);
    await a.enqueue("solana", "MintB222", 3);
    fetchMock.mockResolvedValue(okResponse({ data: { name: "N", symbol: "S" } }));

    // Same instant: only one of the two workers may acquire the slot.
    await Promise.all([a.runOnce(), b.runOnce()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Immediately after, the slot is still held — a second tick must not fetch.
    await a.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("persists normalized metadata and marks the job done", async () => {
    const w = worker(redis);
    await w.enqueue("solana", MINT, 3);
    fetchMock.mockResolvedValue(
      okResponse({
        data: {
          address: MINT,
          name: "Wrapped Sol",
          symbol: "SOL",
          logo: "https://x/logo.png",
          marketCapUSD: 1e9,
          socials: { twitter: "https://x.com/sol" },
          security: { noMintAuthority: true },
        },
      }),
    );
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const metaRaw = await redis.get(`mobula:meta:solana:${MINT}`);
    expect(metaRaw).toBeTruthy();
    const meta = JSON.parse(metaRaw!);
    expect(meta.name).toBe("Wrapped Sol");
    expect(meta.symbol).toBe("SOL");
    expect(meta.twitter).toBe("https://x.com/sol");
    expect(meta.security.noMintAuthority).toBe(true);
    expect(await redis.exists(`clouds:mobula:done:meta:solana:${MINT}`)).toBe(1);
    expect(w.getStats().ok).toBe(1);
    // A second run must not re-fetch: the done marker short-circuits... but the
    // job was consumed; enqueue is deduped only while the seen marker lives.
    // Simulate a fresh enqueue after done expiry check path:
    await redis.del(`clouds:mobula:seen:meta:solana:${MINT}`);
    await w.enqueue("solana", MINT, 3);
    redis.slots.clear(); // next rate-limit window
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1); // done key prevented the API call
  });

  it("requeues on HTTP 429 honoring Retry-After", async () => {
    const w = worker(redis);
    await w.enqueue("solana", MINT, 3);
    fetchMock.mockResolvedValue(
      new Response("rate limited", { status: 429, headers: { "retry-after": "30" } }),
    );
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(w.getStats().ratelimited).toBe(1);
    const retry = [...redis.zsets.get("clouds:mobula:retry")!.entries()];
    expect(retry).toHaveLength(1);
    const notBefore = retry[0][1];
    expect(notBefore).toBeGreaterThan(Date.now() + 20_000);
    expect(notBefore).toBeLessThan(Date.now() + 40_000);
  });

  it("retries transient 5xx with backoff then drops after maxAttempts", async () => {
    const w = worker(redis, config({ maxAttempts: 2 }));
    await w.enqueue("solana", MINT, 3);
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    await w.runOnce(); // attempt 1 -> retry queue
    expect(w.getStats().retries).toBe(1);

    // Force the retry due and drain it.
    const retryKey = "clouds:mobula:retry";
    const member = [...redis.zsets.get(retryKey)!.keys()][0];
    const job = JSON.parse(member);
    job.notBefore = 0;
    await redis.zadd(retryKey, { score: 0, member: JSON.stringify(job) });
    // Simulate the next rate-limit window opening.
    redis.slots.clear();
    // promoteRetries runs inside tick before pop.
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(w.getStats().failed).toBe(1); // attempts exhausted -> dropped
    expect(await redis.zcard("clouds:mobula:queue")).toBe(0);
  });

  it("treats a token Mobula has not indexed as missing, not an error", async () => {
    const w = worker(redis);
    await w.enqueue("solana", MINT, 3);
    fetchMock.mockResolvedValue(okResponse({ data: {} }));
    await w.runOnce();
    expect(w.getStats().missing).toBe(1);
    expect(await redis.exists(`clouds:mobula:done:meta:solana:${MINT}`)).toBe(1);
  });

  it("drains the batch price queue into one POST and writes snapshots", async () => {
    const w = worker(redis);
    const now = Date.now();
    await redis.zadd("clouds:mobula:prices", {
      score: now,
      member: JSON.stringify({ v: 1, kind: "price", chain: "solana", address: MINT, enqueuedAt: now, attempts: 0 }),
    });
    await redis.zadd("clouds:mobula:prices", {
      score: now,
      member: JSON.stringify({ v: 1, kind: "price", chain: "ethereum", address: "0xabc", enqueuedAt: now, attempts: 0 }),
    });
    fetchMock.mockResolvedValue(
      okResponse({
        payload: [
          { address: MINT, chainId: "solana:solana", priceUSD: 123.45, marketCapUSD: 1e6, marketCapDilutedUSD: 2e6, liquidityUSD: 5e4 },
          { address: "0xabc", chainId: "evm:1", priceUSD: 0.5 },
        ],
      }),
    );
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/2/token/price");
    const body = JSON.parse(String(init.body)) as { items: { address: string; blockchain: string }[] };
    expect(body.items).toHaveLength(2);
    expect(body.items[0].blockchain).toBe("solana");
    const snap = await redis.get(`mobula:price:solana:${MINT}`);
    expect(snap).toBeTruthy();
    expect(JSON.parse(snap!).priceUsd).toBe(123.45);
    expect(JSON.parse(snap!).marketCapUsd).toBe(1e6);
    expect(w.getStats().priceItems).toBe(2);
    expect(await redis.zcard("clouds:mobula:prices")).toBe(0);
  });

  it("stops spending when the daily budget is exhausted", async () => {
    const w = worker(redis, config({ maxDailyRequests: 1 }));
    await w.enqueue("solana", "MintA111", 3);
    await w.enqueue("solana", "MintB222", 3);
    fetchMock.mockResolvedValue(okResponse({ data: { name: "N", symbol: "S" } }));
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Second tick: daily counter already at budget -> no fetch even though a
    // job remains queued (slot may grant but budget gate runs first).
    const dayKey = [...redis.strings.keys()].find((k) => k.startsWith("clouds:mobula:day:"))!;
    redis.strings.set(dayKey, "999");
    await w.runOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await redis.zcard("clouds:mobula:queue")).toBe(1);
  });
});
