import { Redis } from "@upstash/redis";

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
  lastEventAt: string | null;
  lastTradeAt: string | null;
  lastSignature: string | null;
  lastTokenMint: string | null;
  redis: "configured" | "disabled";
  mode: "distributed" | "local-only";
  tradesKey: string | null;
}

/**
 * Upstash REST sink. Uses the public https:// endpoint, so the Vercel app can
 * read the same keys without Railway private networking.
 *
 * Trades are written as a bounded newest-first list; the web consumer dedupes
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

  async publishTrades(key: string, maxLength: number, records: string[]): Promise<void> {
    if (records.length === 0) return;
    // Chunk the REST call so a reconnect backlog never exceeds request limits.
    const CHUNK = 200;
    for (let index = 0; index < records.length; index += CHUNK) {
      await this.redis.lpush(key, ...records.slice(index, index + CHUNK));
    }
    await this.redis.ltrim(key, 0, Math.max(0, maxLength - 1));
  }

  async writeHealth(key: string, snapshot: HealthSnapshot, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, JSON.stringify(snapshot), { ex: ttlSeconds });
  }
}
