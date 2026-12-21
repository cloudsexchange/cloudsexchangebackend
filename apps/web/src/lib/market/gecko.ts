import { cachePeek, cached } from "@/lib/cache";
import { fetchJson, HttpError } from "@/lib/http";
import { requireChain } from "@clouds/core";
import type { Candle, MarketPool, MarketToken, MarketTrade, PoolFeed, Timeframe, TokenDetail } from "./types";

const BASE = "https://api.geckoterminal.com/api/v2";

interface GeckoTokenRef {
  data: { id: string; type: string };
}

/** Included token resource returned when a pools request uses ?include=. */
interface GeckoIncludedToken {
  id: string;
  type: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
    image_url?: string | null;
  };
}

interface GeckoPool {
  id: string;
  type: "pool";
  attributes: {
    address: string;
    name: string;
    image_url?: string | null;
    base_token_price_usd: string;
    base_token_price_quote_token?: string;
    pool_created_at: string | null;
    fdv_usd: string | null;
    market_cap_usd: string | null;
    reserve_in_usd: string | null;
    price_change_percentage: Record<string, string | null>;
    volume_usd: Record<string, string | null>;
    transactions: Record<string, { buys: number; sells: number; buyers?: number; sellers?: number }>;
  };
  relationships: {
    base_token: GeckoTokenRef;
    quote_token: GeckoTokenRef;
    dex: { data: { id: string } };
  };
}

interface GeckoPoolResponse {
  data: GeckoPool[];
  included?: GeckoIncludedToken[];
}

interface GeckoSinglePoolResponse {
  data: GeckoPool;
  included?: GeckoIncludedToken[];
}

interface GeckoToken {
  id: string;
  attributes: {
    address: string;
    name: string;
    symbol: string;
    decimals: number | null;
    image_url: string | null;
    coingecko_coin_id: string | null;
    total_supply: string | null;
    price_usd: string | null;
    fdv_usd: string | null;
    total_reserve_in_usd: string | null;
    market_cap_usd: string | null;
    volume_usd: Record<string, string | null> | null;
  };
}

interface GeckoTokenResponse {
  data: GeckoToken;
}

interface GeckoOhlcvResponse {
  data: {
    attributes: {
      ohlcv_list: [number, number, number, number, number, number][];
    };
  };
}

