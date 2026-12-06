import type { Timeframe } from "./types";

/**
 * Per-timeframe candle availability counters for the admin diagnostics panel.
 * Tracks how often each timeframe returns real candles vs. an honest empty
 * result over the lifetime of the process. In-memory only — resets on deploy.
 */

interface TfStat {
  requests: number;
  empty: number;
  lastCount: number;
  lastAt: string | null;
}

const stats = new Map<Timeframe, TfStat>();

export function noteCandles(timeframe: Timeframe, count: number) {
  const s = stats.get(timeframe) ?? { requests: 0, empty: 0, lastCount: 0, lastAt: null };
  s.requests += 1;
  if (count === 0) s.empty += 1;
  s.lastCount = count;
  s.lastAt = new Date().toISOString();
  stats.set(timeframe, s);
}

export function candleStats() {
  return Object.fromEntries(
    [...stats.entries()].map(([tf, s]) => [
      tf,
      {
        requests: s.requests,
        empty: s.empty,
        availability: s.requests > 0 ? Number(((s.requests - s.empty) / s.requests).toFixed(3)) : null,
        lastCount: s.lastCount,
        lastAt: s.lastAt,
      },
    ]),
  ) as Record<string, { requests: number; empty: number; availability: number | null; lastCount: number; lastAt: string | null }>;
}
