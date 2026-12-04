/**
 * Token risk assessment. The score is a weighted summary of *known* signals.
 * Missing information lowers confidence and adds a small uncertainty penalty;
 * it never counts as a clean signal. The score is not a safety guarantee.
 */

export type RiskLevel = "low" | "moderate" | "elevated" | "high" | "critical";
export type FactorSeverity = "info" | "low" | "medium" | "high" | "critical" | "unknown";

export interface RiskFactor {
  id: string;
  label: string;
  severity: FactorSeverity;
  detail: string;
  source: string;
  points: number;
}

export interface RiskInput {
  honeypot: boolean | null;
  mintAuthority: boolean | null;
  freezeAuthority: boolean | null;
  buyTaxBps: number | null;
  sellTaxBps: number | null;
  openSource: boolean | null;
  proxy: boolean | null;
  holderCount: number | null;
  top10ShareBps: number | null;
  lpLockedBps: number | null;
  liquidityUsd: number | null;
  creatorShareBps: number | null;
  sources: string[];
}

export interface RiskAssessment {
  /** 0 (no observed risk) to 100 (severe observed risk). */
  score: number;
  level: RiskLevel;
  /** 0..1 share of checks with a definitive answer. */
  confidence: number;
  factors: RiskFactor[];
  unknownCount: number;
  evaluatedAt: string;
  disclaimer: string;
}

const UNKNOWN_POINTS = 3;
const CHECK_COUNT = 12;

function add(factors: RiskFactor[], factor: Omit<RiskFactor, "points">, points: number) {
  factors.push({ ...factor, points });
}

