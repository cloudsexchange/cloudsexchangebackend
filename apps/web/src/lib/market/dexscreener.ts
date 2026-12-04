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
      60,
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
        for (const pair of response.pairs ?? []) {
          const key = pair.baseToken.address;
          const price = num(pair.priceUsd);
          const liquidity = num(pair.liquidity?.usd) ?? 0;
          const existing = out[key];
          if (!existing || liquidity > (existing.liquidityUsd ?? 0)) {
            out[key] = {
              priceUsd: price,
              marketCapUsd: num(pair.marketCap),
              liquidityUsd: num(pair.liquidity?.usd),
              symbol: pair.baseToken.symbol,
              name: pair.baseToken.name,
              imageUrl: pair.info?.imageUrl ?? null,
              change24h: num(pair.priceChange?.h24),
              volume24h: num(pair.volume?.h24),
              poolAddress: pair.pairAddress,
            };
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
