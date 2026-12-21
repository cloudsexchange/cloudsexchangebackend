import { CHAINS, requireChain } from "@clouds/core";
import { birdeyeOhlcv, birdeyeTokenOverview, birdeyeTrades } from "@/lib/birdeye";
import { dexDiscoveryPools, dexPairsForToken, dexSearch, dexTokenImages } from "./dexscreener";
import { buildTokenDetail, geckoCandles, geckoPoolsMemo, geckoTrades } from "./gecko";
import { displayMarketCap, MAX_PLAUSIBLE_USD, plausibleUsd } from "./plausible";
import { MAX_PLAUSIBLE_PRICE_USD, sanitizePool } from "./sanitize";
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

/**
 * Merge live pool feeds across chains, deduplicated to one row per token.
 *
 * GeckoTerminal supplies the broad market but is rate-limited, so its pool
 * lists are read from a background-warmed cache. DexScreener's public
 * profile/boost feed supplies fresh, reliable rows (and artwork) and is what
 * keeps Discover populated when Gecko throttles the process.
 */
export async function listPools(options: ListPoolsOptions): Promise<ListPoolsResult> {
  const chains = options.chains.filter((id) => requireChain(id).marketNetwork);
  const geckoFeed = options.feed === "new" ? "new" : options.feed === "trending" ? "trending" : "volume";

  // Instant stale-while-revalidate reads; never block the page on the queue.
  const geckoRows = chains.flatMap((chain) => geckoPoolsMemo(chain, geckoFeed, 1));
  // DexScreener's discovery feed is global, so it must be narrowed to the
  // requested chains here — otherwise a Solana-only request returns BSC/ETH
  // rows alongside the Solana ones.
  const chainSet = new Set(chains);
  const discovery = (await dexDiscoveryPools().catch(() => [] as MarketPool[])).filter((row) =>
    chainSet.has(row.chain),
  );

  const failures: string[] = [];
  // Gecko is authoritative for the broad market and carries correct market
  // caps for majors. DexScreener adds breadth and fresh launches, but its rows
  // must not duplicate a symbol Gecko already priced (aggregators sometimes
  // misreport bridged stablecoin supply). Symbols present in Gecko win.
  const geckoKeys = new Set(geckoRows.map((row) => `${row.chain}:${row.baseToken.symbol.toUpperCase()}`));
  const discoveryExtra = discovery.filter(
    (row) => !geckoKeys.has(`${row.chain}:${row.baseToken.symbol.toUpperCase()}`),
  );
  let pools: MarketPool[] = [...geckoRows, ...discoveryExtra].map(sanitizePool);
  // Placeholder identities ("ERC20", "TOKEN", "?") are not real market rows.
  const PLACEHOLDER_SYMBOL = /^(erc20|token|unknown|tba|\?+)$/i;
  pools = pools.filter((row) => !PLACEHOLDER_SYMBOL.test(row.baseToken.symbol.trim()));
  // Ranking feeds only show rows with a validated price and valuation basis;
  // a corrupt provider row is quarantined instead of ranked with a fake %.
  if (options.feed === "trending" || options.feed === "gainers" || options.feed === "losers") {
    pools = pools.filter(
      (row) =>
        row.priceUsd != null &&
        displayMarketCap(row.marketCapUsd, row.fdvUsd) != null &&
        (row.liquidityUsd ?? 0) >= 1_000,
    );
  }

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
    case "marketcap":
      pools.sort(
        (a, b) =>
          (displayMarketCap(b.marketCapUsd, b.fdvUsd)?.value ?? 0) -
          (displayMarketCap(a.marketCapUsd, a.fdvUsd)?.value ?? 0),
      );
      break;
    case "activity":
      pools.sort((a, b) => (b.txns.h24.buys + b.txns.h24.sells) - (a.txns.h24.buys + a.txns.h24.sells));
      break;
    case "new":
      pools.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
      break;
    case "trending":
      // Log-scaled flow + liquidity on validated rows only: a dust pool can
      // no longer top the list through a huge flow/liquidity ratio.
      pools.sort((a, b) => {
        const score = (p: MarketPool) =>
          Math.log1p(p.volume.h1 ?? 0) + Math.log1p(p.volume.h24 ?? 0) * 0.1 + Math.log1p(p.liquidityUsd ?? 0) * 0.2;
        return score(b) - score(a);
      });
      break;
    default:
      pools.sort((a, b) => (b.volume.h24 ?? 0) - (a.volume.h24 ?? 0));
  }

  const sliced = dedupePools(pools).slice(0, options.limit ?? 100);
  const enriched = await enrichImages(sliced);
  return { pools: enriched, failures, partial: failures.length > 0 };
}

