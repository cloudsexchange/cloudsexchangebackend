import type { LiveToken } from "./live";
import type { MarketPool } from "./types";
import {
  displayMarketCap,
  MAX_ABS_CHANGE_PCT,
  MAX_PLAUSIBLE_PRICE_USD,
  MAX_PLAUSIBLE_USD,
  plausibleUsd,
} from "./plausible";

export { MAX_ABS_CHANGE_PCT, MAX_PLAUSIBLE_PRICE_USD } from "./plausible";

/**
 * Canonical validation for provider-reported market data.
 *
 * Provider payloads (GeckoTerminal/DexScreener/Birdeye) occasionally contain
 * corrupt supply attachments or overflowed percentage math: a token with $0.09
 * of volume can arrive with a $4.9M price, a $263T FDV and a 1.6e18% change.
 * Rendering those numbers as fact is worse than showing "?" — worse still, a
 * single absurd `change` value lets a dead token top the Trending ranking.
 *
 * Every incoming value is validated once here, at normalization time, and the
 * cleaned record is what enters the store, the snapshot and the API. Invalid
 * values become null (never a guessed replacement), and the token carries a
 * `dataQuality` verdict so ranked views can exclude unverified rows instead of
 * formatting them as if they were real.
 */

/** Trending requires real liquidity, not a $0.06 pool. */
export const MIN_TRENDING_LIQUIDITY_USD = 1_000;
/** A row that has not been refreshed by any provider for this long is stale. */
export const MAX_TRENDING_AGE_MS = 30 * 60_000;
/** New-pair rows older than this leave the launch window. */
export const LAUNCH_WINDOW_MS = 7 * 24 * 3600_000;

export type DataQuality = "verified" | "partial" | "unverified";

export interface SanitizedToken extends LiveToken {
  dataQuality: DataQuality;
  qualityFlags: string[];
}

function finitePositive(value: number | null | undefined, max: number): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0 || value > max) return null;
  return value;
}

function finiteNonNegative(value: number | null | undefined, max: number): number | null {
  if (value == null || !Number.isFinite(value) || value < 0 || value > max) return null;
  return value;
}

function cleanPct(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || Math.abs(value) > MAX_ABS_CHANGE_PCT) return null;
  return value;
}

