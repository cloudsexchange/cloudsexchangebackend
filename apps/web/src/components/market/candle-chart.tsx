"use client";

import { useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";
import { Maximize2, Minimize2 } from "lucide-react";
import type { Candle, Timeframe } from "@/lib/market/types";
import { TIMEFRAMES } from "@/lib/market/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const UP = "#4ade80";
const DOWN = "#ef4444";

export function CandleChart({
  candles,
  timeframe,
  onTimeframe,
  loading,
  error,
  emptyReason,
}: {
  candles: Candle[];
  timeframe: Timeframe;
  onTimeframe: (timeframe: Timeframe) => void;
  loading?: boolean;
  error?: string | null;
  emptyReason?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [fullscreen, setFullscreen] = useState(false);
  const [legend, setLegend] = useState<Candle | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const chart = createChart(element, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#717884",
        fontFamily: "var(--font-geist-sans), ui-sans-serif, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(29, 33, 41, 0.55)" },
        horzLines: { color: "rgba(29, 33, 41, 0.55)" },
      },
      rightPriceScale: { borderColor: "#1d2129", scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor: "#1d2129", timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#3a4150", width: 1, style: 2, labelBackgroundColor: "#1b1f26" },
        horzLine: { color: "#3a4150", width: 1, style: 2, labelBackgroundColor: "#1b1f26" },
      },
      handleScale: { axisPressedMouseMove: true },
      autoSize: true,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: UP,
      downColor: DOWN,
      borderUpColor: UP,
      borderDownColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceLineColor: "#3b82f6",
    });
    const lineSeries = chart.addLineSeries({
      color: "#3b82f6",
      lineWidth: 2,
      priceLineColor: "#3b82f6",
      visible: false,
    });
    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setLegend(null);
        return;
      }
      const data = param.seriesData.get(candleSeries) as CandlestickData | undefined;
      const lineData = param.seriesData.get(lineSeries) as LineData | undefined;
      const volume = param.seriesData.get(volumeSeries) as HistogramData | undefined;
      if (data) {
        setLegend({
          time: Number(param.time),
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          volume: volume?.value ?? 0,
        });
      } else if (lineData) {
        setLegend({
          time: Number(param.time),
          open: lineData.value,
          high: lineData.value,
          low: lineData.value,
          close: lineData.value,
          volume: volume?.value ?? 0,
        });
      }
    });

    chartRef.current = chart;
    candleRef.current = candleSeries;
    lineRef.current = lineSeries;
    volumeRef.current = volumeSeries;

    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      lineRef.current = null;
      volumeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const candleSeries = candleRef.current;
    const lineSeries = lineRef.current;
    const volumeSeries = volumeRef.current;
    if (!candleSeries || !lineSeries || !volumeSeries) return;
    const sorted = [...candles]
      .filter((candle) => Number.isFinite(candle.time) && Number.isFinite(candle.close))
      .sort((a, b) => a.time - b.time);
    const deduped: Candle[] = [];
    for (const candle of sorted) {
      if (deduped.length > 0 && deduped[deduped.length - 1].time === candle.time) {
        deduped[deduped.length - 1] = candle;
      } else {
        deduped.push(candle);
      }
    }
    candleSeries.setData(
      deduped.map((candle) => ({
        time: candle.time as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      })),
    );
    lineSeries.setData(
      deduped.map((candle) => ({ time: candle.time as UTCTimestamp, value: candle.close })),
    );
    volumeSeries.setData(
      deduped.map((candle) => ({
        time: candle.time as UTCTimestamp,
        value: candle.volume,
        color: candle.close >= candle.open ? "rgba(65, 211, 154, 0.28)" : "rgba(255, 95, 115, 0.28)",
      })),
    );
    if (deduped.length > 0) chartRef.current?.timeScale().fitContent();
  }, [candles]);

  useEffect(() => {
    candleRef.current?.applyOptions({ visible: mode === "candles" });
    lineRef.current?.applyOptions({ visible: mode === "line" });
  }, [mode]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await wrapperRef.current?.requestFullscreen();
      }
    } catch {
      // browsers may reject fullscreen without a user gesture
    }
  };

  const timeLabel = legend ? new Date(legend.time * 1000).toLocaleString("en-US", { hour12: false }) : null;

  return (
    <div
      ref={wrapperRef}
      className={cn("panel flex flex-col overflow-hidden", fullscreen && "h-dvh rounded-none border-0 bg-bg")}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        <div className="flex items-center gap-px" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((item) => (
            <button
              key={item.id}
              onClick={() => onTimeframe(item.id)}
              className={cn(
                "focus-ring h-6 rounded px-2 text-[11px] transition-colors",
                timeframe === item.id ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
              )}
              aria-pressed={timeframe === item.id}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="ml-2 flex items-center gap-px border-l border-line pl-2">
          <button
            onClick={() => setMode("candles")}
            className={cn("focus-ring h-6 rounded px-2 text-[11px]", mode === "candles" ? "bg-hover text-ink" : "text-ink-3 hover:text-ink-2")}
            aria-pressed={mode === "candles"}
          >
            Candles
          </button>
          <button
            onClick={() => setMode("line")}
            className={cn("focus-ring h-6 rounded px-2 text-[11px]", mode === "line" ? "bg-hover text-ink" : "text-ink-3 hover:text-ink-2")}
            aria-pressed={mode === "line"}
          >
            Line
          </button>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {legend ? (
            <div className="num hidden items-center gap-2 text-[10px] text-ink-3 md:flex">
              <span>O <span className="text-ink-2">{legend.open.toPrecision(5)}</span></span>
              <span>H <span className="text-up">{legend.high.toPrecision(5)}</span></span>
              <span>L <span className="text-down">{legend.low.toPrecision(5)}</span></span>
              <span>C <span className="text-ink-2">{legend.close.toPrecision(5)}</span></span>
              <span className="hidden lg:inline">{timeLabel}</span>
            </div>
          ) : (
            <span className="text-[10px] text-ink-3">Volume · GeckoTerminal OHLCV</span>
          )}
          <Button variant="ghost" size="icon-sm" onClick={() => void toggleFullscreen()} aria-label="Toggle fullscreen chart">
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      <div className="relative min-h-[320px] flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        {candles.length === 0 && !loading ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-panel/70 p-6 text-center">
            <div>
              <p className="text-[13px] font-medium text-ink">{error ? "Chart unavailable" : "No candles for this timeframe"}</p>
              <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-ink-3">
                {error ?? emptyReason ?? "The provider returned no OHLCV history for this pool. Try another timeframe."}
              </p>
            </div>
          </div>
        ) : null}
        {loading ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-panel/50">
            <span className="text-[11px] text-ink-3">Loading candles…</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
