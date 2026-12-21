import { cached } from "@/lib/cache";
import { fetchJson } from "@/lib/http";
import { getChain } from "@clouds/core";
import type { MarketPool } from "./types";

const BASE = "https://api.dexscreener.com";

const DEX_TO_CLOUD: Record<string, string> = {
  ethereum: "ethereum",
  solana: "solana",
  bsc: "bsc",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  base: "base",
  avalanche: "avalanche",
  linea: "linea",
  mantle: "mantle",
  scroll: "scroll",
};

interface DexPair {
  chainId: string;
  dexId: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  priceNative?: string;
  txns?: Record<string, { buys: number; sells: number }>;
  volume?: Record<string, number>;
  priceChange?: Record<string, number>;
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: {
    imageUrl?: string;
    websites?: { url: string; label?: string }[];
    socials?: { url: string; type: string }[];
  };
}

interface DexSearchResponse {
  pairs: DexPair[] | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function dexChainId(chainId: string): string | null {
  for (const [dex, cloud] of Object.entries(DEX_TO_CLOUD)) {
    if (cloud === chainId) return dex;
  }
  return null;
}

function normalize(pair: DexPair): MarketPool | null {
  const chain = DEX_TO_CLOUD[pair.chainId];
  if (!chain) return null;
  const cloud = getChain(chain);
  if (!cloud) return null;
  const created = pair.pairCreatedAt ? new Date(pair.pairCreatedAt).toISOString() : null;
  const t = (k: string) => pair.txns?.[k] ?? { buys: 0, sells: 0 };
  return {
    chain,
    poolAddress: pair.pairAddress,
    name: `${pair.baseToken.symbol} / ${pair.quoteToken.symbol}`,
    dex: pair.dexId,
    baseToken: {
      address: pair.baseToken.address,
      name: pair.baseToken.name,
      symbol: pair.baseToken.symbol,
    },
    quoteToken: {
      address: pair.quoteToken.address,
      name: pair.quoteToken.name,
      symbol: pair.quoteToken.symbol,
    },
    priceUsd: num(pair.priceUsd),
    priceQuote: num(pair.priceNative),
    liquidityUsd: num(pair.liquidity?.usd),
    fdvUsd: num(pair.fdv),
    marketCapUsd: num(pair.marketCap),
    createdAt: created,
    volume: {
      m5: num(pair.volume?.m5),
      h1: num(pair.volume?.h1),
      h6: num(pair.volume?.h6),
      h24: num(pair.volume?.h24),
    },
    change: {
      m5: num(pair.priceChange?.m5),
      m15: null,
      m30: null,
      h1: num(pair.priceChange?.h1),
      h6: num(pair.priceChange?.h6),
      h24: num(pair.priceChange?.h24),
    },
    txns: { m5: t("m5"), h1: t("h1"), h24: t("h24") },
    source: "dexscreener",
    imageUrl: pair.info?.imageUrl ?? null,
    socials: pair.info?.socials ?? [],
    websites: pair.info?.websites ?? [],
    description: null,
  };
}

export async function dexSearch(query: string, limit = 30): Promise<MarketPool[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const result = await cached(
      `dex:search:${q.toLowerCase()}:${limit}`,
      120,
      async () => {
        const response = await fetchJson<DexSearchResponse>(
          `${BASE}/latest/dex/search?q=${encodeURIComponent(q)}`,
          { timeoutMs: 10_000, retries: 1 },
        );
        return (response.pairs ?? [])
          .map(normalize)
          .filter((p): p is MarketPool => p != null)
          .slice(0, limit);
      },
      60 * 30,
    );
    return result.value;
  } catch {
    return [];
  }
}

export async function dexPairsForToken(address: string): Promise<MarketPool[]> {
  try {
    const result = await cached(
      `dex:token:${address}`,
      45,
      async () => {
        const response = await fetchJson<DexSearchResponse>(`${BASE}/latest/dex/tokens/${address}`, {
          timeoutMs: 10_000,
          retries: 1,
        });
        return (response.pairs ?? [])
          .map(normalize)
          .filter((p): p is MarketPool => p != null);
      },
      60 * 30,
    );
    return result.value;
  } catch {
    return [];
  }
}

/**
 * Batched pair lookup for up to 30 token addresses per request. Used by
 * discovery to turn a list of announced tokens into rows with a real pool,
 * price and artwork without one request per token.
 */
