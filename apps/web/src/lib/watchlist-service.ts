import { dexPairsForTokens, dexTokenPrices, type DexPrice } from "@/lib/market/dexscreener";
import { getCandles } from "@/lib/market";
import type { MarketPool } from "@/lib/market/types";
import { getSecurityReport } from "@/lib/security";
import type { WatchAlertKind } from "@/lib/db/types";

export interface MarketMetrics {
  symbol: string | null;
  name: string | null;
  imageUrl: string | null;
  poolAddress: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24h: number | null;
  txns24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  holders: number | null;
  riskScore: number | null;
  riskLevel: string | null;
  sparkline: number[];
}

export const marketMetricsKey = (chain: string, address: string) =>
  `${chain}:${address.toLowerCase()}`;

interface TokenRef {
  chain: string;
  address: string;
}

const emptyMetrics = (): MarketMetrics => ({
  symbol: null,
  name: null,
  imageUrl: null,
  poolAddress: null,
  priceUsd: null,
  marketCapUsd: null,
  liquidityUsd: null,
  volume24hUsd: null,
  change24h: null,
  txns24h: null,
  buys24h: null,
  sells24h: null,
  holders: null,
  riskScore: null,
  riskLevel: null,
  sparkline: [],
});

/**
 * Shared market metrics for watchlist rows and alert evaluation. Every field
 * comes from a live provider (DexScreener pairs/prices, GeckoTerminal candles,
 * RugCheck/GoPlus security report); missing data stays null rather than being
 * estimated.
 */
export async function getMarketMetrics(
  tokens: TokenRef[],
  options: { security?: boolean; sparkline?: boolean; limit?: number } = {},
): Promise<Record<string, MarketMetrics>> {
  const { security = true, sparkline = true, limit = 30 } = options;
  const unique = new Map<string, TokenRef>();
  for (const token of tokens) {
    if (!token.address) continue;
    const key = marketMetricsKey(token.chain, token.address);
    if (!unique.has(key)) unique.set(key, token);
    if (unique.size >= limit) break;
  }
  const out: Record<string, MarketMetrics> = {};
  if (unique.size === 0) return out;
  for (const key of unique.keys()) out[key] = emptyMetrics();

  const addresses = [...new Set([...unique.values()].map((t) => t.address))];
  const [pools, prices] = await Promise.all([
    dexPairsForTokens(addresses).catch(() => [] as MarketPool[]),
    dexTokenPrices(addresses).catch((): Record<string, DexPrice> => ({})),
  ]);

  // Pick the deepest pool per chain+token. DexScreener addresses are unique
  // per chain; strict chain matching avoids leaking BSC data onto an EVM chain
  // that shares an address format.
  const bestPool = new Map<string, (typeof pools)[number]>();
  for (const pool of pools) {
    const address = pool.baseToken?.address;
    if (!address) continue;
    const key = marketMetricsKey(pool.chain, address);
    if (!out[key]) continue;
    const existing = bestPool.get(key);
    if (!existing || (pool.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)) bestPool.set(key, pool);
  }

  for (const [key, token] of unique) {
    const m = out[key];
    const pool = bestPool.get(key);
    const dex = prices[token.address] ?? null;
    if (pool) {
      m.symbol = pool.baseToken?.symbol ?? null;
      m.name = pool.baseToken?.name ?? null;
      m.imageUrl = pool.imageUrl ?? null;
      m.poolAddress = pool.poolAddress ?? null;
      m.priceUsd = pool.priceUsd ?? null;
      // Never relabel FDV as circulating market cap: only a reported market
      // cap populates this field; FDV stays a separate basis.
      m.marketCapUsd = pool.marketCapUsd ?? null;
      m.liquidityUsd = pool.liquidityUsd ?? null;
      m.volume24hUsd = pool.volume?.h24 ?? null;
      m.change24h = pool.change?.h24 ?? null;
      m.buys24h = pool.txns?.h24?.buys ?? null;
      m.sells24h = pool.txns?.h24?.sells ?? null;
      m.txns24h =
        m.buys24h != null || m.sells24h != null ? (m.buys24h ?? 0) + (m.sells24h ?? 0) : null;
    }
    if (dex) {
      if (m.symbol == null) m.symbol = dex.symbol;
      if (m.name == null) m.name = dex.name;
      if (m.imageUrl == null) m.imageUrl = dex.imageUrl;
      if (m.poolAddress == null) m.poolAddress = dex.poolAddress;
      if (m.priceUsd == null) m.priceUsd = dex.priceUsd;
      if (m.marketCapUsd == null) m.marketCapUsd = dex.marketCapUsd;
      if (m.liquidityUsd == null) m.liquidityUsd = dex.liquidityUsd;
      if (m.volume24hUsd == null) m.volume24hUsd = dex.volume24h;
      if (m.change24h == null) m.change24h = dex.change24h;
    }
  }

  const entries = [...unique.entries()];
  const tasks: Promise<void>[] = [];

  if (security) {
    for (const [key, token] of entries.slice(0, 24)) {
      tasks.push(
        (async () => {
          try {
            const m = out[key];
            const report = await getSecurityReport(token.chain, token.address, m.liquidityUsd);
            if (report.risk) {
              m.riskScore = report.risk.score;
              m.riskLevel = report.risk.level;
            }
            m.holders =
              report.holderCount ?? (report.holders && report.holders.length > 0 ? report.holders.length : null);
          } catch {
            // Leave security fields null when the provider is unavailable.
          }
        })(),
      );
    }
  }

  if (sparkline) {
    for (const [key, token] of entries.slice(0, 16)) {
      const m = out[key];
      const poolAddress = m.poolAddress;
      if (!poolAddress) continue;
      const chain = token.chain;
      tasks.push(
        (async () => {
          try {
            const candles = await getCandles(chain, poolAddress, "1h");
            const closes = candles
              .map((candle) => Number(candle.close))
              .filter((value) => Number.isFinite(value) && value > 0)
              .slice(-24);
            if (closes.length > 0) m.sparkline = closes;
          } catch {
            // Sparkline stays empty when no real candle history is available.
          }
        })(),
      );
    }
  }

  await Promise.allSettled(tasks);
  return out;
}

export function alertObservedValue(kind: WatchAlertKind, metrics: MarketMetrics): number | null {
  switch (kind) {
    case "price_above":
    case "price_below":
      return Number.isFinite(metrics.priceUsd ?? NaN) ? metrics.priceUsd : null;
    case "market_cap_above":
      return Number.isFinite(metrics.marketCapUsd ?? NaN) ? metrics.marketCapUsd : null;
    case "volume_above":
      return Number.isFinite(metrics.volume24hUsd ?? NaN) ? metrics.volume24hUsd : null;
    default:
      return null;
  }
}

export function alertConditionMet(kind: WatchAlertKind, threshold: number, observed: number): boolean {
  switch (kind) {
    case "price_above":
      return observed >= threshold;
    case "price_below":
      return observed <= threshold;
    case "market_cap_above":
      return observed >= threshold;
    case "volume_above":
      return observed >= threshold;
    default:
      return false;
  }
}

export function alertKindLabel(kind: WatchAlertKind): string {
  switch (kind) {
    case "price_above":
      return "Price above";
    case "price_below":
      return "Price below";
    case "market_cap_above":
      return "Market cap above";
    case "volume_above":
      return "24h volume above";
    default:
      return kind;
  }
}
