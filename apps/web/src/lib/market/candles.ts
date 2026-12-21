import { cached } from "@/lib/cache";
import { birdeyeTrades } from "@/lib/birdeye";
import { geckoTrades } from "./gecko";
import { recentTrades } from "./live";
import { readWorkerTradesForToken } from "./remote-solana";
import { readEvmTrades } from "./live-bus";
import type { Candle, MarketTrade, Timeframe } from "./types";
import { SECOND_TIMEFRAMES, timeframeSeconds } from "./types";

export { timeframeSeconds };

/**
 * Build OHLCV candles from individual trade prints. Every candle is derived
 * from real executions — open/high/low/close come from trade prices and
 * volume is the sum of trade notional in the bucket. Trades without a USD
 * price cannot form a candle and are skipped.
 */
export function aggregateTrades(trades: MarketTrade[], intervalSeconds: number): Candle[] {
  const intervalMs = intervalSeconds * 1000;
  const buckets = new Map<number, { open: number; high: number; low: number; close: number; volume: number }>();

  const sorted = [...trades]
    .filter((t) => t.priceUsd != null && Number.isFinite(t.priceUsd) && t.priceUsd! > 0)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  for (const trade of sorted) {
    const ts = new Date(trade.timestamp).getTime();
    if (!Number.isFinite(ts)) continue;
    const bucket = Math.floor(ts / intervalMs) * intervalMs;
    const price = trade.priceUsd!;
    const volume = trade.volumeUsd ?? 0;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, { open: price, high: price, low: price, close: price, volume });
    } else {
      existing.high = Math.max(existing.high, price);
      existing.low = Math.min(existing.low, price);
      existing.close = price;
      existing.volume += volume;
    }
  }

  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, c]) => ({ time: Math.floor(time / 1000), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
}

/** Merge two trade lists, deduplicated by tx hash + timestamp. */
export function mergeTrades(...lists: MarketTrade[][]): MarketTrade[] {
  const seen = new Set<string>();
  const out: MarketTrade[] = [];
  for (const list of lists) {
    for (const trade of list) {
      const key = `${trade.txHash}:${trade.timestamp}:${trade.side}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trade);
    }
  }
  return out;
}

/**
 * Sub-minute candles for a token. Sources are merged trade feeds:
 *  - Birdeye `/defi/txs/token` (deepest history when configured)
 *  - GeckoTerminal pool trades (pool-scoped, always available)
 * Cached briefly so rapid chart polling stays inside provider rate limits.
 */
export async function subMinuteCandles(
  chain: string,
  tokenAddress: string,
  poolAddress: string | null,
  timeframe: Timeframe,
): Promise<Candle[]> {
  const seconds = timeframeSeconds(timeframe);
  if (seconds == null || seconds >= 60) return [];
  return tradeCandles(chain, tokenAddress, poolAddress, seconds, timeframe);
}

/**
 * Candles aggregated from raw trade prints at any interval. Used for
 * sub-minute resolutions and as an honest last-resort fallback when OHLCV
 * providers have no data — it only covers the trades the providers return.
 */
export async function tradeCandles(
  chain: string,
  tokenAddress: string,
  poolAddress: string | null,
  intervalSeconds: number,
  cacheKey?: string,
): Promise<Candle[]> {
  // Provider trades are interval-agnostic — cache them once per token/pool,
  // not once per timeframe, or every timeframe switch refetches the same
  // upstream trade lists.
  const tradesKey = `candles:trades:${cacheKey ?? `${chain}:${tokenAddress}:${poolAddress ?? "none"}`}`;
  const provider = await cached(
    tradesKey,
    8,
    async () => {
      const [birdeye, gecko] = await Promise.all([
        birdeyeTrades(chain, tokenAddress, 100).catch(() => []),
        poolAddress ? geckoTrades(chain, poolAddress).catch(() => []) : Promise.resolve([]),
      ]);
      const geckoMapped: MarketTrade[] = gecko.map((t) => ({
        ...t,
        // GeckoTerminal prices are already USD-normalized by the adapter.
      }));
      return mergeTrades(
        birdeye.map((t) => ({
          txHash: t.txHash ?? `${t.timestamp}:${t.wallet ?? ""}`,
          side: t.side ?? "buy",
          volumeUsd: t.volumeUsd,
          priceUsd: t.priceUsd,
          baseAmount: null,
          quoteAmount: null,
          wallet: t.wallet,
          timestamp: t.timestamp ?? new Date().toISOString(),
          block: null,
        })),
        geckoMapped,
      );
    },
    30,
  );

  // Overlay the indexer's swap prints. The Redis lists are the source of
  // truth — the in-memory buffer only exists on whichever serverless instance
  // happens to poll the worker feed, so on any other instance recentTrades()
  // is empty and candles would look frozen. Both are merged and deduped.
  const [workerTrades, evmTrades, buffered] = await Promise.all([
    chain === "solana"
      ? readWorkerTradesForToken(tokenAddress, 300).catch(() => [])
      : Promise.resolve([]),
    chain === "solana"
      ? Promise.resolve([])
      : readEvmTrades(chain, tokenAddress, 200).catch(() => []),
    Promise.resolve(recentTrades(chain, tokenAddress, 120)),
  ]);
  const live: MarketTrade[] = [...workerTrades, ...evmTrades, ...buffered].map((trade) => ({
    ...trade,
    block: null,
  }));

  return aggregateTrades(mergeTrades(provider.value, live), intervalSeconds);
}

/** True when the timeframe needs trade aggregation rather than OHLCV endpoints. */
export function isSubMinute(timeframe: Timeframe): boolean {
  return SECOND_TIMEFRAMES.has(timeframe);
}

/**
 * Aggregate smaller-interval candles into a larger timeframe. Buckets are
 * UTC-aligned; OHLC comes from the first/highest/lowest/last smaller candle
 * and volume is summed. Nothing is fabricated — empty input yields [].
 */
export function aggregateCandles(candles: Candle[], targetSeconds: number): Candle[] {
  const intervalMs = targetSeconds * 1000;
  const buckets = new Map<number, { open: number; high: number; low: number; close: number; volume: number }>();
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  for (const c of sorted) {
    if (!Number.isFinite(c.time) || !Number.isFinite(c.open) || !Number.isFinite(c.close)) continue;
    const bucket = Math.floor((c.time * 1000) / intervalMs) * intervalMs;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, { open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume ?? 0;
    }
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ms, c]) => ({ time: Math.floor(ms / 1000), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
}

/**
 * Nearest provider-supported timeframe smaller than the target, used when a
 * provider returns no candles at the requested resolution. Returns null when
 * no smaller timeframe exists (target is already the finest).
 */
const FALLBACK_TF: Partial<Record<Timeframe, Timeframe>> = {
  "3m": "1m",
  "5m": "1m",
  "15m": "1m",
  "30m": "5m",
  "1h": "15m",
  "4h": "1h",
  "1d": "4h",
  "1w": "1d",
};

export function fallbackTimeframe(timeframe: Timeframe): Timeframe | null {
  return FALLBACK_TF[timeframe] ?? null;
}
