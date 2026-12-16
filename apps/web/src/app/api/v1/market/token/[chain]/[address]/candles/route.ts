import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getCandles, getTokenDetail, TIMEFRAMES, type Timeframe } from "@/lib/market";
import { birdeyeConfigured, birdeyeOhlcv, type BirdeyeCandle } from "@/lib/birdeye";
import { aggregateCandles, fallbackTimeframe, isSubMinute, subMinuteCandles, tradeCandles, timeframeSeconds } from "@/lib/market/candles";
import { noteCandles } from "@/lib/market/candle-stats";
import { readWorkerCandles, noteCandleFocus } from "@/lib/market/remote-solana";
import type { Candle } from "@/lib/market/types";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

const VALID = new Set(TIMEFRAMES.map((t) => t.id));

const toCandles = (rows: BirdeyeCandle[]) =>
  rows.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));

/**
 * Merge the worker's continuously aggregated OHLCV buckets into whatever the
 * providers returned. The store sees every decoded swap since boot, so it
 * supplies the live tail (and deeper recent history) that provider OHLCV
 * lags on — this is what makes minute+ charts update between provider polls.
 * Store candles win on timestamp conflicts: they are built from the complete
 * trade set, not a sampled provider feed.
 */
async function withWorkerTail(chain: string, address: string, timeframe: Timeframe, rows: Candle[]): Promise<Candle[]> {
  if (chain !== "solana") return rows;
  const iv = timeframeSeconds(timeframe);
  if (iv == null) return rows;
  const [tail] = await Promise.all([
    readWorkerCandles(address, iv).catch(() => []),
    // Tell the worker this chart is open so it keeps the tail warm.
    noteCandleFocus(address, iv),
  ]);
  if (tail.length === 0) return rows;
  const map = new Map(rows.map((c) => [c.time, c]));
  for (const c of tail) map.set(c.time, c);
  return [...map.values()].sort((a, b) => a.time - b.time);
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  const definition = getChain(chain);
  if (!definition?.marketNetwork) throw new ApiError(404, "unknown_chain", "Chain has no live market feed.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");

  const requested = (req.nextUrl.searchParams.get("timeframe") ?? "1h") as Timeframe;
  const timeframe = VALID.has(requested) ? requested : "1h";
  const poolParam = req.nextUrl.searchParams.get("pool");
  // Charts poll every 1s on sub-minute timeframes — 60/min would 429 a single
  // open chart. 300/min still bounds abuse without breaking live updates.
  await enforceRateLimit(`market:candles:${clientIp(req)}`, 300, 60, meta);

  // Birdeye is the primary OHLCV source when configured — it serves real
  // second-level candles and is not subject to GeckoTerminal's rate limits.
  const preferBirdeye = birdeyeConfigured();

  let pool = poolParam;
  if (!pool && !preferBirdeye) {
    const detail = await getTokenDetail(chain, address);
    pool = detail?.primaryPool?.poolAddress ?? null;
  }
  if (!pool && !isSubMinute(timeframe) && !preferBirdeye) {
    // No indexed pool yet — the live trade buffer may still hold real swap
    // prints for this mint (fresh launches before providers catch up).
    const seconds = timeframeSeconds(timeframe);
    const liveCandles = seconds != null
      ? await tradeCandles(chain, address, null, seconds)
      : [];
    noteCandles(timeframe, liveCandles.length);
    return json(
      {
        candles: await withWorkerTail(chain, address, timeframe, liveCandles),
        timeframe,
        pool: null,
        count: liveCandles.length,
        reason: liveCandles.length === 0 ? "No pool exists for this token yet." : "Aggregated from live on-chain swaps.",
        source: liveCandles.length > 0 ? "Live trade aggregation" : null,
      },
      meta,
    );
  }

  if (preferBirdeye) {
    const birdeye = toCandles(await birdeyeOhlcv(chain, address, timeframe, 500));
    if (birdeye.length > 0) {
      noteCandles(timeframe, birdeye.length);
      return json(
        {
          candles: await withWorkerTail(chain, address, timeframe, birdeye),
          timeframe,
          pool,
          count: birdeye.length,
          reason: null,
          source: "Birdeye OHLCV",
        },
        meta,
      );
    }
    // Fall through to GeckoTerminal / trade aggregation when Birdeye has no
    // history for this token yet.
  }

  if (isSubMinute(timeframe)) {
    // Trade aggregation needs the pool for the GeckoTerminal fallback —
    // resolve it lazily here too (it is skipped above when Birdeye is the
    // primary source).
    if (!pool) {
      const detail = await getTokenDetail(chain, address);
      pool = detail?.primaryPool?.poolAddress ?? null;
    }
    const candles = await subMinuteCandles(chain, address, pool, timeframe);
    noteCandles(timeframe, candles.length);
    return json(
      {
        candles: await withWorkerTail(chain, address, timeframe, candles),
        timeframe,
        pool,
        count: candles.length,
        reason:
          candles.length === 0
            ? "No trades were returned for this token yet. Second-level candles appear as soon as swaps execute."
            : null,
        source: "Trade aggregation (Birdeye + GeckoTerminal)",
      },
      meta,
    );
  }

  if (!pool) {
    const detail = await getTokenDetail(chain, address);
    pool = detail?.primaryPool?.poolAddress ?? null;
  }
  if (!pool) {
    // Last resort before the empty state: aggregate whatever real trades the
    // indexer has buffered for this mint, even without a resolved pool.
    const seconds = timeframeSeconds(timeframe);
    const liveCandles = seconds != null
      ? await tradeCandles(chain, address, null, seconds)
      : [];
    noteCandles(timeframe, liveCandles.length);
    return json(
      {
        candles: await withWorkerTail(chain, address, timeframe, liveCandles),
        timeframe,
        pool: null,
        count: liveCandles.length,
        reason: liveCandles.length === 0 ? "No pool exists for this token yet." : "Aggregated from live on-chain swaps.",
        source: liveCandles.length > 0 ? "Live trade aggregation" : null,
      },
      meta,
    );
  }

  let candles = await getCandles(chain, pool, timeframe);
  let source = "GeckoTerminal OHLCV";
  let aggregatedFrom: Timeframe | null = null;

  // Fallback 1: provider has no candles at this resolution — fetch the nearest
  // smaller supported timeframe and aggregate it up. Still real OHLCV data.
  if (candles.length === 0) {
    const smaller = fallbackTimeframe(timeframe);
    if (smaller) {
      const base = await getCandles(chain, pool, smaller);
      if (base.length > 0) {
        candles = aggregateCandles(base, timeframeSeconds(timeframe) ?? 0);
        aggregatedFrom = smaller;
        source = `GeckoTerminal ${smaller} aggregated`;
      }
    }
  }

  // Fallback 2: no OHLCV at any resolution — aggregate real trade prints.
  // Coverage is limited to what the trade endpoints return, so this is honest
  // partial history, not fabricated candles.
  if (candles.length === 0) {
    const seconds = timeframeSeconds(timeframe);
    if (seconds != null) {
      candles = await tradeCandles(chain, address, pool, seconds);
      if (candles.length > 0) source = "Trade aggregation (recent swaps only)";
    }
  }

  noteCandles(timeframe, candles.length);
  return json(
    {
      candles: await withWorkerTail(chain, address, timeframe, candles),
      timeframe,
      pool,
      count: candles.length,
      reason:
        candles.length === 0
          ? "The provider returned no candles for this pool and timeframe. It may be too new or inactive."
          : aggregatedFrom
            ? `No ${timeframe} candles were available; showing real ${aggregatedFrom} candles aggregated into ${timeframe}.`
            : null,
      source,
    },
    meta,
  );
});