function cleanCount(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function cleanWindow<T extends Record<string, number | null | undefined>>(
  window: T | null | undefined,
  keys: readonly string[],
  pick: (value: number | undefined) => number | null,
  issues: string[],
  flag: string,
): T {
  const out: Record<string, number | null> = {};
  let bad = false;
  for (const key of keys) {
    const raw = window?.[key];
    const value = typeof raw === "number" ? pick(raw) : null;
    if (raw != null && value == null) bad = true;
    out[key] = value;
  }
  if (bad) issues.push(flag);
  return out as T;
}

/**
 * Validate one token record. Pure: returns a cleaned copy and never mutates the
 * input. Idempotent — sanitizing an already-cleaned record changes nothing.
 */
export function sanitizeToken(
  token: LiveToken,
  options: { preserveFlags?: boolean } = {},
): SanitizedToken {
  const issues: string[] = [];
  const priorFlags = options.preserveFlags && Array.isArray(token.qualityFlags) ? token.qualityFlags : [];

  const rawPrice = token.priceUsd;
  const priceUsd = finitePositive(rawPrice, MAX_PLAUSIBLE_PRICE_USD);
  if (rawPrice != null && priceUsd == null) issues.push("price_out_of_range");

  const rawMc = token.marketCapUsd;
  const rawFdv = token.fdvUsd;
  let marketCapUsd = plausibleUsd(rawMc);
  if (rawMc != null && marketCapUsd == null) issues.push("marketcap_implausible");
  let fdvUsd = plausibleUsd(rawFdv);
  if (rawFdv != null && fdvUsd == null) issues.push("fdv_implausible");
  // Circulating market cap cannot exceed FDV by an order of magnitude. When it
  // does, the MC supply attachment is corrupt; drop MC rather than keep it.
  if (marketCapUsd != null && fdvUsd != null && marketCapUsd > fdvUsd * 10) {
    issues.push("marketcap_incoherent_with_fdv");
    marketCapUsd = null;
  }

  const rawLiquidity = token.liquidityUsd;
  const liquidityUsd = finitePositive(rawLiquidity, MAX_PLAUSIBLE_USD);
  if (rawLiquidity != null && liquidityUsd == null) issues.push("liquidity_implausible");

  // A multi-billion valuation attached to a $100 pool is a corrupt supply or
  // decimals field, not a real market. Cap/liquidity ratios above 10^6 are
  // beyond any credible pool (even a $1B asset with $100 of liquidity is only
  // 10^7; the observed false rows were 10^7-10^15), so null the valuation
  // rather than rank it at the top of a market list. Only applied when a
  // positive liquidity figure was actually supplied.
  const VALUATION_LIQUIDITY_RATIO_MAX = 1_000_000;
  if (liquidityUsd != null) {
    let incoherent = false;
    if (marketCapUsd != null && marketCapUsd > liquidityUsd * VALUATION_LIQUIDITY_RATIO_MAX) {
      marketCapUsd = null;
      incoherent = true;
    }
    if (fdvUsd != null && fdvUsd > liquidityUsd * VALUATION_LIQUIDITY_RATIO_MAX) {
      fdvUsd = null;
      incoherent = true;
    }
    if (incoherent) issues.push("valuation_incoherent_with_liquidity");
  }

  const volume = cleanWindow(
    token.volume,
    ["m5", "h1", "h6", "h24"],
    (v) => finiteNonNegative(v, MAX_PLAUSIBLE_USD),
    issues,
    "volume_implausible",
  );
  const change = cleanWindow(
    token.change,
    ["m5", "m15", "m30", "h1", "h6", "h24"],
    cleanPct,
    issues,
    "change_implausible",
  );

  const rawTxns = token.txns;
  const txns = {
    m5: { buys: cleanCount(rawTxns?.m5?.buys), sells: cleanCount(rawTxns?.m5?.sells) },
    h1: { buys: cleanCount(rawTxns?.h1?.buys), sells: cleanCount(rawTxns?.h1?.sells) },
    h24: { buys: cleanCount(rawTxns?.h24?.buys), sells: cleanCount(rawTxns?.h24?.sells) },
  };

  // Supplies feed live MC/FDV recomputation — bound them so a corrupt value
  // cannot produce an absurd valuation downstream.
  const cleanSupply = (value: number | null | undefined): number | null =>
    value != null && Number.isFinite(value) && value > 0 && value <= 1e18 ? value : null;
  const circulatingSupply = cleanSupply(token.circulatingSupply);
  const totalSupply = cleanSupply(token.totalSupply);

  const priceHistory = token.priceHistory?.filter(
    (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_PLAUSIBLE_PRICE_USD,
  );

  const hasCap = displayMarketCap(marketCapUsd, fdvUsd) != null;
  const hasVerifiedCap = marketCapUsd != null;
  const hasFlow = liquidityUsd != null || (volume.h24 ?? 0) > 0 || (volume.h1 ?? 0) > 0;
  // "verified" requires an actual circulating market cap; an FDV-only row is
  // usable but stays "partial" so surfaces can keep its basis labelled.
  const dataQuality: DataQuality =
    priceUsd != null && hasVerifiedCap && hasFlow
      ? "verified"
      : priceUsd != null || hasCap
        ? "partial"
        : "unverified";

  return {
    ...token,
    priceUsd,
    marketCapUsd,
    fdvUsd,
    circulatingSupply,
    totalSupply,
    liquidityUsd,
    volume,
    change,
    txns,
    ...(priceHistory ? { priceHistory } : {}),
    dataQuality,
    qualityFlags: [...new Set([...issues, ...priorFlags])],
  };
}

/**
 * Same validation for pool-list payloads (`/api/v1/market/pools`, search,
 * token detail pairs), so every public market response shares one floor.
 */
export function sanitizePool(pool: MarketPool): MarketPool {
  const token = sanitizeToken({
    chain: pool.chain,
    tokenAddress: pool.baseToken.address,
    poolAddress: pool.poolAddress,
    dex: pool.dex,
    name: pool.baseToken.name,
    symbol: pool.baseToken.symbol,
    imageUrl: pool.imageUrl ?? null,
    priceUsd: pool.priceUsd,
    marketCapUsd: pool.marketCapUsd,
    fdvUsd: pool.fdvUsd,
    liquidityUsd: pool.liquidityUsd,
    volume: pool.volume,
    change: pool.change,
    txns: pool.txns,
    createdAt: pool.createdAt,
    discoveredAt: pool.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: pool.source,
    boosted: pool.boosted ?? false,
    holders: null,
    launchpad: null,
  });
  return {
    ...pool,
    priceUsd: token.priceUsd,
    marketCapUsd: token.marketCapUsd,
    fdvUsd: token.fdvUsd,
    liquidityUsd: token.liquidityUsd,
    volume: token.volume,
    change: token.change,
    txns: token.txns,
    boosted: token.boosted,
  };
}

/** True when the token has at least a validated price and valuation basis. */
export function hasValidMarketSignal(token: LiveToken): boolean {
  return token.priceUsd != null && displayMarketCap(token.marketCapUsd, token.fdvUsd) != null;
}

/**
 * General market-list eligibility (the "all" ranking): a validated price and
 * valuation plus a real pool. FDV-only rows qualify when they have liquidity,
 * and stay labelled as FDV; a valuation with no tradable pool does not top a
 * market ranking.
 */
export function isMarketListEligible(token: LiveToken): boolean {
  return hasValidMarketSignal(token) && (token.liquidityUsd ?? 0) >= MIN_TRENDING_LIQUIDITY_USD;
}

/** Trending eligibility: verified data, real liquidity, recent refresh and flow. */
export function isTrendingEligible(token: LiveToken, now = Date.now()): boolean {
  if (token.dataQuality === "unverified" || !hasValidMarketSignal(token)) return false;
  if ((token.liquidityUsd ?? 0) < MIN_TRENDING_LIQUIDITY_USD) return false;
  const updated = new Date(token.updatedAt).getTime();
  if (!Number.isFinite(updated) || now - updated > MAX_TRENDING_AGE_MS) return false;
  return (token.volume.h1 ?? 0) > 0 || (token.volume.h24 ?? 0) > 0;
}

/**
 * Purpose-specific Trending score. Log scales keep a single whale print or a
 * tiny pool from dominating; the change term is bounded because sanitized
 * values are already capped.
 */
export function trendingScore(token: LiveToken): number {
  const flow = (token.volume.h1 ?? 0) + (token.volume.h24 ?? 0) * 0.05;
  const liquidity = token.liquidityUsd ?? 0;
  const change = Math.max(-99, Math.min(1_000, token.change.h1 ?? 0));
  return Math.log1p(flow) * 0.6 + Math.log1p(liquidity) * 0.25 + change / 100;
}
