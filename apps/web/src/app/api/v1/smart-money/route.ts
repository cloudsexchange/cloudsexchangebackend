import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { getStore } from "@/lib/db";
import { viewCallouts } from "@/lib/social-service";
import { listPools, type MarketPool } from "@/lib/market";

export const dynamic = "force-dynamic";

/**
 * Smart money is derived from disclosed wallets on public callouts plus live
 * pool turnover. We do not have a wallet-labeling provider, so this endpoint
 * never labels an address as an institution or "smart" by inference: it ranks
 * wallets that authors publicly attached to callouts and shows the evidence.
 */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`smart-money:${clientIp(req)}`, 60, 60, meta);
  const store = await getStore();
  const callouts = await store.listCallouts({ limit: 400, offset: 0 });
  const views = await viewCallouts(store, callouts, null);

  const wallets = new Map<
    string,
    {
      address: string;
      chains: Set<string>;
      callouts: number;
      wins: number;
      scored: number;
      returnSum: number;
      returned: number;
      bestBps: number | null;
      symbols: Set<string>;
      lastSeen: string;
      verified: number;
      reported: number;
    }
  >();

  for (const view of views) {
    const address = view.walletAddress;
    if (!address) continue;
    const key = `${view.chain}:${address}`;
    const entry =
      wallets.get(key) ??
      {
        address,
        chains: new Set<string>(),
        callouts: 0,
        wins: 0,
        scored: 0,
        returnSum: 0,
        returned: 0,
        bestBps: null as number | null,
        symbols: new Set<string>(),
        lastSeen: view.createdAt,
        verified: 0,
        reported: 0,
      };
    entry.chains.add(view.chain);
    entry.callouts += 1;
    if (view.tokenSymbol) entry.symbols.add(view.tokenSymbol);
    if (view.createdAt > entry.lastSeen) entry.lastSeen = view.createdAt;
    if (view.verification === "verified") entry.verified += 1;
    if (view.verification === "reported") entry.reported += 1;
    if (view.performance.outcome === "target_reached" || view.performance.outcome === "stop_reached" || view.performance.outcome === "closed") {
      entry.scored += 1;
      if (view.performance.outcome === "target_reached") entry.wins += 1;
    }
    if (view.performance.returnBps != null) {
      entry.returnSum += view.performance.returnBps;
      entry.returned += 1;
      if (entry.bestBps == null || view.performance.returnBps > entry.bestBps) entry.bestBps = view.performance.returnBps;
    }
    wallets.set(key, entry);
  }

  const walletRows = [...wallets.values()]
    .map((entry) => ({
      address: entry.address,
      chains: [...entry.chains],
      callouts: entry.callouts,
      wins: entry.wins,
      scored: entry.scored,
      winRate: entry.scored > 0 ? entry.wins / entry.scored : null,
      avgReturnBps: entry.returned > 0 ? Math.round(entry.returnSum / entry.returned) : null,
      bestReturnBps: entry.bestBps,
      symbols: [...entry.symbols].slice(0, 6),
      lastSeen: entry.lastSeen,
      verified: entry.verified,
      reported: entry.reported,
    }))
    .sort((a, b) => {
      const ar = a.avgReturnBps ?? -Infinity;
      const br = b.avgReturnBps ?? -Infinity;
      if (br !== ar) return br - ar;
      return b.callouts - a.callouts;
    })
    .slice(0, 50);

  let pools: MarketPool[] = [];
  try {
    const feed = await listPools({
      feed: "trending",
      chains: ["solana", "ethereum", "base", "bsc", "arbitrum"],
      limit: 60,
    });
    pools = feed.pools;
  } catch {
    pools = [];
  }

  const momentum = pools
    .filter((pool) => (pool.liquidityUsd ?? 0) >= 50_000)
    .map((pool) => ({
      chain: pool.chain,
      name: pool.baseToken.name,
      symbol: pool.baseToken.symbol,
      address: pool.baseToken.address,
      poolAddress: pool.poolAddress,
      priceUsd: pool.priceUsd,
      liquidityUsd: pool.liquidityUsd,
      volume24hUsd: pool.volume.h24,
      change24h: pool.change.h24,
      turnover: pool.liquidityUsd && pool.volume.h24 ? pool.volume.h24 / pool.liquidityUsd : null,
      buys: pool.txns.h24.buys,
      sells: pool.txns.h24.sells,
    }))
    .sort((a, b) => (b.turnover ?? 0) - (a.turnover ?? 0))
    .slice(0, 20);

  return json(
    {
      wallets: walletRows,
      momentum,
      caveat:
        "Disclosed wallets come from callout authors and are not independently labelled. “Reported” means a transaction hash was supplied; it is not verified until an indexer matches it.",
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
