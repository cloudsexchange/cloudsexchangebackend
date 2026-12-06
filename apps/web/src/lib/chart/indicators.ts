import type { Candle } from "@/lib/market/types";

/**
 * Technical indicator math for the trading chart. Every function consumes
 * the real OHLCV candle series and returns values aligned to candle times —
 * leading positions are null until the lookback is satisfied. Nothing here
 * fabricates data: indicators are only as real as the candles beneath them.
 */

export interface IndicatorPoint {
  time: number;
  value: number | null;
}

export type IndicatorPane = "right" | "volume" | "rsi" | "macd";

export interface IndicatorLine {
  key: string;
  label: string;
  color: string;
  pane: IndicatorPane;
  points: IndicatorPoint[];
}

export interface IndicatorHistogram {
  key: string;
  label: string;
  pane: IndicatorPane;
  points: { time: number; value: number; color?: string }[];
}

const num = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

function sma(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (num(v)) sum += v;
    if (i >= period) {
      const old = values[i - period];
      if (num(old)) sum -= old;
    }
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function ema(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev: number | null = null;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!num(v)) continue;
    count++;
    if (prev == null) {
      if (count >= period) prev = v;
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Volume-weighted average price anchored to the loaded window. */
function vwap(candles: Candle[]): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  let pv = 0;
  let vv = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(0, c.volume);
    pv += typical * vol;
    vv += vol;
    out[i] = vv > 0 ? pv / vv : typical;
  }
  return out;
}

function bollinger(closes: (number | null)[], period: number, mult: number) {
  const mid = sma(closes, period);
  const upper: (number | null)[] = new Array(closes.length).fill(null);
  const lower: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    if (m == null) continue;
    let sq = 0;
    let n = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const v = closes[j];
      if (num(v)) { sq += (v - m) * (v - m); n++; }
    }
    if (n === 0) continue;
    const sd = Math.sqrt(sq / n);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