export function assessTokenRisk(input: RiskInput, evaluatedAt = new Date().toISOString()): RiskAssessment {
  const factors: RiskFactor[] = [];
  let known = 0;
  let unknown = 0;
  const unknownFactor = (id: string, label: string, points = UNKNOWN_POINTS) => {
    unknown += 1;
    add(
      factors,
      {
        id,
        label,
        severity: "unknown",
        detail: "Provider did not return this signal. Treated as unknown, not as safe.",
        source: input.sources.join(", ") || "none",
      },
      points,
    );
  };

  let critical = false;

  if (input.honeypot === null) unknownFactor("honeypot", "Honeypot check");
  else {
    known += 1;
    if (input.honeypot) {
      critical = true;
      add(factors, { id: "honeypot", label: "Honeypot", severity: "critical", detail: "Simulated sells are blocked or taxed to zero.", source: "token security provider" }, 60);
    } else {
      add(factors, { id: "honeypot", label: "Honeypot check", severity: "low", detail: "Sell simulation succeeded.", source: "token security provider" }, 0);
    }
  }

  if (input.mintAuthority === null) unknownFactor("mint", "Mint authority");
  else {
    known += 1;
    if (input.mintAuthority) add(factors, { id: "mint", label: "Mint authority active", severity: "high", detail: "Supply can be increased by the deployer.", source: "token security provider" }, 18);
    else add(factors, { id: "mint", label: "Mint authority", severity: "low", detail: "Mint authority renounced or absent.", source: "token security provider" }, 0);
  }

  if (input.freezeAuthority === null) unknownFactor("freeze", "Freeze authority");
  else {
    known += 1;
    if (input.freezeAuthority) add(factors, { id: "freeze", label: "Freeze authority active", severity: "high", detail: "Holders can be frozen from transferring.", source: "token security provider" }, 14);
    else add(factors, { id: "freeze", label: "Freeze authority", severity: "low", detail: "No freeze authority.", source: "token security provider" }, 0);
  }

  const taxChecks: Array<[number | null, string]> = [
    [input.buyTaxBps, "buy"],
    [input.sellTaxBps, "sell"],
  ];
  for (const [tax, side] of taxChecks) {
    if (tax === null) unknownFactor(`${side}_tax`, `${side} tax`);
    else {
      known += 1;
      if (tax >= 1000) add(factors, { id: `${side}_tax`, label: `High ${side} tax`, severity: "high", detail: `${(tax / 100).toFixed(2)}% tax on ${side}.`, source: "token security provider" }, 18);
      else if (tax >= 500) add(factors, { id: `${side}_tax`, label: `${side} tax`, severity: "medium", detail: `${(tax / 100).toFixed(2)}% tax on ${side}.`, source: "token security provider" }, 8);
      else add(factors, { id: `${side}_tax`, label: `${side} tax`, severity: "low", detail: `${(tax / 100).toFixed(2)}% tax on ${side}.`, source: "token security provider" }, 0);
    }
  }

  if (input.openSource === null) unknownFactor("open_source", "Contract verification");
  else {
    known += 1;
    if (!input.openSource) add(factors, { id: "open_source", label: "Contract not verified", severity: "medium", detail: "Source code is not published by the explorer.", source: "explorer metadata" }, 10);
    else add(factors, { id: "open_source", label: "Contract verification", severity: "low", detail: "Source code is published.", source: "explorer metadata" }, 0);
  }

  if (input.proxy === null) unknownFactor("proxy", "Proxy / upgradeability");
  else {
    known += 1;
    if (input.proxy) add(factors, { id: "proxy", label: "Upgradeable contract", severity: "medium", detail: "Contract logic can be replaced by its admin.", source: "token security provider" }, 5);
    else add(factors, { id: "proxy", label: "Upgradeability", severity: "low", detail: "Contract is not a proxy.", source: "token security provider" }, 0);
  }

  if (input.holderCount === null) unknownFactor("holders", "Holder count");
  else {
    known += 1;
    if (input.holderCount < 100) add(factors, { id: "holders", label: "Very few holders", severity: "medium", detail: `${input.holderCount} holders observed.`, source: "holder index" }, 8);
    else add(factors, { id: "holders", label: "Holder count", severity: "low", detail: `${input.holderCount} holders observed.`, source: "holder index" }, 0);
  }

  if (input.top10ShareBps === null) unknownFactor("concentration", "Holder concentration");
  else {
    known += 1;
    const pct = input.top10ShareBps / 100;
    if (input.top10ShareBps >= 8000) add(factors, { id: "concentration", label: "Extreme holder concentration", severity: "critical", detail: `Top 10 wallets hold ${pct.toFixed(1)}% of supply.`, source: "holder index" }, 30);
    else if (input.top10ShareBps >= 5000) add(factors, { id: "concentration", label: "High holder concentration", severity: "high", detail: `Top 10 wallets hold ${pct.toFixed(1)}% of supply.`, source: "holder index" }, 14);
    else add(factors, { id: "concentration", label: "Holder concentration", severity: "low", detail: `Top 10 wallets hold ${pct.toFixed(1)}% of supply.`, source: "holder index" }, 0);
  }

  if (input.lpLockedBps === null) unknownFactor("lp_lock", "LP lock");
  else {
    known += 1;
    if (input.lpLockedBps < 5000) add(factors, { id: "lp_lock", label: "Liquidity not locked", severity: "medium", detail: `Only ${(input.lpLockedBps / 100).toFixed(1)}% of LP is verifiably locked.`, source: "LP analysis" }, 6);
    else add(factors, { id: "lp_lock", label: "LP lock", severity: "low", detail: `${(input.lpLockedBps / 100).toFixed(1)}% of LP verifiably locked.`, source: "LP analysis" }, 0);
  }

  if (input.liquidityUsd === null) unknownFactor("liquidity", "Liquidity");
  else {
    known += 1;
    if (input.liquidityUsd < 10_000) add(factors, { id: "liquidity", label: "Thin liquidity", severity: "high", detail: `$${Math.round(input.liquidityUsd).toLocaleString("en-US")} pool liquidity.`, source: "market data" }, 12);
    else if (input.liquidityUsd < 50_000) add(factors, { id: "liquidity", label: "Low liquidity", severity: "medium", detail: `$${Math.round(input.liquidityUsd).toLocaleString("en-US")} pool liquidity.`, source: "market data" }, 5);
    else add(factors, { id: "liquidity", label: "Liquidity", severity: "low", detail: `$${Math.round(input.liquidityUsd).toLocaleString("en-US")} pool liquidity.`, source: "market data" }, 0);
  }

  if (input.creatorShareBps === null) unknownFactor("creator_share", "Creator allocation");
  else {
    known += 1;
    if (input.creatorShareBps >= 1000) add(factors, { id: "creator_share", label: "Large creator allocation", severity: "high", detail: `Creator-linked wallets hold ${(input.creatorShareBps / 100).toFixed(1)}%.`, source: "holder index" }, 10);
    else add(factors, { id: "creator_share", label: "Creator allocation", severity: "low", detail: `Creator-linked wallets hold ${(input.creatorShareBps / 100).toFixed(1)}%.`, source: "holder index" }, 0);
  }

  const rawScore = factors.reduce((sum, f) => sum + f.points, 0);
  const score = Math.max(0, Math.min(100, critical ? Math.max(rawScore, 95) : rawScore));
  const level: RiskLevel =
    score >= 70 ? "high" : score >= 45 ? "elevated" : score >= 20 ? "moderate" : "low";

  return {
    score,
    level,
    confidence: Math.round((known / CHECK_COUNT) * 100) / 100,
    factors,
    unknownCount: unknown,
    evaluatedAt,
    disclaimer:
      "Risk signals are provided by third-party data and on-chain reads. They can be incomplete or wrong. A low score is not a guarantee of safety.",
  };
}

export function riskLevelLabel(level: RiskLevel): string {
  return level === "low" ? "Low" : level === "moderate" ? "Moderate" : level === "elevated" ? "Elevated" : level === "high" ? "High" : "Critical";
}
