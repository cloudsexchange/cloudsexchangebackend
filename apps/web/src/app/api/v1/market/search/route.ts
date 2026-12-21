import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { searchMarket } from "@/lib/market";
import { ensureLiveFeedReady, searchLive } from "@/lib/market/live";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`market:search:${clientIp(req)}`, 30, 60, meta);
  const query = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2) return json({ pools: [], live: [], query }, meta);

  await ensureLiveFeedReady();

  // Live store hits are instant and include tokens discovered seconds ago.
  // DexScreener provides the deep indexed search across every listed pair.
  const [pools, live] = await Promise.all([
    searchMarket(query).catch(() => []),
    Promise.resolve(searchLive(query, 12)),
  ]);

  return json(
    {
      pools,
      live,
      query,
      source: "Clouds live feed + DexScreener search",
    },
    meta,
  );
});
