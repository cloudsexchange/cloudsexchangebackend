import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { getStore } from "@/lib/db";
import { getCachedLeaderboard } from "@/lib/leaderboard-service";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`leaderboard:${clientIp(req)}`, 60, 60, meta);
  const windowKey = req.nextUrl.searchParams.get("window") ?? "all";
  const sortKey = req.nextUrl.searchParams.get("sort") ?? "pnl";
  const chainFilter = req.nextUrl.searchParams.get("chain") ?? "all";

  const store = await getStore();
  const result = await getCachedLeaderboard(store, {
    windowKey,
    sortKey,
    chainFilter,
  });

  return json(
    {
      ...result.payload,
      window: result.windowKey,
      sort: result.sortKey,
      chain: result.chainFilter,
      cached: result.cached,
    },
    meta,
  );
});