export async function dexPairsForTokens(addresses: string[]): Promise<MarketPool[]> {
  const unique = [...new Set(addresses.map((a) => a.trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += 30) batches.push(unique.slice(index, index + 30));
  const results = await Promise.allSettled(
    batches.map((batch) =>
      cached(
        `dex:pairs:${[...batch].sort().join(",")}`,
        45,
        async () => {
          const response = await fetchJson<DexSearchResponse>(
            `${BASE}/latest/dex/tokens/${batch.join(",")}`,
            { timeoutMs: 10_000, retries: 1 },
          );
          return (response.pairs ?? []).map(normalize).filter((p): p is MarketPool => p != null);
        },
        60 * 30,
      ),
    ),
  );
  const out: MarketPool[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") out.push(...result.value.value);
  }
  return out;
}

export interface DexTokenImage {
  address: string;
  chain: string;
  imageUrl: string | null;
}

/**
 * Batched token logo resolution. DexScreener accepts up to 30 token addresses
 * per request and returns the highest-liquidity pair per token, which carries
 * `info.imageUrl`. Results are keyed by chain+address so the same contract
 * address on two chains resolves independently.
 */
export async function dexTokenImages(addresses: string[]): Promise<DexTokenImage[]> {
  const unique = [...new Set(addresses.map((a) => a.trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += 30) batches.push(unique.slice(index, index + 30));
  const results = await Promise.allSettled(
    batches.map((batch) =>
      cached(`dex:images:${[...batch].sort().join(",")}`, 120, () => fetchImageBatch(batch), 60 * 30),
    ),
  );
  const out: DexTokenImage[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") out.push(...result.value.value);
  }
  return out;
}

async function fetchImageBatch(batch: string[]): Promise<DexTokenImage[]> {
  const response = await fetchJson<DexSearchResponse>(
    `${BASE}/latest/dex/tokens/${batch.join(",")}`,
    { timeoutMs: 10_000, retries: 1 },
  );
  const best = new Map<string, { liquidity: number; imageUrl: string | null }>();
  for (const pair of response.pairs ?? []) {
    const chain = DEX_TO_CLOUD[pair.chainId];
    if (!chain) continue;
    const address = pair.baseToken.address;
    const key = `${chain}:${address.toLowerCase()}`;
    const liquidity = num(pair.liquidity?.usd) ?? 0;
    const existing = best.get(key);
    if (!existing || liquidity > existing.liquidity) {
      best.set(key, { liquidity, imageUrl: pair.info?.imageUrl ?? null });
    }
  }
  return [...best.entries()].map(([key, value]) => {
    const [chain, address] = key.split(":", 2);
    return { address, chain, imageUrl: value.imageUrl };
  });
}

export interface DexPrice {
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  symbol: string | null;
  name: string | null;
  imageUrl: string | null;
  change24h: number | null;
  volume24h: number | null;
  poolAddress: string | null;
}

/**
 * Real prices for token addresses. DexScreener accepts up to 30 addresses per
 * request, so larger sets are fetched in batches of 30 and merged. Each batch is
 * cached separately so repeated reads stay inside the provider rate limit.
 */
export async function dexTokenPrices(addresses: string[]): Promise<Record<string, DexPrice>> {
  const unique = [...new Set(addresses.map((a) => a.trim()).filter(Boolean))];
  if (unique.length === 0) return {};

  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += 30) {
    batches.push(unique.slice(index, index + 30));
  }

  const results = await Promise.allSettled(batches.map((batch) => fetchPriceBatch(batch)));
  const out: Record<string, DexPrice> = {};
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const [key, value] of Object.entries(result.value)) {
      const existing = out[key];
      if (!existing || (value.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)) out[key] = value;
    }
  }
  return out;
}

async function fetchPriceBatch(batch: string[]): Promise<Record<string, DexPrice>> {
  try {
    const result = await cached(
      `dex:prices:${[...batch].sort().join(",")}`,
      30,
      async () => {
        const response = await fetchJson<DexSearchResponse>(
          `${BASE}/latest/dex/tokens/${batch.join(",")}`,
          { timeoutMs: 10_000, retries: 1 },
        );
        const out: Record<string, DexPrice> = {};
        const requested = new Set(batch.map((a) => a.toLowerCase()));
        for (const pair of response.pairs ?? []) {
          const liquidity = num(pair.liquidity?.usd) ?? 0;
          const volume24h = num(pair.volume?.h24);
          const imageUrl = pair.info?.imageUrl ?? null;
          const poolAddress = pair.pairAddress;
          const basePrice = num(pair.priceUsd);
          const native = num(pair.priceNative);
          // A requested token can sit on either side of a pair. priceUsd is
          // always the BASE token's USD price; for a quote-side token the USD
          // price is baseUsd / priceNative (native = base priced in quote).
          const sides: { address: string; symbol: string | null; name: string | null; priceUsd: number | null; change24h: number | null }[] = [];
          if (requested.has(pair.baseToken.address.toLowerCase())) {
            sides.push({
              address: pair.baseToken.address,
              symbol: pair.baseToken.symbol,
              name: pair.baseToken.name,
              priceUsd: basePrice,
              change24h: num(pair.priceChange?.h24),
            });
          }
          if (requested.has(pair.quoteToken.address.toLowerCase())) {
            sides.push({
              address: pair.quoteToken.address,
              symbol: pair.quoteToken.symbol,
              name: pair.quoteToken.name,
              priceUsd: basePrice != null && native != null && native > 0 ? basePrice / native : null,
              // priceChange describes the base leg; meaningless for the quote side.
              change24h: null,
            });
          }
          for (const side of sides) {
            const key = side.address;
            const existing = out[key];
            if (!existing || liquidity > (existing.liquidityUsd ?? 0)) {
              out[key] = {
                priceUsd: side.priceUsd,
                marketCapUsd: num(pair.marketCap),
                liquidityUsd: num(pair.liquidity?.usd),
                symbol: side.symbol,
                name: side.name,
                imageUrl,
                change24h: side.change24h,
                volume24h,
                poolAddress,
              };
            }
          }
        }
        return out;
      },
      30,
    );
    return result.value;
  } catch {
    return {};
  }
}

/* ------------------------------------------------------------------ */
/* Discovery feeds: token profiles, boosts, community events.          */
/* These endpoints are public and rate-limited; callers must cache.     */
/* ------------------------------------------------------------------ */

export interface DexTokenProfile {
  chain: string;
  tokenAddress: string;
  icon: string | null;
  header: string | null;
  description: string | null;
  links: { type: string; url: string }[];
}

interface DexProfileRow {
  chainId?: string;
  tokenAddress?: string;
  icon?: string;
  header?: string;
  description?: string;
  links?: { type?: string; url?: string; label?: string }[];
}

function normalizeProfile(row: DexProfileRow): DexTokenProfile | null {
  const chain = DEX_TO_CLOUD[row.chainId ?? ""];
  if (!chain || !row.tokenAddress) return null;
  return {
    chain,
    tokenAddress: row.tokenAddress,
    icon: row.icon ?? null,
    header: row.header ?? null,
    description: row.description ?? null,
    links: (row.links ?? []).flatMap((link) =>
      link.url ? [{ type: link.type ?? "web", url: link.url }] : [],
    ),
  };
}

async function dexJson<T>(path: string): Promise<T> {
  return fetchJson<T>(`${BASE}${path}`, { timeoutMs: 10_000, retries: 1 });
}

/** Latest published token profiles — new projects announcing themselves. */
export async function dexLatestTokenProfiles(): Promise<DexTokenProfile[]> {
  try {
    const result = await cached("dex:profiles:latest", 60, async () => {
      const rows = await dexJson<DexProfileRow[]>("/token-profiles/latest/v1");
      return (Array.isArray(rows) ? rows : []).map(normalizeProfile).filter((p): p is DexTokenProfile => p != null);
    }, 60 * 30);
    return result.value;
  } catch {
    return [];
  }
}

/** Recently updated token profiles — community takeovers and edits. */
export async function dexRecentTokenProfiles(): Promise<DexTokenProfile[]> {
  try {
    const result = await cached("dex:profiles:recent", 60, async () => {
      const rows = await dexJson<DexProfileRow[]>("/token-profiles/recent-updates/v1");
      return (Array.isArray(rows) ? rows : []).map(normalizeProfile).filter((p): p is DexTokenProfile => p != null);
    }, 60 * 30);
    return result.value;
  } catch {
    return [];
  }
}

export interface DexBoost {
  chain: string;
  tokenAddress: string;
  amount: number | null;
  totalAmount: number | null;
}

interface DexBoostRow {
  url?: string;
  chainId?: string;
  tokenAddress?: string;
  amount?: number;
  totalAmount?: number;
}

function normalizeBoost(row: DexBoostRow): DexBoost | null {
  const chain = DEX_TO_CLOUD[row.chainId ?? ""];
  if (!chain || !row.tokenAddress) return null;
  return {
    chain,
    tokenAddress: row.tokenAddress,
    amount: num(row.amount),
    totalAmount: num(row.totalAmount),
  };
}

/** Newly boosted tokens (paid promotion on DexScreener). */
export async function dexLatestBoosts(): Promise<DexBoost[]> {
  try {
    const result = await cached("dex:boosts:latest", 60, async () => {
      const rows = await dexJson<DexBoostRow[]>("/token-boosts/latest/v1");
      return (Array.isArray(rows) ? rows : []).map(normalizeBoost).filter((b): b is DexBoost => b != null);
    }, 60 * 30);
    return result.value;
  } catch {
    return [];
  }
}

/** Top boosted tokens over the boost window. */
export async function dexTopBoosts(): Promise<DexBoost[]> {
  try {
    const result = await cached("dex:boosts:top", 120, async () => {
      const rows = await dexJson<DexBoostRow[]>("/token-boosts/top/v1");
      return (Array.isArray(rows) ? rows : []).map(normalizeBoost).filter((b): b is DexBoost => b != null);
    }, 60 * 60);
    return result.value;
  } catch {
    return [];
  }
}

const discoveryKey = (chain: string, address: string) => `${chain}:${address.toLowerCase()}`;

/**
 * Established symbols used to keep Discover dense across chains. These searches
 * run only inside the cached discovery aggregator (one refresh per 90s), never
 * per user request.
 */
const BLUE_CHIP_QUERIES = [
  "SOL", "ETH", "WETH", "USDC", "USDT", "WBTC", "BNB", "PEPE",
  "LINK", "UNI", "ARB", "OP", "DOGE", "SHIB", "AVAX", "POL",
  "TON", "TRX", "SUI", "APT",
];

/**
 * A real, keyless discovery set: tokens that just published a profile or
 * bought a boost on DexScreener, enriched with their best pair in one batched
 * lookup. This is the fallback that keeps Discover populated when
 * GeckoTerminal is rate-limited, and it is also the source of fresh launches.
 */
export async function dexDiscoveryPools(): Promise<MarketPool[]> {
  try {
    const result = await cached("dex:discovery:pools", 90, async () => {
      const [profiles, recent, latestBoosts, topBoosts] = await Promise.all([
        dexLatestTokenProfiles(),
        dexRecentTokenProfiles(),
        dexLatestBoosts(),
        dexTopBoosts(),
      ]);
      const searches = await Promise.all(BLUE_CHIP_QUERIES.map((query) => dexSearch(query, 40)));
      const iconByKey = new Map<string, string>();
      for (const profile of [...profiles, ...recent]) {
        if (profile.icon) iconByKey.set(discoveryKey(profile.chain, profile.tokenAddress), profile.icon);
      }
      const boostedKeys = new Set(
        [...latestBoosts, ...topBoosts].map((boost) => discoveryKey(boost.chain, boost.tokenAddress)),
      );
      const addresses = [
        ...new Set(
          [...profiles, ...recent, ...latestBoosts, ...topBoosts].map((row) => row.tokenAddress),
        ),
      ].slice(0, 120);
      const pairs = await dexPairsForTokens(addresses);
      const best = new Map<string, MarketPool>();
      for (const pair of [...pairs, ...searches.flat()]) {
        const key = discoveryKey(pair.chain, pair.baseToken.address);
        const existing = best.get(key);
        if (!existing || (pair.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)) {
          best.set(key, pair);
        }
      }
      return [...best.values()].map((pool) => {
        const key = discoveryKey(pool.chain, pool.baseToken.address);
        return {
          ...pool,
          imageUrl: pool.imageUrl ?? iconByKey.get(key) ?? null,
          boosted: boostedKeys.has(key),
        };
      });
    }, 60 * 15);
    return result.value;
  } catch {
    return [];
  }
}
