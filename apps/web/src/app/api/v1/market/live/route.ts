import { NextRequest } from "next/server";
import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { ensureLiveFeed, ensureLiveFeedReady, liveIntervalStats, liveQualitySummary, liveSnapshot, providerStatuses } from "@/lib/market/live";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VIEWS = ["new-pairs", "new-pools", "new-tokens", "trenches", "trending", "callouts", "all"] as const;
type View = (typeof VIEWS)[number];

export const GET = withApi(async (req: NextRequest, meta) => {
  await enforceRateLimit(`market:live:${clientIp(req)}`, 60, 60, meta);
  await ensureLiveFeedReady();
  const viewParam = req.nextUrl.searchParams.get("view") ?? "new-pairs";
  const view: View = (VIEWS as readonly string[]).includes(viewParam) ? (viewParam as View) : "new-pairs";
  const limit = Math.max(1, Math.min(500, Number(req.nextUrl.searchParams.get("limit") ?? "200") || 200));

  return json(
    {
      view,
      tokens: liveSnapshot(view, limit).map((token) => ({
        ...token,
        intervals: liveIntervalStats(token.chain, token.tokenAddress),
      })),
      providers: providerStatuses(),
      quality: liveQualitySummary(),
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
