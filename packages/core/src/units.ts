/**
 * Exact unit arithmetic for financial values. All balances and swap amounts are
 * bigint base units; percentages are basis points. No binary floating point is
 * used for money.
 */

export const BPS_DENOMINATOR = 10_000n;

/** Cloud platform fee: 75 basis points (0.75%) of executed notional. */
export const CLOUDS_FEE_BPS = 75n;

export class UnitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnitError";
  }
}

/** Parse a human decimal string ("12.345") into integer base units. */
export function parseUnits(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new UnitError(`Invalid decimals: ${decimals}`);
  }
  const trimmed = value.trim();
  if (!/^-?\d*(\.\d*)?$/.test(trimmed) || trimmed === "" || trimmed === "." || trimmed === "-") {
    throw new UnitError(`Invalid decimal value: ${value}`);
  }
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole = "0", frac = ""] = unsigned.split(".");
  const padded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const base = BigInt((whole || "0") + padded);
  return negative ? -base : base;
}

/** Format integer base units into a plain decimal string, trimming trailing zeros. */
export function formatUnits(value: bigint, decimals: number, maxFractionDigits = decimals): string {
  if (!Number.isInteger(decimals) || decimals < 0) throw new UnitError(`Invalid decimals: ${decimals}`);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  if (decimals === 0) return `${negative ? "-" : ""}${whole.toString()}`;
  let fracStr = frac.toString().padStart(decimals, "0").slice(0, Math.max(0, maxFractionDigits));
  fracStr = fracStr.replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toString()}${fracStr ? `.${fracStr}` : ""}`;
}

/** floor(a * b / denominator) without overflow beyond native bigint. */
export function mulDiv(a: bigint, b: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new UnitError("Division by zero");
  return (a * b) / denominator;
}

export type Rounding = "floor" | "ceil";

/**
 * Platform fee for a given notional. Defaults to floor so a user is never
 * charged more than the quoted 0.75%.
 */
export function platformFee(notional: bigint, bps: bigint = CLOUDS_FEE_BPS, rounding: Rounding = "floor"): bigint {
  if (notional < 0n) throw new UnitError("Notional cannot be negative");
  if (bps < 0n || bps > BPS_DENOMINATOR) throw new UnitError("Invalid basis points");
  const numerator = notional * bps;
  if (rounding === "ceil") {
    return (numerator + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
  }
  return numerator / BPS_DENOMINATOR;
}

/** Fee as an exact decimal string in the same unit as notional. */
export function platformFeeFormatted(notional: bigint, decimals: number, bps: bigint = CLOUDS_FEE_BPS): string {
  return formatUnits(platformFee(notional, bps), decimals, decimals);
}

/** Convert a USD string with at most `decimals` places to integer cents. */
export function usdToCents(value: string, decimals = 2): bigint {
  return parseUnits(value, decimals);
}

/** Price impact in bps from input/output USD values; null when either is missing. */
export function priceImpactBps(inputUsd: number | null, outputUsd: number | null): number | null {
  if (inputUsd == null || outputUsd == null || inputUsd <= 0) return null;
  return Math.round(((inputUsd - outputUsd) / inputUsd) * 10_000);
}

/** Basis points to a display percentage, e.g. 75 -> "0.75%". */
export function bpsToPercent(bps: number | bigint, maxFractionDigits = 4): string {
  const b = typeof bps === "bigint" ? Number(bps) : bps;
  if (!Number.isFinite(b)) return "—";
  const pct = b / 100;
  return `${pct.toLocaleString("en-US", { maximumFractionDigits: maxFractionDigits })}%`;
}
