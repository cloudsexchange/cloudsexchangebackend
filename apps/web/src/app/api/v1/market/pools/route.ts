import { NextRequest } from "next/server";
import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { listPools, summarize, FEED_CHAINS, type PoolFeed } from "@/lib/market";
import { ensureLiveFeed, liveIntervalStats } from "@/lib/market/live";
import { CHAINS, getChain } from "@clouds/core";

const FEEDS: PoolFeed[] = ["trending", "new", "volume", "marketcap", "gainers", "losers", "liquidity", "activity"];

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`market:pools:${clientIp(req)}`, 60, 60, meta);
  const params = req.nextUrl.searchParams;

  const requested = (params.get("chains") ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const chains = requested.length > 0 ? requested.filter((c) => getChain(c)?.marketNetwork) : FEED_CHAINS;
  if (chains.length === 0) {
    throw new ApiError(422, "no_chains", "None of the requested chains have a live market feed.", {
      available: FEED_CHAINS,
    });
  }

  const feedParam = (params.get("feed") ?? "trending") as PoolFeed;
  const feed = FEEDS.includes(feedParam) ? feedParam : "trending";
  const page = Math.max(1, Math.min(10, Number(params.get("page") ?? "1") || 1));
  const limit = Math.max(1, Math.min(200, Number(params.get("limit") ?? "100") || 100));
  const minLiquidity = params.get("minLiquidity");
  const query = params.get("q")?.trim() || undefined;

  // Warm the live ingestion engine so trade-buffer interval stats are
  // populated for tokens the indexers are already tracking.
  ensureLiveFeed();

  const result = await listPools({
    chains,
    feed,
    page,
    limit,
    query,
    minLiquidityUsd: minLiquidity ? Number(minLiquidity) || undefined : undefined,
  });

  return json(
    {
      pools: result.pools.map((pool) => ({
        ...pool,
        intervals: liveIntervalStats(pool.chain, pool.baseToken.address),
      })),
      stats: summarize(result.pools),
      failures: result.failures.map((id) => ({ chain: id, name: getChain(id)?.name ?? id })),
      partial: result.partial,
      feed,
      chains,
      availableChains: CHAINS.filter((c) => c.marketNetwork).map((c) => ({
        id: c.id,
        name: c.name,
        shortName: c.shortName,
        status: c.status,
      })),
      fetchedAt: new Date().toISOString(),
      source: "GeckoTerminal pools · DexScreener enrichment",
    },
    meta,
  );
});
