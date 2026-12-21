/**
 * Worker-side OHLCV aggregation.
 *
 * Every decoded swap (Helius/public-RPC path and PumpPortal trade stream)
 * updates in-memory candle buckets for a fixed set of intervals. A periodic
 * flush writes the newest N candles per (mint, interval) to Redis as compact
 * JSON, so the web candles route can merge a deep, continuously maintained
 * live tail instead of relying only on the bounded trade lists.
 *
 * Buckets are UTC-aligned second boundaries — identical semantics to the
 * web-side aggregateTrades(), so candles merge cleanly by timestamp.
 */

export interface CandlePoint {
  t: number; // bucket start, epoch seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v: number; // USD volume
  n: number; // trade count
}

// Must cover every UI timeframe: 1s,5s,15s,30s,1m,3m,5m,15m,30m,1h,4h,1d,1w.
const INTERVALS_SECONDS = [1, 5, 15, 30, 60, 180, 300, 900, 1800, 3600, 14400, 86400, 604800] as const;
/**
 * Storage budget. Redis holds the live tail only — providers supply deep
 * history — so keys are short-lived and bound to the hottest mints. 13
 * intervals × 500 candles × 3,000 mints with a 14-day TTL grows past
 * Upstash's 250 MB free cap in days and blocks every write.
 */
const MAX_CANDLES_PER_KEY = 180;
const MAX_MINTS = 500;
export const CANDLE_KEY_PREFIX = "clouds:solana:candles";
const KEY_TTL_SECONDS = 60 * 60 * 6;

interface SwapInput {
  mint: string;
  /** USD price per token; trades without a valid price cannot form candles. */
  priceUsd: number | null;
  /** USD notional of the swap. */
  quoteUsd: number | null;
  blockTime: number | null;
}

export class CandleStore {
  /** mint -> intervalSec -> bucketStartSec -> candle */
  private readonly byMint = new Map<string, Map<number, Map<number, CandlePoint>>>();
  private readonly dirty = new Set<string>();
  private readonly touched = new Map<string, number>();

  constructor(
    private readonly publish: (key: string, value: string, ttlSeconds: number) => Promise<void>,
    /** Deletes a retired mint's keys so eviction frees Redis storage, not just memory. */
    private readonly removeKeys?: (keys: string[]) => Promise<void>,
  ) {}

  onSwap(input: SwapInput): void {
    const mint = input.mint;
    const price = input.priceUsd;
    if (!mint || price == null || !Number.isFinite(price) || price <= 0) return;
    const tsSec = input.blockTime ?? Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsSec) || tsSec <= 0) return;

    let perMint = this.byMint.get(mint);
    if (!perMint) {
      if (this.byMint.size >= MAX_MINTS) this.evictOldest();
      perMint = new Map();
      this.byMint.set(mint, perMint);
    }
    this.touched.set(mint, Date.now());

    for (const iv of INTERVALS_SECONDS) {
      const bucket = Math.floor(tsSec / iv) * iv;
      let perInterval = perMint.get(iv);
      if (!perInterval) {
        perInterval = new Map();
        perMint.set(iv, perInterval);
      }
      const existing = perInterval.get(bucket);
      if (!existing) {
        perInterval.set(bucket, {
          t: bucket,
          o: price,
          h: price,
          l: price,
          c: price,
          v: input.quoteUsd != null && Number.isFinite(input.quoteUsd) ? Math.max(0, input.quoteUsd) : 0,
          n: 1,
        });
      } else {
        if (price > existing.h) existing.h = price;
        if (price < existing.l) existing.l = price;
        existing.c = price;
        if (input.quoteUsd != null && Number.isFinite(input.quoteUsd)) existing.v += Math.max(0, input.quoteUsd);
        existing.n += 1;
      }
      this.dirty.add(`${mint}:${iv}`);
      this.pruneInterval(perInterval);
    }
  }

  /**
   * Bound in-memory buckets to what flush() would write anyway. Without this,
   * a hot mint accumulates one 1-second bucket per second forever — tens of
   * thousands of CandlePoints per mint — and the worker's RSS grows for days.
   * Pruning is rare (only past cap + slack) so it costs nothing on the hot path.
   */
  private pruneInterval(perInterval: Map<number, CandlePoint>): void {
    if (perInterval.size <= MAX_CANDLES_PER_KEY + 120) return;
    const keep = [...perInterval.entries()]
      .sort((a, b) => b[0] - a[0])
      .slice(0, MAX_CANDLES_PER_KEY);
    perInterval.clear();
    for (const [t, candle] of keep) perInterval.set(t, candle);
  }

  private evictOldest(): void {
    let oldestMint: string | null = null;
    let oldestAt = Infinity;
    for (const [mint, at] of this.touched) {
      if (at < oldestAt) {
        oldestAt = at;
        oldestMint = mint;
      }
    }
    if (oldestMint) {
      this.byMint.delete(oldestMint);
      this.touched.delete(oldestMint);
      const keys: string[] = [];
      for (const iv of INTERVALS_SECONDS) {
        this.dirty.delete(`${oldestMint}:${iv}`);
        keys.push(`${CANDLE_KEY_PREFIX}:${oldestMint}:${iv}`);
      }
      if (this.removeKeys) void this.removeKeys(keys).catch(() => undefined);
    }
  }

  /**
   * Write dirty candle keys to Redis. Called on a fixed interval.
   *
   * `focus` limits writes to (mint, interval) pairs the web app is actively
   * charting. Persisting every active mint × 13 intervals is what exhausts the
   * Redis command quota: hundreds of mints turn into thousands of SETs every
   * few seconds. Keys outside the focus stay dirty and are written as soon as
   * a viewer requests them, so no candle is lost — only deferred.
   */
  async flush(focus?: Set<string>): Promise<void> {
    if (this.dirty.size === 0) return;
    const keys: string[] = [];
    for (const key of this.dirty) {
      if (focus && !focus.has(key)) continue;
      keys.push(key);
    }
    if (keys.length === 0) return;
    for (const key of keys) this.dirty.delete(key);
    await Promise.all(
      keys.map(async (key) => {
        const sep = key.lastIndexOf(":");
        const mint = key.slice(0, sep);
        const iv = Number(key.slice(sep + 1));
        const perInterval = this.byMint.get(mint)?.get(iv);
        if (!perInterval || perInterval.size === 0) return;
        const candles = [...perInterval.values()]
          .sort((a, b) => a.t - b.t)
          .slice(-MAX_CANDLES_PER_KEY);
        try {
          await this.publish(`${CANDLE_KEY_PREFIX}:${mint}:${iv}`, JSON.stringify(candles), KEY_TTL_SECONDS);
        } catch {
          // Transient Redis failure — keep the key dirty so the next flush
          // retries it instead of silently losing the tail.
          this.dirty.add(key);
        }
      }),
    );
  }

  get trackedMints(): number {
    return this.byMint.size;
  }
}
