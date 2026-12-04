import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getTrades, getTokenDetail } from "@/lib/market";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  if (!getChain(chain)?.marketNetwork) throw new ApiError(404, "unknown_chain", "Chain has no live market feed.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");

  await enforceRateLimit(`market:trades:${clientIp(req)}`, 40, 60, meta);
  let pool = req.nextUrl.searchParams.get("pool");
  if (!pool) {
    const detail = await getTokenDetail(chain, address);
    pool = detail?.primaryPool?.poolAddress ?? null;
  }
  if (!pool) return json({ trades: [], pool: null }, meta);

  const trades = await getTrades(chain, pool);
  return json({ trades, pool, source: "GeckoTerminal trades" }, meta);
});
