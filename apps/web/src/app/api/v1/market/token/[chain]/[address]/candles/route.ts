import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getCandles, getTokenDetail, TIMEFRAMES, type Timeframe } from "@/lib/market";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

const VALID = new Set(TIMEFRAMES.map((t) => t.id));

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  const definition = getChain(chain);
  if (!definition?.marketNetwork) throw new ApiError(404, "unknown_chain", "Chain has no live market feed.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");

  const requested = (req.nextUrl.searchParams.get("timeframe") ?? "1h") as Timeframe;
  const timeframe = VALID.has(requested) ? requested : "1h";
  const poolParam = req.nextUrl.searchParams.get("pool");
  await enforceRateLimit(`market:candles:${clientIp(req)}`, 60, 60, meta);

  let pool = poolParam;
  if (!pool) {
    const detail = await getTokenDetail(chain, address);
    pool = detail?.primaryPool?.poolAddress ?? null;
  }
  if (!pool) {
    return json({ candles: [], timeframe, pool: null, reason: "No pool exists for this token yet." }, meta);
  }

  const candles = await getCandles(chain, pool, timeframe);
  return json(
    {
      candles,
      timeframe,
      pool,
      count: candles.length,
      reason:
        candles.length === 0
          ? "The provider returned no candles for this pool and timeframe. It may be too new or inactive."
          : null,
      source: "GeckoTerminal OHLCV",
    },
    meta,
  );
});
