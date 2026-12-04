import { CHAINS, requireChain } from "@clouds/core";
import { dexPairsForToken, dexSearch } from "./dexscreener";
import { buildTokenDetail, geckoCandles, geckoPools, geckoTrades } from "./gecko";
import type { Candle, MarketPool, MarketTrade, PoolFeed, Timeframe, TokenDetail } from "./types";

export * from "./types";

export const FEED_CHAINS = CHAINS.filter((c) => c.marketNetwork !== null && c.status !== "coming_soon").map(
  (c) => c.id,
);

function dedupePools(pools: MarketPool[]): MarketPool[] {
  const seen = new Map<string, MarketPool>();
  for (const pool of pools) {
    const key = `${pool.chain}:${pool.baseToken.address}`;
    const existing = seen.get(key);
    if (!existing || (pool.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)) {
      seen.set(key, pool);
    }
  }
  return [...seen.values()];
}

export interface ListPoolsOptions {
  chains: string[];
  feed: PoolFeed;
  page?: number;
  limit?: number;
  minLiquidityUsd?: number;
  query?: string;
}

export type ListPoolsResult = {
  pools: MarketPool[];
  failures: string[];
  partial: boolean;
};

/** Merge live pool feeds across chains, deduplicated to one row per token. */
export async function listPools(options: ListPoolsOptions): Promise<ListPoolsResult> {
  const chains = options.chains.filter((id) => requireChain(id).marketNetwork);
  // A single chain gets two pages; an aggregate view fetches one page per chain
  // to stay inside the provider's free-tier rate limit.
  const pages = chains.length === 1 ? [1, 2] : [1];

  const results = await Promise.allSettled(
    chains.map(async (chain) => {
      const geckoFeed = options.feed === "new" ? "new" : options.feed === "trending" ? "trending" : "volume";
      const pagesData = await Promise.all(pages.map((p) => geckoPools(chain, geckoFeed, p)));
      return pagesData.flat();
    }),
  );

  const failures: string[] = [];
  let pools: MarketPool[] = [];
  results.forEach((result, i) => {
    if (result.status === "fulfilled") pools.push(...result.value);
    else failures.push(chains[i]);
  });

  if (options.query) {
    const q = options.query.toLowerCase();
    pools = pools.filter(
      (p) =>
        p.baseToken.symbol.toLowerCase().includes(q) ||
        p.baseToken.name.toLowerCase().includes(q) ||
        p.baseToken.address.toLowerCase() === q ||
        p.poolAddress.toLowerCase() === q,
    );
  }

  if (options.minLiquidityUsd != null) {
    pools = pools.filter((p) => (p.liquidityUsd ?? 0) >= options.minLiquidityUsd!);
  }

  switch (options.feed) {
    case "gainers":
      pools.sort((a, b) => (b.change.h24 ?? -Infinity) - (a.change.h24 ?? -Infinity));
      break;
    case "losers":
      pools.sort((a, b) => (a.change.h24 ?? Infinity) - (b.change.h24 ?? Infinity));
      break;
    case "liquidity":
      pools.sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
      break;
    case "activity":
      pools.sort((a, b) => (b.txns.h24.buys + b.txns.h24.sells) - (a.txns.h24.buys + a.txns.h24.sells));
      break;
    case "new":
      pools.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
      break;
    case "trending":
      pools.sort(
        (a, b) =>
          (b.volume.h1 ?? 0) / Math.max(1, b.liquidityUsd ?? 1) -
          (a.volume.h1 ?? 0) / Math.max(1, a.liquidityUsd ?? 1),
      );
      break;
    default:
      pools.sort((a, b) => (b.volume.h24 ?? 0) - (a.volume.h24 ?? 0));
  }

  return {
    pools: dedupePools(pools).slice(0, options.limit ?? 100),
    failures,
    partial: failures.length > 0,
  };
}

export async function getTokenDetail(chain: string, address: string): Promise<TokenDetail | null> {
  const [geckoDetail, dexPairs] = await Promise.all([buildTokenDetail(chain, address), dexPairsForToken(address)]);

  const chainPairs = dexPairs.filter((p) => p.chain === chain);
  const bestDex = [...chainPairs].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0] ?? null;

  if (!geckoDetail && !bestDex) return null;
  const gecko = geckoDetail;

  const pairs = gecko ? [...gecko.pairs] : [];
  for (const pair of chainPairs) {
    if (!pairs.some((p) => p.poolAddress.toLowerCase() === pair.poolAddress.toLowerCase())) pairs.push(pair);
  }
  pairs.sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));

  const token = gecko?.token ?? {
    chain,
    address,
    name: bestDex?.baseToken.name ?? address,
    symbol: bestDex?.baseToken.symbol ?? "?",
    decimals: null,
    imageUrl: bestDex?.imageUrl ?? null,
    priceUsd: bestDex?.priceUsd ?? null,
    fdvUsd: bestDex?.fdvUsd ?? null,
    marketCapUsd: bestDex?.marketCapUsd ?? null,
    liquidityUsd: bestDex?.liquidityUsd ?? null,
    volume24hUsd: bestDex?.volume.h24 ?? null,
    totalSupply: null,
    coingeckoId: null,
  };

  return {
    token: {
      ...token,
      imageUrl: token.imageUrl ?? bestDex?.imageUrl ?? null,
      priceUsd: token.priceUsd ?? bestDex?.priceUsd ?? null,
      liquidityUsd: token.liquidityUsd ?? bestDex?.liquidityUsd ?? null,
      volume24hUsd: token.volume24hUsd ?? bestDex?.volume.h24 ?? null,
    },
    pools: pairs,
    primaryPool: pairs[0] ?? null,
    pairs,
    socials: bestDex?.socials ?? [],
    websites: bestDex?.websites ?? [],
    description: bestDex?.description ?? null,
    source: [gecko ? "GeckoTerminal" : null, bestDex ? "DexScreener" : null].filter(Boolean).join(" + "),
  };
}

export async function searchMarket(query: string): Promise<MarketPool[]> {
  return dexSearch(query, 40);
}

export async function getCandles(chain: string, pool: string, timeframe: Timeframe): Promise<Candle[]> {
  return geckoCandles(chain, pool, timeframe);
}

export async function getTrades(chain: string, pool: string): Promise<MarketTrade[]> {
  return geckoTrades(chain, pool);
}

export interface TrendingStats {
  totalPools: number;
  totalVolume24h: number;
  totalLiquidity: number;
  gainers: number;
  losers: number;
}

export function summarize(pools: MarketPool[]): TrendingStats {
  return {
    totalPools: pools.length,
    totalVolume24h: pools.reduce((s, p) => s + (p.volume.h24 ?? 0), 0),
    totalLiquidity: pools.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0),
    gainers: pools.filter((p) => (p.change.h24 ?? 0) > 0).length,
    losers: pools.filter((p) => (p.change.h24 ?? 0) < 0).length,
  };
}
