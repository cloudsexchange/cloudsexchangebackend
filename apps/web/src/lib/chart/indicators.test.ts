import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/market/types";
import { computeIndicators, defaultIndicatorConfigs } from "./indicators";

function candle(time: number, close: number, volume = 100): Candle {
  return { time, open: close, high: close, low: close, close, volume };
}

/** Linear uptrend: close = index, so indicators have deterministic values. */
function ramp(n: number): Candle[] {
  return Array.from({ length: n }, (_, i) => candle(1_700_000_000 + i * 60, i + 1, 10 + i));
}

describe("computeIndicators", () => {
  it("returns nothing when all configs are disabled", () => {
    const out = computeIndicators(ramp(50), defaultIndicatorConfigs());
    expect(out.lines).toHaveLength(0);
    expect(out.histograms).toHaveLength(0);
  });

  it("SMA equals the mean of the trailing window", () => {
    const candles = ramp(30);
    const out = computeIndicators(candles, [{ id: "sma", enabled: true, period: 5 }]);
    const sma = out.lines.find((l) => l.key === "sma");
    expect(sma).toBeDefined();
    const last = sma!.points[sma!.points.length - 1];
    // closes 26..30 → mean 28
    expect(last.time).toBe(candles[candles.length - 1].time);
    expect(last.value).toBeCloseTo(28, 5);
    // Warmup: first period-1 points are null.
    expect(sma!.points.slice(0, 4).every((p) => p.value === null)).toBe(true);
  });

  it("EMA converges toward the trend", () => {
    const out = computeIndicators(ramp(60), [{ id: "ema", enabled: true, period: 10 }]);
    const ema = out.lines.find((l) => l.key === "ema");
    const values = ema!.points.map((p) => p.value).filter((v): v is number => v != null);
    expect(values.length).toBeGreaterThan(30);
    // On a linear ramp EMA trails price but stays positive and finite.
    expect(values.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
    expect(values[values.length - 1]).toBeLessThan(60);
  });

  it("VWAP stays within the candle range on a monotonic ramp", () => {
    const out = computeIndicators(ramp(40), [{ id: "vwap", enabled: true }]);
    const vwap = out.lines.find((l) => l.key === "vwap");
    const last = vwap!.points[vwap!.points.length - 1].value!;
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(40);
  });

  it("RSI is bounded 0-100 and reaches 100 on a pure uptrend", () => {
    const out = computeIndicators(ramp(40), [{ id: "rsi", enabled: true, period: 14 }]);
    const rsi = out.lines.find((l) => l.key === "rsi");
    const values = rsi!.points.map((p) => p.value).filter((v): v is number => v != null);
    expect(values.length).toBeGreaterThan(10);
    expect(values.every((v) => v >= 0 && v <= 100)).toBe(true);
    expect(values[values.length - 1]).toBe(100);
  });

  it("MACD produces line, signal and histogram series on the macd pane", () => {
    const out = computeIndicators(ramp(60), [{ id: "macd", enabled: true }]);
    const line = out.lines.find((l) => l.key === "macd-line");
    const signal = out.lines.find((l) => l.key === "macd-signal");
    const hist = out.histograms.find((h) => h.key === "macd-hist");
    expect(line?.pane).toBe("macd");
    expect(signal?.pane).toBe("macd");
    expect(hist?.pane).toBe("macd");
    expect(hist!.points.length).toBe(60);
  });

  it("Bollinger bands order upper > mid > lower once warmed up", () => {
    const out = computeIndicators(ramp(40), [{ id: "bollinger", enabled: true, period: 20 }]);
    const up = out.lines.find((l) => l.key === "bb-up")!;
    const mid = out.lines.find((l) => l.key === "bb-mid")!;
    const low = out.lines.find((l) => l.key === "bb-low")!;
    const i = up.points.length - 1;
    expect(up.points[i].value!).toBeGreaterThan(mid.points[i].value!);
    expect(mid.points[i].value!).toBeGreaterThan(low.points[i].value!);
  });

  it("Volume MA renders on the volume pane as a line", () => {
    const out = computeIndicators(ramp(30), [{ id: "volma", enabled: true, period: 5 }]);
    const volma = out.lines.find((l) => l.key === "volma");
    expect(volma?.pane).toBe("volume");
    const last = volma!.points[volma!.points.length - 1];
    // volumes are 10+i; the last 5-window averages volumes 35..39.
    expect(last.value).toBeCloseTo(37, 5);
  });
});