/**
 * Token logos must render without a click. GeckoTerminal pool rows carry no
 * image, so missing logos are resolved in one batched DexScreener lookup per
 * 30 addresses. Failures leave imageUrl null — the UI falls back to initials.
 */
async function enrichImages(pools: MarketPool[]): Promise<MarketPool[]> {
  const missing = pools.filter((p) => !p.imageUrl);
  if (missing.length === 0) return pools;
  const addresses = [...new Set(missing.map((p) => p.baseToken.address))].slice(0, 120);
  const images = await dexTokenImages(addresses).catch(() => [] as Awaited<ReturnType<typeof dexTokenImages>>);
  if (images.length === 0) return pools;
  const byKey = new Map(images.map((i) => [`${i.chain}:${i.address.toLowerCase()}`, i.imageUrl]));
  return pools.map((pool) => {
    if (pool.imageUrl) return pool;
    const url = byKey.get(`${pool.chain}:${pool.baseToken.address.toLowerCase()}`);
    return url ? { ...pool, imageUrl: url } : pool;
  });
}

export async function getTokenDetail(chain: string, address: string): Promise<TokenDetail | null> {
  const [geckoDetail, dexPairs, birdeye] = await Promise.all([
    buildTokenDetail(chain, address),
    dexPairsForToken(address),
    birdeyeTokenOverview(chain, address),
  ]);

  // Pairs returned for a token can have it on either side; only pairs where
  // it is the base token carry its own name/symbol/price in baseToken fields.
  const wanted = address.toLowerCase();
  const chainPairs = dexPairs.filter(
    (p) => p.chain === chain && p.baseToken.address.toLowerCase() === wanted,
  );
  const bestDex = [...chainPairs].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0] ?? null;

  if (!geckoDetail && !bestDex && !birdeye) return null;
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

  const birdeyeSocials = (birdeye?.socials ?? []).map((s) => ({ type: s.type, url: s.url }));
  const birdeyeWebsites = (birdeye?.websites ?? []).map((url) => ({ url }));

  // Provider pairs and headline figures pass the same canonical validation as
  // the live feeds: corrupt caps/FDVs/prices are dropped, never displayed.
  const cleanPairs = pairs.map(sanitizePool);
  let marketCapUsd = plausibleUsd(token.marketCapUsd ?? birdeye?.marketCapUsd ?? bestDex?.marketCapUsd ?? null);
  const fdvUsd = plausibleUsd(token.fdvUsd ?? birdeye?.fdvUsd ?? bestDex?.fdvUsd ?? null);
  if (marketCapUsd != null && fdvUsd != null && marketCapUsd > fdvUsd * 10) marketCapUsd = null;
  const priceRaw = token.priceUsd ?? birdeye?.priceUsd ?? bestDex?.priceUsd ?? null;
  const priceUsd =
    priceRaw != null && Number.isFinite(priceRaw) && priceRaw > 0 && priceRaw <= MAX_PLAUSIBLE_PRICE_USD ? priceRaw : null;
  const volumeRaw = token.volume24hUsd ?? birdeye?.volume24hUsd ?? bestDex?.volume.h24 ?? null;
  const volume24hUsd =
    volumeRaw != null && Number.isFinite(volumeRaw) && volumeRaw >= 0 && volumeRaw <= MAX_PLAUSIBLE_USD ? volumeRaw : null;

  return {
    token: {
      ...token,
      imageUrl: token.imageUrl ?? birdeye?.logo ?? bestDex?.imageUrl ?? null,
      priceUsd,
      liquidityUsd: plausibleUsd(token.liquidityUsd ?? birdeye?.liquidityUsd ?? bestDex?.liquidityUsd ?? null),
      volume24hUsd,
      marketCapUsd,
      fdvUsd,
      totalSupply: token.totalSupply ?? (birdeye?.supply.total != null ? String(birdeye.supply.total) : null),
    },
    pools: cleanPairs,
    primaryPool: cleanPairs[0] ?? null,
    pairs: cleanPairs,
    socials: bestDex?.socials?.length ? bestDex.socials : birdeyeSocials,
    websites: bestDex?.websites?.length ? bestDex.websites : birdeyeWebsites,
    description: bestDex?.description ?? null,
    source: [gecko ? "GeckoTerminal" : null, bestDex ? "DexScreener" : null, birdeye ? "Birdeye" : null].filter(Boolean).join(" + "),
  };
}

export async function searchMarket(query: string): Promise<MarketPool[]> {
  return (await dexSearch(query, 40)).map(sanitizePool);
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
