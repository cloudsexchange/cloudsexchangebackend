/**
 * Callout performance is calculated from market prices only. It is theoretical
 * unless a verified on-chain fill exists; it never represents the author's
 * realized profit.
 */

export type CalloutDirection = "bullish" | "bearish" | "informational";

export interface CalloutPerformanceInput {
  direction: CalloutDirection;
  entryPriceUsd: number | null;
  currentPriceUsd: number | null;
  highestPriceUsd: number | null;
  lowestPriceUsd: number | null;
  targetPriceUsd: number | null;
  stopPriceUsd: number | null;
  publishedAt: string;
  closedAt?: string | null;
}

export type CalloutOutcome =
  | "not_applicable"
  | "awaiting_price"
  | "active"
  | "target_reached"
  | "stop_reached"
  | "both_levels_touched"
  | "closed";

export interface CalloutPerformance {
  returnBps: number | null;
  highestReturnBps: number | null;
  lowestReturnBps: number | null;
  outcome: CalloutOutcome;
  ageSeconds: number;
  targetProgress: number | null;
  note: string;
}

function pctBps(value: number): number {
  return Math.round(value * 10_000);
}

export function computeCalloutPerformance(input: CalloutPerformanceInput, now = Date.now()): CalloutPerformance {
  const ageSeconds = Math.max(0, Math.floor((now - new Date(input.publishedAt).getTime()) / 1000));
  const baseNote =
    "Theoretical return based on market prices since publication. It does not prove the author traded or realized this return.";

  if (input.direction === "informational" || input.entryPriceUsd == null || input.entryPriceUsd <= 0) {
    return {
      returnBps: null,
      highestReturnBps: null,
      lowestReturnBps: null,
      outcome: "not_applicable",
      ageSeconds,
      targetProgress: null,
      note: baseNote,
    };
  }

  if (input.currentPriceUsd == null) {
    return {
      returnBps: null,
      highestReturnBps: null,
      lowestReturnBps: null,
      outcome: "awaiting_price",
      ageSeconds,
      targetProgress: null,
      note: baseNote,
    };
  }

  const sign = input.direction === "bearish" ? -1 : 1;
  const entry = input.entryPriceUsd;
  const returnBps = pctBps((sign * (input.currentPriceUsd - entry)) / entry);
  const highestReturnBps =
    input.highestPriceUsd == null ? null : pctBps((sign * (input.highestPriceUsd - entry)) / entry);
  const lowestReturnBps =
    input.lowestPriceUsd == null ? null : pctBps((sign * (input.lowestPriceUsd - entry)) / entry);

  let outcome: CalloutOutcome = "active";
  if (input.closedAt) outcome = "closed";

  const targetHit =
    input.targetPriceUsd != null &&
    input.direction === "bullish" &&
    (input.highestPriceUsd ?? input.currentPriceUsd) >= input.targetPriceUsd;
  const bearishTargetHit =
    input.targetPriceUsd != null &&
    input.direction === "bearish" &&
    (input.lowestPriceUsd ?? input.currentPriceUsd) <= input.targetPriceUsd;
  const stopHit =
    input.stopPriceUsd != null &&
    input.direction === "bullish" &&
    (input.lowestPriceUsd ?? input.currentPriceUsd) <= input.stopPriceUsd;
  const bearishStopHit =
    input.stopPriceUsd != null &&
    input.direction === "bearish" &&
    (input.highestPriceUsd ?? input.currentPriceUsd) >= input.stopPriceUsd;

  const target = targetHit || bearishTargetHit;
  const stop = stopHit || bearishStopHit;
  if (target && stop) outcome = "both_levels_touched";
  else if (target) outcome = "target_reached";
  else if (stop) outcome = "stop_reached";

  let targetProgress: number | null = null;
  if (input.targetPriceUsd != null && input.targetPriceUsd !== entry) {
    targetProgress = Math.max(
      0,
      Math.min(1, (sign * (input.currentPriceUsd - entry)) / (sign * (input.targetPriceUsd - entry))),
    );
  }

  const note =
    outcome === "both_levels_touched"
      ? "Both target and stop levels were touched within the observation window. Without tick-level ordering the callout cannot be scored definitively."
      : baseNote;

  return { returnBps, highestReturnBps, lowestReturnBps, outcome, ageSeconds, targetProgress, note };
}

/** Only closed, unambiguous outcomes count toward a win rate. */
export function isScorableOutcome(outcome: CalloutOutcome): boolean {
  return outcome === "target_reached" || outcome === "stop_reached" || outcome === "closed";
}

export function calloutWinRate(outcomes: CalloutOutcome[]): number | null {
  const scored = outcomes.filter(isScorableOutcome);
  if (scored.length === 0) return null;
  const wins = scored.filter((o) => o === "target_reached").length;
  return wins / scored.length;
}
