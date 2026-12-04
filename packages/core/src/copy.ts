/** Copy-strategy rule validation shared by the API and the worker. */

export interface CopyRules {
  buyMirroring: boolean;
  sellMirroring: boolean;
  fixedBuyUsd: number | null;
  sizePercent: number | null;
  maxTradeUsd: number;
  maxPositionUsd: number;
  maxDailySpendUsd: number;
  maxExposureUsd: number;
  maxSlippageBps: number;
  minLiquidityUsd: number;
  minMarketCapUsd: number | null;
  maxMarketCapUsd: number | null;
  minTokenAgeSeconds: number;
  minSecurityScore: number | null;
  allowlist: string[];
  blocklist: string[];
}

export interface QuoteLike {
  tokenAddress: string;
  chain: string;
  side: "buy" | "sell";
  notionalUsd: number;
  slippageBps: number;
  liquidityUsd: number | null;
  marketCapUsd: number | null;
  tokenAgeSeconds: number | null;
  securityScore: number | null;
  spentTodayUsd: number;
  currentExposureUsd: number;
  balancesUsd: number;
}

export type RuleDecision =
  | { allowed: true; sizeUsd: number; reasons: string[] }
  | { allowed: false; reasons: string[] };

const MAX_DAILY_CEILING = 1_000_000;

export function validateCopyRules(rules: CopyRules): string[] {
  const errors: string[] = [];
  if (!rules.buyMirroring && !rules.sellMirroring) errors.push("Enable buy mirroring, sell mirroring, or both.");
  if (rules.fixedBuyUsd != null && rules.fixedBuyUsd <= 0) errors.push("Fixed buy amount must be positive.");
  if (rules.sizePercent != null && (rules.sizePercent <= 0 || rules.sizePercent > 100)) errors.push("Size percentage must be between 0 and 100.");
  if (rules.fixedBuyUsd == null && rules.sizePercent == null) errors.push("Set a fixed buy amount or a percentage size.");
  if (rules.maxTradeUsd <= 0) errors.push("Maximum trade size must be positive.");
  if (rules.maxTradeUsd > MAX_DAILY_CEILING) errors.push("Maximum trade size exceeds the platform safety ceiling.");
  if (rules.maxPositionUsd < rules.maxTradeUsd) errors.push("Maximum position must be at least the maximum trade size.");
  if (rules.maxDailySpendUsd <= 0) errors.push("Daily spending cap must be positive.");
  if (rules.maxExposureUsd <= 0) errors.push("Maximum total exposure must be positive.");
  if (rules.maxSlippageBps <= 0 || rules.maxSlippageBps > 3000) errors.push("Maximum slippage must be between 0.01% and 30%.");
  if (rules.minMarketCapUsd != null && rules.maxMarketCapUsd != null && rules.minMarketCapUsd > rules.maxMarketCapUsd) errors.push("Minimum market cap exceeds maximum market cap.");
  if (rules.minSecurityScore != null && (rules.minSecurityScore < 0 || rules.minSecurityScore > 100)) errors.push("Security score must be between 0 and 100.");
  if (rules.allowlist.length > 0 && rules.blocklist.length > 0) errors.push("Use an allowlist or a blocklist, not both.");
  return errors;
}

/**
 * Decide whether a detected swap may be mirrored. Every check is server-side;
 * UI state is never trusted.
 */
export function evaluateCopyRules(rules: CopyRules, quote: QuoteLike): RuleDecision {
  const reasons: string[] = [];
  const blocking: string[] = [];

  if (quote.side === "buy" && !rules.buyMirroring) blocking.push("Buy mirroring is off.");
  if (quote.side === "sell" && !rules.sellMirroring) blocking.push("Sell mirroring is off.");

  let sizeUsd = rules.fixedBuyUsd ?? 0;
  if (rules.sizePercent != null) {
    sizeUsd = (quote.balancesUsd * rules.sizePercent) / 100;
  }
  sizeUsd = Math.min(sizeUsd, rules.maxTradeUsd);
  if (sizeUsd <= 0) blocking.push("Calculated trade size is zero.");
  if (sizeUsd > quote.balancesUsd) blocking.push("Insufficient available balance.");

  if (quote.spentTodayUsd + sizeUsd > rules.maxDailySpendUsd) blocking.push("Daily spending cap would be exceeded.");
  if (quote.currentExposureUsd + sizeUsd > rules.maxExposureUsd) blocking.push("Maximum total exposure would be exceeded.");
  if (!Number.isFinite(quote.slippageBps) || quote.slippageBps > rules.maxSlippageBps) blocking.push("Slippage exceeds the strategy limit.");
  if (quote.liquidityUsd == null) blocking.push("Liquidity is unknown; copy execution requires a liquidity reading.");
  else if (quote.liquidityUsd < rules.minLiquidityUsd) blocking.push("Pool liquidity is below the strategy minimum.");
  if (quote.marketCapUsd == null && (rules.minMarketCapUsd != null || rules.maxMarketCapUsd != null)) blocking.push("Market cap is unknown and a market-cap filter is set.");
  if (quote.marketCapUsd != null && rules.minMarketCapUsd != null && quote.marketCapUsd < rules.minMarketCapUsd) blocking.push("Market cap is below the strategy minimum.");
  if (quote.marketCapUsd != null && rules.maxMarketCapUsd != null && quote.marketCapUsd > rules.maxMarketCapUsd) blocking.push("Market cap is above the strategy maximum.");
  if (quote.tokenAgeSeconds != null && quote.tokenAgeSeconds < rules.minTokenAgeSeconds) blocking.push("Token is younger than the strategy minimum age.");
  if (rules.minSecurityScore != null) {
    if (quote.securityScore == null) blocking.push("Security score is unavailable but a minimum is set.");
    else if (quote.securityScore > 100 - rules.minSecurityScore) blocking.push("Token risk score does not meet the strategy requirement.");
  }

  const key = quote.tokenAddress.toLowerCase();
  if (rules.allowlist.length > 0 && !rules.allowlist.map((a) => a.toLowerCase()).includes(key)) blocking.push("Token is not on the allowlist.");
  if (rules.blocklist.map((a) => a.toLowerCase()).includes(key)) blocking.push("Token is on the blocklist.");

  if (blocking.length > 0) return { allowed: false, reasons: blocking };
  reasons.push(`Size $${sizeUsd.toFixed(2)} is within all configured limits.`);
  return { allowed: true, sizeUsd, reasons };
}
