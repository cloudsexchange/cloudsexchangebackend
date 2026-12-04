import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { searchMarket } from "@/lib/market";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`market:search:${clientIp(req)}`, 30, 60, meta);
  const query = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2) return json({ pools: [], query }, meta);
  const pools = await searchMarket(query);
  return json({ pools, query, source: "DexScreener search" }, meta);
});