function rsi(closes: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  let avgGain = 0;
  let avgLoss = 0;
  let seeded = 0;
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const cur = closes[i];
    if (!num(prev) || !num(cur)) continue;
    const change = cur - prev;
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);
    if (seeded < period) {
      avgGain += gain;
      avgLoss += loss;
      seeded++;
      if (seeded === period) {
        avgGain /= period;
        avgLoss /= period;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
      continue;
    }
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function macd(closes: (number | null)[], fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const macdLine: (number | null)[] = closes.map((_, i) =>
    num(ef[i]) && num(es[i]) ? (ef[i] as number) - (es[i] as number) : null,
  );
  const signalLine = ema(macdLine, signal);
  const histogram: (number | null)[] = macdLine.map((v, i) =>
    num(v) && num(signalLine[i]) ? (v as number) - (signalLine[i] as number) : null,
  );
  return { macdLine, signalLine, histogram };
}

function toPoints(times: number[], values: (number | null)[]): IndicatorPoint[] {
  return times.map((time, i) => ({ time, value: values[i] ?? null }));
}

export type IndicatorId = "sma" | "ema" | "vwap" | "bollinger" | "rsi" | "macd" | "volma";

export interface IndicatorConfig {
  id: IndicatorId;
  enabled: boolean;
  period?: number;
  period2?: number;
}

export const INDICATOR_DEFS: { id: IndicatorId; label: string; pane: IndicatorPane; description: string }[] = [
  { id: "sma", label: "SMA", pane: "right", description: "Simple moving average" },
  { id: "ema", label: "EMA", pane: "right", description: "Exponential moving average" },
  { id: "vwap", label: "VWAP", pane: "right", description: "Volume-weighted average price" },
  { id: "bollinger", label: "Bollinger", pane: "right", description: "Bollinger Bands (20, 2)" },
  { id: "rsi", label: "RSI", pane: "rsi", description: "Relative strength index (14)" },
  { id: "macd", label: "MACD", pane: "macd", description: "MACD (12/26/9)" },
  { id: "volma", label: "Volume MA", pane: "volume", description: "Volume moving average (20)" },
];

const DEFAULT_CONFIGS: IndicatorConfig[] = [
  { id: "sma", enabled: false, period: 20 },
  { id: "ema", enabled: false, period: 20 },
  { id: "vwap", enabled: false },
  { id: "bollinger", enabled: false, period: 20 },
  { id: "rsi", enabled: false, period: 14 },
  { id: "macd", enabled: false },
  { id: "volma", enabled: false, period: 20 },
];

export function defaultIndicatorConfigs(): IndicatorConfig[] {
  return DEFAULT_CONFIGS.map((c) => ({ ...c }));
}

/**
 * Compute every enabled indicator over the candle window. Returns chart-ready
 * lines and histograms already tagged with the price scale (pane) they
 * belong to.
 */
export function computeIndicators(
  candles: Candle[],
  configs: IndicatorConfig[],
): { lines: IndicatorLine[]; histograms: IndicatorHistogram[] } {
  const times = candles.map((c) => c.time);
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const lines: IndicatorLine[] = [];
  const histograms: IndicatorHistogram[] = [];

  for (const cfg of configs) {
    if (!cfg.enabled || candles.length === 0) continue;
    const period = Math.max(2, Math.min(500, cfg.period ?? 20));
    switch (cfg.id) {
      case "sma":
        lines.push({ key: "sma", label: `SMA ${period}`, color: "#f5a524", pane: "right", points: toPoints(times, sma(closes, period)) });
        break;
      case "ema":
        lines.push({ key: "ema", label: `EMA ${period}`, color: "#22d3ee", pane: "right", points: toPoints(times, ema(closes, period)) });
        break;
      case "vwap":
        lines.push({ key: "vwap", label: "VWAP", color: "#c084fc", pane: "right", points: toPoints(times, vwap(candles)) });
        break;
      case "bollinger": {
        const bb = bollinger(closes, period, 2);
        lines.push({ key: "bb-up", label: `BB ${period}`, color: "rgba(148,163,184,0.75)", pane: "right", points: toPoints(times, bb.upper) });
        lines.push({ key: "bb-mid", label: `BB mid ${period}`, color: "rgba(148,163,184,0.4)", pane: "right", points: toPoints(times, bb.mid) });
        lines.push({ key: "bb-low", label: `BB ${period}`, color: "rgba(148,163,184,0.75)", pane: "right", points: toPoints(times, bb.lower) });
        break;
      }
      case "rsi":
        lines.push({ key: "rsi", label: `RSI ${period}`, color: "#f472b6", pane: "rsi", points: toPoints(times, rsi(closes, Math.min(period, 50))) });
        break;
      case "macd": {
        const m = macd(closes);
        lines.push({ key: "macd-line", label: "MACD", color: "#5b8cff", pane: "macd", points: toPoints(times, m.macdLine) });
        lines.push({ key: "macd-signal", label: "Signal", color: "#f5a524", pane: "macd", points: toPoints(times, m.signalLine) });
        histograms.push({
          key: "macd-hist",
          label: "MACD",
          pane: "macd",
          points: times.map((time, i) => {
            const v = m.histogram[i];
            return { time, value: v ?? 0, color: v == null ? undefined : v >= 0 ? "rgba(74,222,128,0.5)" : "rgba(239,68,68,0.5)" };
          }),
        });
        break;
      }
      case "volma": {
        // Rendered as a line overlay on the volume scale.
        const pts: IndicatorPoint[] = times.map((time, i) => {
          const slice = volumes.slice(Math.max(0, i - period + 1), i + 1);
          const avg = slice.length ? slice.reduce((a, b) => a + b, 0) / slice.length : null;
          return { time, value: avg };
        });
        lines.push({ key: "volma", label: `Vol MA ${period}`, color: "#f5a524", pane: "volume", points: pts });
        break;
      }
    }
  }
  return { lines, histograms };
}