interface GeckoTradesResponse {
  data: Array<{
    attributes: {
      block_number: number | null;
      tx_hash: string;
      kind: "buy" | "sell";
      volume_in_usd: string | null;
      from_token_amount: string | null;
      to_token_amount: string | null;
      price_from_in_usd: string | null;
      price_to_in_usd: string | null;
      block_timestamp: string;
    };
  }>;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function tokenFromRelationship(
  rel: GeckoTokenRef,
  network: string,
  fallbackName: string,
  fallbackSymbol: string,
  included?: Map<string, GeckoIncludedToken>,
) {
  const raw = rel?.data?.id ?? "";
  const prefix = `${network}_`;
  const address = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  // Pool-list responses embed real token attributes only when the request
  // asks for them (?include=base_token,quote_token). Using them fixes both
  // wrong names (pool-name string splitting) and missing logos.
  const attrs = included?.get(raw)?.attributes;
  return {
    address,
    name: attrs?.name ?? fallbackName,
    symbol: attrs?.symbol ?? fallbackSymbol,
    imageUrl: attrs?.image_url ?? null,
  };
}

function includedTokenMap(included: GeckoIncludedToken[] | undefined): Map<string, GeckoIncludedToken> {
  const map = new Map<string, GeckoIncludedToken>();
  for (const item of included ?? []) {
    if (item?.id) map.set(item.id, item);
  }
  return map;
}

function normalizePool(
  pool: GeckoPool,
  chain: string,
  network: string,
  included?: Map<string, GeckoIncludedToken>,
): MarketPool {
  const a = pool.attributes;
  const nameParts = a.name.split(" / ");
  const baseSymbol = nameParts[0] ?? "?";
  const quoteSymbol = nameParts[1] ?? "?";
  const base = tokenFromRelationship(pool.relationships.base_token, network, baseSymbol, baseSymbol, included);
  const quote = tokenFromRelationship(pool.relationships.quote_token, network, quoteSymbol, quoteSymbol, included);
  const t = (key: string) => a.transactions?.[key] ?? { buys: 0, sells: 0 };
  return {
    chain,
    poolAddress: a.address,
    name: a.name,
    dex: pool.relationships.dex?.data?.id ?? "unknown",
    imageUrl: a.image_url ?? base.imageUrl ?? null,
    baseToken: base,
    quoteToken: quote,
    priceUsd: num(a.base_token_price_usd),
    priceQuote: num(a.base_token_price_quote_token),
    liquidityUsd: num(a.reserve_in_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    createdAt: a.pool_created_at,
    volume: {
      m5: num(a.volume_usd?.m5),
      h1: num(a.volume_usd?.h1),
      h6: num(a.volume_usd?.h6),
      h24: num(a.volume_usd?.h24),
    },
    change: {
      m5: num(a.price_change_percentage?.m5),
      m15: num(a.price_change_percentage?.m15),
      m30: num(a.price_change_percentage?.m30),
      h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6),
      h24: num(a.price_change_percentage?.h24),
    },
    txns: { m5: t("m5"), h1: t("h1"), h24: t("h24") },
    source: "geckoterminal",
  };
}

function normalizeGeckoToken(token: GeckoToken, chain: string): MarketToken {
  const a = token.attributes;
  return {
    chain,
    address: a.address,
    name: a.name,
    symbol: a.symbol,
    decimals: a.decimals,
    imageUrl: a.image_url,
    priceUsd: num(a.price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    liquidityUsd: num(a.total_reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    totalSupply: a.total_supply,
    coingeckoId: a.coingecko_coin_id,
  };
}

/**
 * GeckoTerminal's free tier allows ~30 requests/minute. This is a rolling
 * window limiter rather than a serial queue: a multi-chain page load can fetch
 * its chains concisely (small concurrency, minimum spacing) without ever
 * exceeding the minute budget, and a 429 puts every caller into a shared
 * cooldown instead of retrying into a longer ban.
 */
const GECKO_WINDOW_MS = 60_000;
const GECKO_MAX_PER_WINDOW = 24;
const GECKO_MIN_SPACING_MS = 300;
const GECKO_MAX_CONCURRENT = 4;
const geckoRecent: number[] = [];
let geckoInFlight = 0;
let geckoCooldownUntil = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True while GeckoTerminal is known to be rate-limiting this process. */
export function geckoCoolingDown(): boolean {
  return Date.now() < geckoCooldownUntil;
}

async function acquireGeckoSlot(): Promise<void> {
  for (;;) {
    const now = Date.now();
    while (geckoRecent.length > 0 && now - geckoRecent[0] >= GECKO_WINDOW_MS) geckoRecent.shift();
    if (now < geckoCooldownUntil) {
      // Fail fast rather than holding a page request for a minute. Callers
      // serve stale cache (or an honest empty state) until the cooldown ends.
      throw new HttpError("GeckoTerminal rate limited", 429, BASE);
    }
    if (geckoInFlight >= GECKO_MAX_CONCURRENT) {
      await sleep(100);
      continue;
    }
    if (geckoRecent.length >= GECKO_MAX_PER_WINDOW) {
      await sleep(Math.max(250, geckoRecent[0] + GECKO_WINDOW_MS - now + 50));
      continue;
    }
    const last = geckoRecent[geckoRecent.length - 1] ?? 0;
    if (now - last < GECKO_MIN_SPACING_MS) {
      await sleep(GECKO_MIN_SPACING_MS - (now - last));
      continue;
    }
    geckoRecent.push(now);
    geckoInFlight += 1;
    return;
  }
}

async function geckoScheduled<T>(run: () => Promise<T>): Promise<T> {
  await acquireGeckoSlot();
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) {
      geckoCooldownUntil = Date.now() + 60_000;
    }
    throw error;
  } finally {
    geckoInFlight = Math.max(0, geckoInFlight - 1);
  }
}

async function gecko<T>(path: string): Promise<T> {
  return geckoScheduled(() =>
    fetchJson<T>(`${BASE}${path}`, {
      timeoutMs: 12_000,
      // 429 is handled by the shared cooldown instead of an inline retry.
      retries: 0,
      headers: { accept: "application/json;version=20230302" },
    }),
  );
}

// ?include=base_token,quote_token makes GeckoTerminal embed real token
// name/symbol/logo attributes — without it relationships carry only ids and
// names had to be guessed by splitting the pool's display name.
const POOL_INCLUDE = "include=base_token,quote_token";

function feedPath(network: string, feed: PoolFeed, page: number): string {
  switch (feed) {
    case "trending":
      return `/networks/${network}/trending_pools?page=${page}&duration=1h&${POOL_INCLUDE}`;
    case "new":
      return `/networks/${network}/new_pools?page=${page}&${POOL_INCLUDE}`;
    default:
      return `/networks/${network}/pools?page=${page}&sort=h24_volume_usd_desc&${POOL_INCLUDE}`;
  }
}

/**
 * Pool lists are fetched per chain and merged by the caller. GeckoTerminal's
 * free tier rate limit is low, so lists are cached for 75 seconds and stale
 * data is prefered over an empty screen.
 */
export async function geckoPools(chainId: string, feed: PoolFeed, page = 1): Promise<MarketPool[]> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return [];
  const network = chain.marketNetwork;
  const key = `gecko:pools:${chainId}:${feed}:${page}`;
  try {
    const result = await cached(
      key,
      // Broad market lists are expensive on the free tier. A four-minute TTL
      // keeps all chains warm at roughly 2-3 requests/minute.
      240,
      async () => {
        const response = await gecko<GeckoPoolResponse>(feedPath(network, feed, page));
        const included = includedTokenMap(response.included);
        return response.data.map((pool) => normalizePool(pool, chainId, network, included));
      },
      60 * 20,
    );
    return result.value;
  } catch {
    return [];
  }
}

