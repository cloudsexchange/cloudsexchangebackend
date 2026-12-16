import { Redis } from "@upstash/redis";
import type { MobulaStats } from "./mobula";

export interface HealthSnapshot {
  ok: boolean;
  service: string;
  /** Written on every heartbeat; the web app uses it to detect a dead worker. */
  heartbeatAt: string;
  version: string;
  workerId: string;
  pid: number;
  status: "running" | "stopped";
  startedAt: string;
  uptimeSec: number;
  connected: boolean;
  connectedAt: string | null;
  /** Per-feed liveness; either feed can carry live data on its own. */
  feeds?: { helius: boolean; pumpportal: boolean };
  subscriptions: { requested: number; acknowledged: number };
  solPriceUsd: number | null;
  solPriceUpdatedAt: string | null;
  counters: Record<string, number>;
  queue?: Record<string, number>;
  latency?: Record<string, number | null>;
  /** Mobula enrichment worker stats (absent when disabled/unconfigured). */
  mobula?: MobulaStats;
  /** PumpPortal feed status string (connecting/open/closed/error[:detail]). */
  pumpportal?: string;
  lastEventAt: string | null;
  lastTradeAt: string | null;
  lastSignature: string | null;
  lastTokenMint: string | null;
  redis: "configured" | "disabled";
  mode: "distributed" | "local-only";
  tradesKey: string | null;
  eventsKey: string | null;
}

/**
 * Upstash REST sink. Uses the public https:// endpoint, so the Vercel app can
 * read the same keys without Railway private networking.
 *
 * Events are written as bounded newest-first lists; the web consumer dedupes
 * by signature. Health is a TTL key so a dead worker becomes visibly stale.
 */
export class RedisSink {
  private readonly redis: Redis;

  constructor(url: string, token: string) {
    this.redis = new Redis({
      url,
      token,
      automaticDeserialization: false,
      retry: { retries: 2, backoff: () => 250 },
    });
  }

  private async push(key: string, maxLength: number, records: string[]): Promise<void> {
    if (records.length === 0) return;
    // Chunk the REST call so a reconnect backlog never exceeds request limits.
    const CHUNK = 200;
    for (let index = 0; index < records.length; index += CHUNK) {
      // One round trip per chunk instead of a separate LPUSH and LTRIM, which
      // halves both request count and billed commands under load.
      await this.redis
        .pipeline()
        .lpush(key, ...records.slice(index, index + CHUNK))
        .ltrim(key, 0, Math.max(0, maxLength - 1))
        .exec();
    }
  }

  async publishEvents(key: string, maxLength: number, records: string[]): Promise<void> {
    await this.push(key, maxLength, records);
  }

  /**
   * Append events to a Redis Stream. The web app tails it from its last seen
   * id, so an idle poll transfers a few hundred bytes instead of the whole
   * 300-event window.
   */
  async publishEventsStream(key: string, maxLength: number, records: string[]): Promise<void> {
    if (records.length === 0) return;
    const pipeline = this.redis.pipeline();
    for (const record of records) {
      pipeline.xadd(
        key,
        "*",
        { e: record },
        { trim: { type: "MAXLEN", comparison: "~", threshold: maxLength } },
      );
    }
    await pipeline.exec();
  }

  async publishTrades(key: string, maxLength: number, records: string[]): Promise<void> {
    await this.push(key, maxLength, records);
  }

  /**
   * Write each swap to its own short-lived per-mint list. Charts and the
   * trades panel then read one bounded key instead of scanning the global
   * feed, which was both imprecise (a busy mint falls out of the window) and
   * expensive (2,000 event records per poll).
   */
  async publishTradesByMint(
    prefix: string,
    maxLength: number,
    ttlSeconds: number,
    records: string[],
  ): Promise<void> {
    if (records.length === 0) return;
    const byMint = new Map<string, string[]>();
    for (const raw of records) {
      let mint: unknown;
      try {
        mint = (JSON.parse(raw) as { trade?: { tokenAddress?: unknown } }).trade?.tokenAddress;
      } catch {
        continue;
      }
      if (typeof mint !== "string" || mint.length < 20) continue;
      const bucket = byMint.get(mint);
      if (bucket) bucket.push(raw);
      else byMint.set(mint, [raw]);
    }
    if (byMint.size === 0) return;

    // One request for the whole batch: LPUSH + LTRIM + EXPIRE per mint.
    const pipeline = this.redis.pipeline();
    for (const [mint, items] of byMint) {
      const key = `${prefix}:${mint}`;
      pipeline.lpush(key, ...items.slice(0, 200));
      pipeline.ltrim(key, 0, maxLength - 1);
      pipeline.expire(key, ttlSeconds);
    }
    await pipeline.exec();
  }

  /** Delete retired candle keys so eviction reclaims storage, not only memory. */
  async deleteKeys(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const CHUNK = 100;
    for (let index = 0; index < keys.length; index += CHUNK) {
      await this.redis.del(...keys.slice(index, index + CHUNK));
    }
  }

  /**
   * Read the web app's candle-interest hash: member -> epoch ms of the last
   * chart request. One HGETALL per flush is far cheaper than guessing which
   * mints are being watched.
   */
  async readFocus(key: string): Promise<Record<string, number>> {
    const raw = await this.redis.hgetall<Record<string, string | number>>(key);
    const focus: Record<string, number> = {};
    if (!raw) return focus;
    for (const [member, value] of Object.entries(raw)) {
      const at = Number(value);
      if (Number.isFinite(at)) focus[member] = at;
    }
    return focus;
  }

  /** Drop stale interest members so the hash cannot grow without bound. */
  async pruneFocus(key: string, members: string[]): Promise<void> {
    if (members.length === 0) return;
    const CHUNK = 100;
    for (let index = 0; index < members.length; index += CHUNK) {
      await this.redis.hdel(key, ...members.slice(index, index + CHUNK));
    }
  }

  /** Generic JSON string write with TTL — used by the candle store. */
  async setJson(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, { ex: ttlSeconds });
  }

  async writeHealth(key: string, snapshot: HealthSnapshot, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, JSON.stringify(snapshot), { ex: ttlSeconds });
  }
}
