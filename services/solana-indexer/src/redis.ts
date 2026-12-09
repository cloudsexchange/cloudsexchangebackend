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
      await this.redis.lpush(key, ...records.slice(index, index + CHUNK));
    }
    await this.redis.ltrim(key, 0, Math.max(0, maxLength - 1));
  }

  async publishEvents(key: string, maxLength: number, records: string[]): Promise<void> {
    await this.push(key, maxLength, records);
  }

  async publishTrades(key: string, maxLength: number, records: string[]): Promise<void> {
    await this.push(key, maxLength, records);
  }

  /** Generic JSON string write with TTL — used by the candle store. */
  async setJson(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, { ex: ttlSeconds });
  }

  async writeHealth(key: string, snapshot: HealthSnapshot, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, JSON.stringify(snapshot), { ex: ttlSeconds });
  }
}