/**
 * Stale-while-revalidate pool read: return whatever this process already has
 * (even if older than its TTL) and refresh in the background. Page renders
 * never block on GeckoTerminal's rate-limit queue.
 */
export function geckoPoolsMemo(chainId: string, feed: PoolFeed, page = 1): MarketPool[] {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return [];
  const key = `gecko:pools:${chainId}:${feed}:${page}`;
  const hit = cachePeek<MarketPool[]>(key);
  void geckoPools(chainId, feed, page).catch(() => undefined);
  return hit ?? [];
}

export async function geckoTrendingMulti(chainId: string, pages: number[] = [1]): Promise<MarketPool[]> {
  const results: MarketPool[] = [];
  for (const page of pages) {
    results.push(...(await geckoPools(chainId, "trending", page)));
  }
  return results;
}

export async function geckoToken(chainId: string, address: string): Promise<MarketToken | null> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return null;
  try {
    const result = await cached(
      `gecko:token:${chainId}:${address}`,
      60,
      async () => {
        const response = await gecko<GeckoTokenResponse>(`/networks/${chain.marketNetwork}/tokens/${address}`);
        return normalizeGeckoToken(response.data, chainId);
      },
      60 * 30,
    );
    return result.value;
  } catch {
    return null;
  }
}

export async function geckoTokenPools(chainId: string, address: string): Promise<MarketPool[]> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return [];
  try {
    const result = await cached(
      `gecko:token-pools:${chainId}:${address}`,
      60,
      async () => {
        const response = await gecko<GeckoPoolResponse>(
          `/networks/${chain.marketNetwork}/tokens/${address}/pools?page=1&${POOL_INCLUDE}`,
        );
        const included = includedTokenMap(response.included);
        return response.data.map((pool) => normalizePool(pool, chainId, chain.marketNetwork!, included));
      },
      60 * 20,
    );
    return result.value;
  } catch {
    return [];
  }
}

export async function geckoPool(chainId: string, poolAddress: string): Promise<MarketPool | null> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return null;
  try {
    const result = await cached(
      `gecko:pool:${chainId}:${poolAddress}`,
      45,
      async () => {
        const response = await gecko<GeckoSinglePoolResponse>(
          `/networks/${chain.marketNetwork}/pools/${poolAddress}?${POOL_INCLUDE}`,
        );
        return normalizePool(response.data, chainId, chain.marketNetwork!, includedTokenMap(response.included));
      },
      60 * 20,
    );
    return result.value;
  } catch {
    return null;
  }
}

const TF_MAP: Partial<Record<Timeframe, { unit: "minute" | "hour" | "day"; aggregate: number }>> = {
  "1m": { unit: "minute", aggregate: 1 },
  "3m": { unit: "minute", aggregate: 3 },
  "5m": { unit: "minute", aggregate: 5 },
  "15m": { unit: "minute", aggregate: 15 },
  "30m": { unit: "minute", aggregate: 30 },
  "1h": { unit: "hour", aggregate: 1 },
  "4h": { unit: "hour", aggregate: 4 },
  "1d": { unit: "day", aggregate: 1 },
  "1w": { unit: "day", aggregate: 7 },
};

/** Provider supplies 1-minute candles at the finest; nothing is fabricated. */
export async function geckoCandles(chainId: string, poolAddress: string, timeframe: Timeframe): Promise<Candle[]> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return [];
  const tf = TF_MAP[timeframe];
  if (!tf) return [];
  try {
    const result = await cached(
      `gecko:ohlcv:${chainId}:${poolAddress}:${timeframe}`,
      timeframe === "1m" ? 15 : 45,
      async () => {
        const response = await gecko<GeckoOhlcvResponse>(
          `/networks/${chain.marketNetwork}/pools/${poolAddress}/ohlcv/${tf.unit}?aggregate=${tf.aggregate}&limit=1000`,
        );
        return (response.data.attributes.ohlcv_list ?? [])
          .map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }))
          .sort((a, b) => a.time - b.time);
      },
      60 * 30,
    );
    return result.value;
  } catch {
    return [];
  }
}

export async function geckoTrades(chainId: string, poolAddress: string, minUsd = 0): Promise<MarketTrade[]> {
  const chain = requireChain(chainId);
  if (!chain.marketNetwork) return [];
  try {
    const result = await cached(
      `gecko:trades:${chainId}:${poolAddress}:${minUsd}`,
      15,
      async () => {
        const response = await gecko<GeckoTradesResponse>(
          `/networks/${chain.marketNetwork}/pools/${poolAddress}/trades?trade_volume_in_usd_greater_than=${minUsd}`,
        );
        return (response.data ?? []).map((trade) => {
          const a = trade.attributes;
          const isBuy = a.kind === "buy";
          return {
            txHash: a.tx_hash,
            side: a.kind,
            volumeUsd: num(a.volume_in_usd),
            priceUsd: num(isBuy ? a.price_to_in_usd : a.price_from_in_usd),
            baseAmount: num(isBuy ? a.to_token_amount : a.from_token_amount),
            quoteAmount: num(isBuy ? a.from_token_amount : a.to_token_amount),
            wallet: null,
            timestamp: a.block_timestamp,
            block: a.block_number,
          } satisfies MarketTrade;
        });
      },
      60 * 10,
    );
    return result.value;
  } catch {
    return [];
  }
}

/**
 * Pools where the requested token is the base asset, deepest first.
 *
 * GeckoTerminal's `/tokens/{address}/pools` also returns pools where the token
 * is only the quote asset (for wrapped SOL that is most of Solana). Those
 * pools' `priceUsd`, FDV and OHLCV describe the *other* asset, so selecting
 * them as the token's primary pool plots another token's chart against this
 * token's header. Only base-side pools price the requested token directly.
 */
export function tokenBasePools(address: string, pools: MarketPool[]): MarketPool[] {
  const wanted = address.toLowerCase();
  return pools
    .filter((pool) => pool.baseToken.address.toLowerCase() === wanted)
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
}

export async function buildTokenDetail(chainId: string, address: string): Promise<TokenDetail | null> {
  const token = await geckoToken(chainId, address);
  const pools = await geckoTokenPools(chainId, address);
  const sorted = tokenBasePools(address, pools);
  // Quote-side pools alone cannot describe this token: their price, supply
  // and candles belong to their base asset.
  if (!token && sorted.length === 0) return null;
  const primary = sorted[0] ?? null;
  const derived: MarketToken =
    token ??
    ({
      chain: chainId,
      address,
      name: primary?.baseToken.name ?? address.slice(0, 6),
      symbol: primary?.baseToken.symbol ?? "?",
      decimals: null,
      imageUrl: null,
      priceUsd: primary?.priceUsd ?? null,
      fdvUsd: primary?.fdvUsd ?? null,
      marketCapUsd: primary?.marketCapUsd ?? null,
      liquidityUsd: primary?.liquidityUsd ?? null,
      volume24hUsd: primary?.volume.h24 ?? null,
      totalSupply: null,
      coingeckoId: null,
    } satisfies MarketToken);
  return {
    token: derived,
    pools: sorted,
    primaryPool: primary,
    pairs: sorted,
    socials: [],
    websites: [],
    description: null,
    source: "geckoterminal",
  };
}
