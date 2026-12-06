"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  ArrowDownRight,
  ArrowUpRight,
  BetweenVerticalStart,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Maximize2 as Maximize2Icon,
  Minimize2 as Minimize2Icon,
  Minus,
  MousePointer2,
  Infinity as InfiniteIcon,
  MoveUpRight,
  PenLine,
  Redo2,
  Ruler,
  Settings2,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import type { Candle, Timeframe } from "@/lib/market/types";
import { TIMEFRAMES, timeframeSeconds } from "@/lib/market/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const UP = "#4ade80";
const DOWN = "#ef4444";
const ACCENT = "#5b8cff";
const FIB_COLOR = "#f5a524";

/* ------------------------------------------------------------------ */
/* Drawing model                                                       */
/* ------------------------------------------------------------------ */

type ChartPoint = { time: number; price: number };
type DrawingTool =
  | "cursor" | "move" | "trend" | "ray" | "xline" | "hline" | "vline"
  | "rect" | "fib" | "text" | "measure" | "long" | "short" | "eraser";

interface Drawing {
  id: string;
  tool: Exclude<DrawingTool, "cursor" | "move" | "eraser">;
  p1: ChartPoint;
  p2?: ChartPoint;
  text?: string;
}

interface DrawingState {
  drawings: Drawing[];
  hidden: boolean;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_EXTENSIONS = [1.272, 1.618, 2.618];

const SECOND_POINT_TOOLS = new Set<DrawingTool>([
  "trend", "ray", "xline", "rect", "fib", "measure", "long", "short",
]);
const needsSecondPointTool = (t: DrawingTool | null | undefined) =>
  t != null && SECOND_POINT_TOOLS.has(t);

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Fill missing buckets between the first and last candle so the series renders
 * as one continuous line. Placeholders carry the previous close with zero
 * volume — they mark intervals where no trades executed, they are not fake
 * price action. Gaps larger than MAX_GAP_FILL are left untouched.
 */
const MAX_GAP_FILL = 4000;

function connectCandles(candles: Candle[], intervalSeconds: number | null): Candle[] {
  if (!intervalSeconds || intervalSeconds <= 0 || candles.length < 2) return candles;
  const intervalMs = intervalSeconds * 1000;
  const out: Candle[] = [];
  let prevClose: number | null = null;
  let expectedMs = candles[0].time * 1000;
  let filled = 0;
  for (const candle of candles) {
    const tMs = candle.time * 1000;
    if (prevClose != null && tMs > expectedMs) {
      const missing = Math.round((tMs - expectedMs) / intervalMs);
      if (missing > 0 && missing <= MAX_GAP_FILL && filled + missing <= MAX_GAP_FILL * 4) {
        for (let i = 0; i < missing; i++) {
          const time = (expectedMs + i * intervalMs) / 1000;
          out.push({ time, open: prevClose, high: prevClose, low: prevClose, close: prevClose, volume: 0 });
        }
        filled += missing;
      }
    }
    out.push(candle);
    prevClose = candle.close;
    expectedMs = tMs + intervalMs;
  }
  return out;
}

function loadDrawings(key: string | null): DrawingState {
  if (!key || typeof window === "undefined") return { drawings: [], hidden: false };
  try {
    const raw = window.localStorage.getItem(`clouds.drawings.${key}`);
    if (!raw) return { drawings: [], hidden: false };
    const parsed = JSON.parse(raw) as DrawingState;
    if (!Array.isArray(parsed.drawings)) return { drawings: [], hidden: false };
    return { drawings: parsed.drawings, hidden: parsed.hidden === true };
  } catch {
    return { drawings: [], hidden: false };
  }
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

interface ToolDef {
  id: DrawingTool;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TOOL_GROUPS: { label: string; tools: ToolDef[] }[] = [
  {
    label: "Navigate",
    tools: [
      { id: "cursor", label: "Cursor — pan & zoom chart", icon: MousePointer2 },
      { id: "move", label: "Select / move drawings", icon: Hand },
      { id: "eraser", label: "Eraser — click a drawing to delete", icon: Eraser },
    ],
  },
  {
    label: "Lines",
    tools: [
      { id: "trend", label: "Trend line", icon: PenLine },
      { id: "ray", label: "Ray", icon: MoveUpRight },
      { id: "xline", label: "Extended line", icon: InfiniteIcon },
      { id: "hline", label: "Horizontal line", icon: Minus },
      { id: "vline", label: "Vertical line", icon: BetweenVerticalStart },
    ],
  },
  {
    label: "Fibonacci",
    tools: [{ id: "fib", label: "Fibonacci retracement", icon: TrendingFibIcon }],
  },
  {
    label: "Shapes & measure",
    tools: [
      { id: "rect", label: "Rectangle / zone", icon: Square },
      { id: "measure", label: "Measure — price & time distance", icon: Ruler },
      { id: "text", label: "Text annotation", icon: Type },
    ],
  },
  {
    label: "Positions",
    tools: [
      { id: "long", label: "Long position (risk / reward)", icon: ArrowUpRight },
      { id: "short", label: "Short position (risk / reward)", icon: ArrowDownRight },
    ],
  },
];

function TrendingFibIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden>
      <path d="M3 20c4-1 5-8 8-8s3 5 6 5 3-3 4-6" />
      <path d="M3 16h18M3 12h18M3 8h18" strokeDasharray="2 3" opacity="0.6" />
    </svg>
  );
}

function ToolButton({
  tool,
  active,
  onSelect,
}: {
  tool: ToolDef;
  active: boolean;
  onSelect: (id: DrawingTool) => void;
}) {
  const Icon = tool.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(tool.id)}
      title={tool.label}
      aria-label={tool.label}
      aria-pressed={active}
      className={cn(
        "focus-ring grid h-8 w-8 place-items-center rounded-md transition-colors",
        active ? "bg-brand text-white" : "text-ink-2 hover:bg-hover hover:text-ink",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Chart                                                               */
/* ------------------------------------------------------------------ */

export function CandleChart({
  candles,
  timeframe,
  onTimeframe,
  loading,
  error,
  emptyReason,
  storageKey,
}: {
  candles: Candle[];
  timeframe: Timeframe;
  onTimeframe: (timeframe: Timeframe) => void;
  loading?: boolean;
  error?: string | null;
  emptyReason?: string | null;
  storageKey?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const modeRef = useRef<"candles" | "line">("candles");

  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [fullscreen, setFullscreen] = useState(false);
  const [legend, setLegend] = useState<Candle | null>(null);

  const [tool, setTool] = useState<DrawingTool>("cursor");
  const [state, setState] = useState<DrawingState>(() => loadDrawings(storageKey ?? null));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [drawingsReady, setDrawingsReady] = useState(false);

  const historyRef = useRef<{ past: Drawing[][]; future: Drawing[][] }>({ past: [], future: [] });
  const draftRef = useRef<{ drawing: Drawing; point: ChartPoint; startX: number; startY: number } | null>(null);
  const hoverRef = useRef<ChartPoint | null>(null);
  const dragRef = useRef<{
    id: string;
    snapshot: Drawing[];
    orig: Drawing;
    startClient: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const drawingsRef = useRef<Drawing[]>([]);
  drawingsRef.current = state.drawings;
  const lastEventPointErrorLog = useRef(0);
  const lastPointerLog = useRef(0);
  // Latest-value refs so chart subscriptions (registered once) always see
  // current tool/draft/callback state.
  const toolRef = useRef<DrawingTool>("cursor");
  toolRef.current = tool;
  const textDraftRef = useRef("");
  textDraftRef.current = textDraft;
  const paramPointRef = useRef<((param: MouseEventParams) => { point: ChartPoint; px: number; py: number } | null) | null>(null);
  const redrawRef = useRef<() => void>(() => undefined);
  const chartClickRef = useRef<((param: MouseEventParams) => void) | null>(null);

  /* ---------------- chart lifecycle ---------------- */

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
      timeScale: { borderColor: "#1d2129", timeVisible: true, secondsVisible: timeframe !== "1m" && !["5m","15m","1h","4h","1d","1w"].includes(timeframe), rightOffset: 4 },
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
      // Live preview for the second anchor of two-point drawing tools.
      const draft = draftRef.current;
      if (draft && needsSecondPointTool(toolRef.current) && param.point) {
        const resolved = paramPointRef.current?.(param);
        if (resolved) {
          draft.point = resolved.point;
          redrawRef.current();
        }
      }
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

    // Click-to-draw goes through the chart's own event pipeline: it resolves
    // time/logical/point natively, so drawing works even where raw DOM
    // pointer hit-testing on the overlay canvas fails.
    chart.subscribeClick((param) => {
      chartClickRef.current?.(param);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- candle data ---------------- */

  const lastSignature = useRef<string>("");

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
    const connected = connectCandles(deduped, timeframeSeconds(timeframe));
    candlesRef.current = connected;

    // Fast path: only the final candle changed (live tick) — update in place
    // instead of rebuilding the whole series.
    const signature = deduped.length > 0 ? `${deduped.length}:${deduped[deduped.length - 1].time}` : "empty";
    const prev = lastSignature.current;
    lastSignature.current = signature;

    const toCandle = (c: Candle): CandlestickData<UTCTimestamp> => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    });
    const toLine = (c: Candle): LineData<UTCTimestamp> => ({ time: c.time as UTCTimestamp, value: c.close });
    const toVolume = (c: Candle): HistogramData<UTCTimestamp> => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? "rgba(65, 211, 154, 0.28)" : "rgba(255, 95, 115, 0.28)",
    });

    if (prev && prev !== "empty" && signature !== "empty" && deduped.length >= Number(prev.split(":")[0])) {
      const last = deduped[deduped.length - 1];
      const prevCount = Number(prev.split(":")[0]);
      const prevLastTime = Number(prev.split(":")[1]);
      if (deduped.length === prevCount && last.time === prevLastTime) {
        // Same candle count and same last timestamp: incremental update only.
        candleSeries.update(toCandle(last));
        lineSeries.update(toLine(last));
        volumeSeries.update(toVolume(last));
        return;
      }
    }

    candleSeries.setData(connected.map(toCandle));
    lineSeries.setData(connected.map(toLine));
    volumeSeries.setData(connected.map(toVolume));
    if (connected.length > 0) chartRef.current?.timeScale().fitContent();
  }, [candles, timeframe]);

  useEffect(() => {
    modeRef.current = mode;
    candleRef.current?.applyOptions({ visible: mode === "candles" });
    lineRef.current?.applyOptions({ visible: mode === "line" });
  }, [mode]);

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({
      secondsVisible: ["1s", "5s", "15s", "30s", "3m", "30m"].includes(timeframe),
    });
  }, [timeframe]);

  // While a drawing tool is armed the overlay canvas owns pointer input, so
  // chart pan/zoom gestures are suspended. Cursor mode restores them fully.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const interactive = tool === "cursor";
    chart.applyOptions({
      handleScroll: {
        mouseWheel: interactive,
        pressedMouseMove: interactive,
        horzTouchDrag: interactive,
        vertTouchDrag: interactive,
      },
      handleScale: {
        axisPressedMouseMove: interactive,
        mouseWheel: interactive,
        pinch: interactive,
      },
    });
  }, [tool]);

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

  /* ---------------- drawing state ---------------- */

  // Reload drawings when the storage key (token) changes.
  useEffect(() => {
    setState(loadDrawings(storageKey ?? null));
    historyRef.current = { past: [], future: [] };
    setSelectedId(null);
    setDrawingsReady(true);
  }, [storageKey]);

  // Persist (debounced) whenever drawings change.
  useEffect(() => {
    if (!drawingsReady || !storageKey || typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          `clouds.drawings.${storageKey}`,
          JSON.stringify({ drawings: state.drawings, hidden: state.hidden }),
        );
      } catch {
        // storage full / unavailable — drawings remain in memory
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [state, storageKey, drawingsReady]);

  const commit = useCallback((next: Drawing[]) => {
    if (process.env.NODE_ENV !== "production") {
      console.debug("[candle-chart] commit", { count: next.length, last: next[next.length - 1] ?? null });
    }
    historyRef.current.past.push(drawingsRef.current);
    if (historyRef.current.past.length > 100) historyRef.current.past.shift();
    historyRef.current.future = [];
    setState((s) => ({ ...s, drawings: next }));
  }, []);

  const undo = useCallback(() => {
    const past = historyRef.current.past;
    if (past.length === 0) return;
    const prev = past.pop()!;
    historyRef.current.future.push(drawingsRef.current);
    setSelectedId(null);
    setState((s) => ({ ...s, drawings: prev }));
  }, []);

  const redo = useCallback(() => {
    const future = historyRef.current.future;
    if (future.length === 0) return;
    const next = future.pop()!;
    historyRef.current.past.push(drawingsRef.current);
    setSelectedId(null);
    setState((s) => ({ ...s, drawings: next }));
  }, []);

  /* ---------------- overlay rendering ---------------- */

  const series = () => modeRef.current === "line" ? lineRef.current : candleRef.current;

  const toX = useCallback((time: number): number | null => {
    const ts = chartRef.current?.timeScale();
    if (!ts) return null;
    return ts.timeToCoordinate(time as UTCTimestamp);
  }, []);

  const toY = useCallback((price: number): number | null => {
    const s = series();
    if (!s) return null;
    return s.priceToCoordinate(price);
  }, []);

  const redraw = useCallback(() => {
    const canvas = overlayRef.current;
    const chart = chartRef.current;
    if (!canvas || !chart) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (state.hidden) return;

    const drawings = drawingsRef.current;
    const draft = draftRef.current;
    const hover = hoverRef.current;

    const drawOne = (d: Drawing, isDraft = false, isSelected = false) => {
      const p1x = toX(d.p1.time);
      const p1y = toY(d.p1.price);
      if (p1x == null || p1y == null) return;
      const alpha = isDraft ? 0.75 : 1;
      const width = isSelected ? 2 : 1.25;

      const p2 = d.p2 ?? (draft && d.id === draft.drawing.id ? draft.point : undefined);
      const p2x = p2 ? toX(p2.time) : null;
      const p2y = p2 ? toY(p2.price) : null;

      ctx.save();
      ctx.globalAlpha = alpha;

      const stroke = (color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
      };

      switch (d.tool) {
        case "hline": {
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(0, p1y);
          ctx.lineTo(rect.width, p1y);
          ctx.stroke();
          break;
        }
        case "vline": {
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(p1x, 0);
          ctx.lineTo(p1x, rect.height);
          ctx.stroke();
          break;
        }
        case "trend":
        case "ray": {
          if (p2x == null || p2y == null) break;
          let x2 = p2x, y2 = p2y;
          if (d.tool === "ray") {
            // Extend the ray from p1 through p2 to the canvas edge.
            const dx = p2x - p1x, dy = p2y - p1y;
            const scale = Math.max(
              Math.abs(dx) > 0.001 ? (rect.width - p1x) / dx : Infinity,
              Math.abs(dy) > 0.001 ? (rect.height - p1y) / dy : Infinity,
            );
            if (Number.isFinite(scale) && scale > 0) {
              x2 = p1x + dx * scale;
              y2 = p1y + dy * scale;
            }
          }
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(p1x, p1y);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          break;
        }
        case "xline": {
          if (p2x == null || p2y == null) break;
          const dx = p2x - p1x;
          const dy = p2y - p1y;
          if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) break;
          // Extend the line through both anchors to the canvas edges.
          const ts: number[] = [];
          if (Math.abs(dx) > 0.001) ts.push((0 - p1x) / dx, (rect.width - p1x) / dx);
          if (Math.abs(dy) > 0.001) ts.push((0 - p1y) / dy, (rect.height - p1y) / dy);
          const tMin = Math.min(...ts);
          const tMax = Math.max(...ts);
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(p1x + dx * tMin, p1y + dy * tMin);
          ctx.lineTo(p1x + dx * tMax, p1y + dy * tMax);
          ctx.stroke();
          break;
        }
        case "rect": {
          if (p2x == null || p2y == null) break;
          stroke(ACCENT);
          ctx.strokeRect(Math.min(p1x, p2x), Math.min(p1y, p2y), Math.abs(p2x - p1x), Math.abs(p2y - p1y));
          break;
        }
        case "fib": {
          if (p2x == null || p2y == null || !p2) break;
          const lo = Math.min(d.p1.price, p2.price);
          const hi = Math.max(d.p1.price, p2.price);
          const span = hi - lo || 1;
          const base = Math.min(d.p1.price, p2.price);
          const levels = [...FIB_LEVELS.map((l) => ({ l, ext: false })), ...FIB_EXTENSIONS.map((l) => ({ l, ext: true }))];
          for (const { l, ext } of levels) {
            // Retracement levels sit between the anchors; extensions project
            // beyond the second anchor in the direction of the move.
            const price = ext
              ? (d.p1.price <= p2.price ? p2.price + (p2.price - d.p1.price) * (l - 1) : p2.price - (d.p1.price - p2.price) * (l - 1))
              : base + span * l;
            const y = toY(price);
            if (y == null) continue;
            ctx.strokeStyle = FIB_COLOR;
            ctx.lineWidth = 1;
            ctx.setLineDash(ext ? [4, 4] : [2, 3]);
            ctx.beginPath();
            ctx.moveTo(Math.min(p1x, p2x), y);
            ctx.lineTo(rect.width, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = FIB_COLOR;
            ctx.font = "10px ui-monospace, monospace";
            ctx.fillText(`${(l * 100).toFixed(l === Math.floor(l) ? 0 : 1)}%`, Math.min(p1x, p2x) + 4, y - 3);
          }
          stroke(ACCENT);
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(p1x, p1y);
          ctx.lineTo(p2x, p2y);
          ctx.stroke();
          ctx.setLineDash([]);
          break;
        }
        case "text": {
          stroke(ACCENT);
          ctx.fillStyle = "#dfe4ec";
          ctx.font = "12px var(--font-geist-sans), sans-serif";
          const label = d.text?.trim() || "Note";
          const lines = label.split("\n").slice(0, 6);
          lines.forEach((line, i) => ctx.fillText(line, p1x + 6, p1y + 12 + i * 14));
          break;
        }
        case "measure": {
          if (p2x == null || p2y == null || !p2) break;
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(p1x, p1y);
          ctx.lineTo(p2x, p2y);
          ctx.stroke();
          const diff = p2.price - d.p1.price;
          const pct = d.p1.price !== 0 ? (diff / d.p1.price) * 100 : 0;
          const candlesBetween = candlesRef.current.filter(
            (c) => c.time >= Math.min(d.p1.time, p2.time) && c.time <= Math.max(d.p1.time, p2.time),
          ).length;
          const seconds = Math.abs(p2.time - d.p1.time);
          const timeLabel = seconds >= 3600 ? `${(seconds / 3600).toFixed(1)}h` : seconds >= 60 ? `${Math.round(seconds / 60)}m` : `${seconds}s`;
          const label = [
            `${diff >= 0 ? "+" : ""}${diff.toPrecision(4)}`,
            `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`,
            `${candlesBetween} candles`,
            timeLabel,
          ].join("  ·  ");
          ctx.font = "10px ui-monospace, monospace";
          const w = ctx.measureText(label).width + 12;
          const bx = Math.min(p1x, p2x);
          const by = Math.min(p1y, p2y) - 22;
          ctx.fillStyle = "rgba(20, 24, 32, 0.92)";
          ctx.fillRect(bx, by, w, 18);
          ctx.strokeStyle = ACCENT;
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, w, 18);
          ctx.fillStyle = diff >= 0 ? UP : DOWN;
          ctx.fillText(label, bx + 6, by + 13);
          break;
        }
        case "long":
        case "short": {
          if (p2x == null || p2y == null || !p2) break;
          const entry = d.p1.price;
          const stop = p2.price;
          const risk = Math.abs(entry - stop);
          if (risk === 0) break;
          const isLong = d.tool === "long";
          const tp = isLong ? entry + risk * 2 : entry - risk * 2;
          const yEntry = toY(entry);
          const yStop = toY(stop);
          const yTp = toY(tp);
          const x0 = Math.min(p1x, p2x);
          const x1 = rect.width;
          if (yEntry == null || yStop == null || yTp == null) break;
          const riskTop = Math.min(yEntry, yStop);
          const riskBottom = Math.max(yEntry, yStop);
          const rewardTop = Math.min(yEntry, yTp);
          const rewardBottom = Math.max(yEntry, yTp);
          // Risk zone (red) and reward zone (green).
          ctx.fillStyle = "rgba(239, 68, 68, 0.10)";
          ctx.fillRect(x0, riskTop, x1 - x0, riskBottom - riskTop);
          ctx.fillStyle = "rgba(74, 222, 128, 0.10)";
          ctx.fillRect(x0, rewardTop, x1 - x0, rewardBottom - rewardTop);
          // Entry line.
          ctx.strokeStyle = "#e8ecf4";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath(); ctx.moveTo(x0, yEntry); ctx.lineTo(x1, yEntry); ctx.stroke();
          // TP dashed.
          ctx.strokeStyle = UP;
          ctx.beginPath(); ctx.moveTo(x0, yTp); ctx.lineTo(x1, yTp); ctx.stroke();
          ctx.setLineDash([]);
          // SL solid red.
          ctx.strokeStyle = DOWN;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x0, yStop); ctx.lineTo(x1, yStop); ctx.stroke();
          // Labels.
          ctx.font = "10px ui-monospace, monospace";
          const riskPct = (risk / entry) * 100;
          const tags: [number, string, string][] = [
            [yEntry, isLong ? "ENTRY" : "ENTRY", "#e8ecf4"],
            [yStop, `SL ${stop.toPrecision(4)}`, DOWN],
            [yTp, `TP ${tp.toPrecision(4)}`, UP],
          ];
          for (const [y, text, color] of tags) {
            ctx.fillStyle = "rgba(20, 24, 32, 0.9)";
            const tw = ctx.measureText(text).width + 10;
            ctx.fillRect(x1 - tw - 4, y - 9, tw, 16);
            ctx.fillStyle = color;
            ctx.fillText(text, x1 - tw + 1, y + 3);
          }
          ctx.fillStyle = "#dfe4ec";
          ctx.font = "11px var(--font-geist-sans), sans-serif";
          ctx.fillText(
            `${isLong ? "Long" : "Short"} · R:R 1:2 · Risk ${riskPct.toFixed(2)}% · Rev ${((tp - entry) / entry * 100 * (isLong ? 1 : -1)).toFixed(2)}%`,
            x0 + 6,
            rewardTop - 6 > 12 ? rewardTop - 6 : rewardBottom + 14,
          );
          break;
        }
      }

      // Anchor handles for two-point drawings.
      if (p2x != null && p2y != null && (d.tool === "trend" || d.tool === "ray" || d.tool === "xline" || d.tool === "rect" || d.tool === "fib" || d.tool === "measure" || d.tool === "long" || d.tool === "short")) {
        ctx.fillStyle = ACCENT;
        ctx.beginPath(); ctx.arc(p1x, p1y, 3, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(p2x, p2y, 3, 0, Math.PI * 2); ctx.fill();
      }
      if (d.tool === "hline" || d.tool === "vline" || d.tool === "text") {
        ctx.fillStyle = ACCENT;
        ctx.beginPath(); ctx.arc(p1x, p1y, 3, 0, Math.PI * 2); ctx.fill();
      }

      ctx.restore();
    };

    for (const d of drawings) drawOne(d, false, d.id === selectedId);
    if (draftRef.current) drawOne(draftRef.current.drawing, true, false);
    void hover;
  }, [state.hidden, state.drawings, selectedId, toX, toY]);

  // Redraw on pan/zoom and after each render pass.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const rerender = () => redraw();
    chart.timeScale().subscribeVisibleTimeRangeChange(rerender);
    const ro = new ResizeObserver(rerender);
    if (containerRef.current) ro.observe(containerRef.current);
    redraw();
    return () => {
      chart.timeScale().unsubscribeVisibleTimeRangeChange(rerender);
      ro.disconnect();
    };
  }, [redraw]);

  useEffect(() => {
    redraw();
  }, [state.drawings, state.hidden, selectedId, redraw]);

  /* ---------------- pointer interaction ---------------- */

  const resolveEventPoint = useCallback((event: React.PointerEvent): { point: ChartPoint; px: number; py: number } | null => {
    const chart = chartRef.current;
    const s = series();
    if (!chart || !s) return null;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;

    // The chart widget includes the right price scale and the bottom time
    // axis, but series coordinates only exist inside the pane. Clamp the
    // pointer into the pane so clicks on gutters still resolve instead of
    // silently returning null.
    const tsApi = chart.timeScale();
    const paneH = Math.max(1, rect.height - (tsApi.height?.() ?? 0));
    let scaleW = 0;
    try {
      scaleW = s.priceScale()?.width?.() ?? 0;
    } catch {
      scaleW = 0;
    }
    const paneW = Math.max(1, rect.width - scaleW);
    const px = Math.min(Math.max(event.clientX - rect.left, 0), paneW);
    const py = Math.min(Math.max(event.clientY - rect.top, 0), paneH - 1);

    // coordinateToTime returns a UTCTimestamp number intraday but a
    // BusinessDay object on daily+ timeframes — both must become epoch
    // seconds or the drawing anchors at NaN and renders nothing.
    let time: number | null = null;
    const rawTime = tsApi.coordinateToTime(px);
    if (typeof rawTime === "number") {
      time = rawTime;
    } else if (rawTime && typeof rawTime === "object") {
      const day = rawTime as { year?: number; month?: number; day?: number };
      if (day.year && day.month && day.day) {
        time = Math.floor(Date.UTC(day.year, day.month - 1, day.day) / 1000);
      }
    }
    if (time == null || !Number.isFinite(time)) {
      // Whitespace right of the last bar (rightOffset) or off-range x:
      // snap to the nearest candle so the anchor still lands on data.
      const logical = tsApi.coordinateToLogical(px);
      const candles = candlesRef.current;
      if (logical != null && candles.length > 0) {
        const idx = Math.round(logical);
        time = candles[Math.min(Math.max(idx, 0), candles.length - 1)]?.time ?? null;
      }
    }
    if (time == null || !Number.isFinite(time)) {
      // Last resort: interpolate across the visible range. Covers clicks in
      // empty regions (sparse data, far right offset) where both coordinate
      // lookups return null — without this the tool silently does nothing.
      const range = tsApi.getVisibleRange();
      if (range?.from != null && range?.to != null) {
        const from = typeof range.from === "number" ? range.from : Number.NaN;
        const to = typeof range.to === "number" ? range.to : Number.NaN;
        if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
          const interpolated = Math.round(from + ((to - from) * px) / Math.max(1, paneW));
          // Snap to the nearest real candle — an interpolated timestamp with
          // no bar behind it cannot be drawn back through timeToCoordinate.
          const candles = candlesRef.current;
          if (candles.length > 0) {
            let best = candles[0].time;
            let bestDiff = Infinity;
            for (const c of candles) {
              const diff = Math.abs(c.time - interpolated);
              if (diff < bestDiff) { bestDiff = diff; best = c.time; }
            }
            time = best;
          } else {
            time = interpolated;
          }
        }
      }
    }
    if (time == null) return null;

    // coordinateToPrice returns null for y outside the price-scale band
    // (volume strip, top/bottom margins). Retry clamped into the band so a
    // click low on the chart anchors at the nearest in-range price.
    let price = s.coordinateToPrice(py);
    if (price == null || !Number.isFinite(price)) {
      const clampedY = Math.min(Math.max(py, paneH * 0.08), paneH * 0.78);
      const retry = s.coordinateToPrice(clampedY);
      if (retry != null && Number.isFinite(retry)) price = retry;
    }
    if (price == null || !Number.isFinite(price)) return null;

    return { point: { time, price }, px, py };
  }, []);

  const eventPoint = useCallback((event: React.PointerEvent): { point: ChartPoint; px: number; py: number } | null => {
    try {
      return resolveEventPoint(event);
    } catch (error) {
      // A throw here used to kill the click silently — surface it once per
      // minute so broken coordinate math is diagnosable from the console.
      const now = Date.now();
      if (now - lastEventPointErrorLog.current > 60_000) {
        lastEventPointErrorLog.current = now;
        console.warn("[candle-chart] eventPoint failed", error);
      }
      return null;
    }
  }, [resolveEventPoint]);

  /**
   * Resolve a lightweight-charts mouse param into a ChartPoint. The library
   * hands us widget coordinates plus its own time/logical resolution, which
   * is more reliable than re-deriving them from DOM events.
   */
  const paramPoint = useCallback((param: MouseEventParams): { point: ChartPoint; px: number; py: number } | null => {
    const chart = chartRef.current;
    const s = series();
    if (!chart || !s) return null;
    const x = param.point?.x;
    const y = param.point?.y;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;

    // param.time is UTCTimestamp seconds for our data; BusinessDay objects
    // appear on daily+ scales — normalize both to epoch seconds.
    let time: number | null = null;
    const rawTime = param.time as number | { year?: number; month?: number; day?: number } | string | undefined;
    if (typeof rawTime === "number" && Number.isFinite(rawTime)) {
      time = rawTime;
    } else if (rawTime && typeof rawTime === "object") {
      const day = rawTime as { year?: number; month?: number; day?: number };
      if (day.year && day.month && day.day) {
        time = Math.floor(Date.UTC(day.year, day.month - 1, day.day) / 1000);
      }
    } else if (typeof rawTime === "string") {
      const parsed = Date.parse(rawTime);
      if (Number.isFinite(parsed)) time = Math.floor(parsed / 1000);
    }
    if (time == null && typeof param.logical === "number" && Number.isFinite(param.logical)) {
      const candles = candlesRef.current;
      if (candles.length > 0) {
        const idx = Math.min(Math.max(Math.round(param.logical), 0), candles.length - 1);
        time = candles[idx]?.time ?? null;
      }
    }
    if (time == null || !Number.isFinite(time)) return null;

    let price = s.coordinateToPrice(y);
    if (price == null || !Number.isFinite(price)) {
      // Click landed in the volume strip or scale margins — clamp into the
      // price band and retry, same as the DOM path.
      const rect = containerRef.current?.getBoundingClientRect();
      const paneH = rect ? Math.max(1, rect.height - (chart.timeScale().height?.() ?? 0)) : 0;
      if (paneH > 0) {
        const clampedY = Math.min(Math.max(y, paneH * 0.08), paneH * 0.78);
        const retry = s.coordinateToPrice(clampedY);
        if (retry != null && Number.isFinite(retry)) price = retry;
      }
    }
    if (price == null || !Number.isFinite(price)) return null;

    return { point: { time, price }, px: x, py: y };
  }, []);

  paramPointRef.current = paramPoint;
  redrawRef.current = redraw;

  // Drawing tools act on chart clicks (subscribeClick). Move/eraser stay on
  // the overlay canvas because they need press-drag, and cursor leaves the
  // chart's native pan/zoom untouched.
  chartClickRef.current = (param: MouseEventParams) => {
    const active = toolRef.current;
    if (!active || active === "cursor" || active === "move" || active === "eraser") return;
    const hit0 = paramPoint(param);
    if (!hit0) return;
    const { point, px, py } = hit0;

    if (active === "text") {
      const text = textDraftRef.current.trim() || "Note";
      commit([...drawingsRef.current, { id: uid(), tool: "text", p1: point, text }]);
      return;
    }

    if (!needsSecondPointTool(active)) {
      commit([...drawingsRef.current, { id: uid(), tool: active as Drawing["tool"], p1: point }]);
      return;
    }

    const existing = draftRef.current;
    if (existing) {
      const completed: Drawing = { ...existing.drawing, p2: point };
      draftRef.current = null;
      commit([...drawingsRef.current, completed]);
      setTool("cursor");
      redraw();
      return;
    }
    draftRef.current = { drawing: { id: uid(), tool: active as Drawing["tool"], p1: point }, point, startX: px, startY: py };
    setSelectedId(null);
    redraw();
  };

  const hitAt = useCallback((px: number, py: number): Drawing | null => {
    return hitTestPixels(px, py, drawingsRef.current, toX, toY);
  }, [toX, toY]);

  const needsSecondPoint = needsSecondPointTool;

  const onPointerDown = useCallback((event: React.PointerEvent) => {
    const hit0 = eventPoint(event);
    if (tool !== "cursor" && Date.now() - lastPointerLog.current > 2_000) {
      lastPointerLog.current = Date.now();
      console.info("[candle-chart] pointerdown", {
        tool,
        resolved: hit0 != null,
        point: hit0?.point ?? null,
        candles: candlesRef.current.length,
      });
    }
    if (!hit0) return;
    const { point, px, py } = hit0;
    const canvas = overlayRef.current;
    try {
      canvas?.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture can throw for synthetic/edge pointerIds — drawing
      // must not depend on it.
    }

    if (tool === "cursor") return;

    if (tool === "move" || tool === "eraser") {
      const hit = hitAt(px, py);
      if (tool === "eraser") {
        if (hit) {
          commit(drawingsRef.current.filter((d) => d.id !== hit.id));
          setSelectedId(null);
        }
        return;
      }
      if (hit) {
        setSelectedId(hit.id);
        dragRef.current = {
          id: hit.id,
          snapshot: drawingsRef.current.map((d) => JSON.parse(JSON.stringify(d))),
          orig: JSON.parse(JSON.stringify(hit)) as Drawing,
          startClient: { x: event.clientX, y: event.clientY },
          moved: false,
        };
      } else {
        setSelectedId(null);
      }
      return;
    }

    if (tool === "text") {
      const text = textDraft.trim() || "Note";
      commit([...drawingsRef.current, { id: uid(), tool: "text", p1: point, text }]);
      return;
    }

    // Drawing tools: single-point tools commit immediately; two-point tools
    // open a draft that the second click completes.
    if (!needsSecondPoint(tool)) {
      const t = tool as Drawing["tool"];
      commit([...drawingsRef.current, { id: uid(), tool: t, p1: point }]);
      return;
    }

    // Two-point tools work click-click: the first click anchors p1 and opens
    // a draft, the second click commits p2. A press-drag-release also commits
    // (handled in onPointerUp) for users who prefer dragging.
    const t = tool as Drawing["tool"];
    const existing = draftRef.current;
    if (existing) {
      const completed: Drawing = { ...existing.drawing, p2: point };
      draftRef.current = null;
      commit([...drawingsRef.current, completed]);
      setTool("cursor");
      redraw();
      return;
    }
    draftRef.current = { drawing: { id: uid(), tool: t, p1: point }, point, startX: event.clientX, startY: event.clientY };
    setSelectedId(null);
    redraw();
  }, [tool, textDraft, eventPoint, hitAt, commit, redraw]);

  const onPointerMove = useCallback((event: React.PointerEvent) => {
    const hit0 = eventPoint(event);
    const point = hit0?.point ?? null;
    if (point) hoverRef.current = point;

    const drag = dragRef.current;
    if (drag && point) {
      const dx = event.clientX - drag.startClient.x;
      const dy = event.clientY - drag.startClient.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        // Translate the selected drawing by the pixel delta, converted back
        // into time/price through the chart's own scales.
        const chart = chartRef.current;
        const s = series();
        const rect = containerRef.current?.getBoundingClientRect();
        if (chart && s && rect) {
          const t0 = chart.timeScale().coordinateToTime(drag.startClient.x - rect.left);
          const t1 = chart.timeScale().coordinateToTime(event.clientX - rect.left);
          const y0 = s.coordinateToPrice(drag.startClient.y - rect.top);
          const y1 = s.coordinateToPrice(event.clientY - rect.top);
          if (t0 != null && t1 != null && y0 != null && y1 != null) {
            const dTime = Number(t1) - Number(t0);
            const dPrice = y1 - y0;
            const orig = drag.orig;
            const moved: Drawing = {
              ...orig,
              p1: { time: orig.p1.time + dTime, price: orig.p1.price + dPrice },
              ...(orig.p2 ? { p2: { time: orig.p2.time + dTime, price: orig.p2.price + dPrice } } : {}),
            };
            setState((st) => ({
              ...st,
              drawings: st.drawings.map((d) => (d.id === drag.id ? moved : d)),
            }));
          }
        }
      }
      redraw();
      return;
    }

    const draft = draftRef.current;
    if (draft && point && needsSecondPoint(tool)) {
      draft.point = point;
      redraw();
    }
  }, [eventPoint, tool, redraw]);

  const onPointerUp = useCallback((event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (drag) {
      dragRef.current = null;
      if (drag.moved) {
        historyRef.current.past.push(drag.snapshot);
        if (historyRef.current.past.length > 100) historyRef.current.past.shift();
        historyRef.current.future = [];
      }
      return;
    }
    // Drag-release completion: if the pointer travelled far enough from where
    // the draft started, treat the release point as p2. Short presses leave
    // the draft open so a second click can place the anchor precisely.
    const draft = draftRef.current;
    if (draft && needsSecondPoint(tool)) {
      const dist = Math.hypot(event.clientX - draft.startX, event.clientY - draft.startY);
      if (dist > 8 && draft.point) {
        const completed: Drawing = { ...draft.drawing, p2: draft.point };
        draftRef.current = null;
        commit([...drawingsRef.current, completed]);
        setTool("cursor");
      }
    }
  }, [tool, commit]);

  /* ---------------- keyboard ---------------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedId) {
          commit(drawingsRef.current.filter((d) => d.id !== selectedId));
          setSelectedId(null);
        }
        return;
      }
      if (event.key === "Escape") {
        draftRef.current = null;
        setSelectedId(null);
        setTool("cursor");
        redraw();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, selectedId, commit, redraw]);

  const timeLabel = legend ? new Date(legend.time * 1000).toLocaleString("en-US", { hour12: false }) : null;
  const drawingCount = state.drawings.length;

  return (
    <div
      ref={wrapperRef}
      className={cn("panel flex overflow-hidden", fullscreen && "h-dvh rounded-none border-0 bg-bg")}
    >
      {/* Drawing toolbar */}
      <div className="flex w-10 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-surface py-1.5">
        {TOOL_GROUPS.map((group, gi) => (
          <div key={group.label} className="flex flex-col items-center gap-0.5">
            {gi > 0 ? <div className="my-1 h-px w-6 bg-line" /> : null}
            {group.tools.map((t) => (
              <ToolButton key={t.id} tool={t} active={tool === t.id} onSelect={(id) => { setTool(id); if (id !== "text") setTextDraft(""); }} />
            ))}
          </div>
        ))}
        <div className="my-1 h-px w-6 bg-line" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title="Drawing actions"
              aria-label="Drawing actions"
              className="focus-ring grid h-8 w-8 place-items-center rounded-md text-ink-2 transition-colors hover:bg-hover hover:text-ink"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="w-52">
            <DropdownMenuLabel>Drawings ({drawingCount})</DropdownMenuLabel>
            <DropdownMenuItem onSelect={undo} disabled={historyRef.current.past.length === 0}>
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={redo} disabled={historyRef.current.future.length === 0}>
              <Redo2 className="h-3.5 w-3.5" /> Redo
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setState((s) => ({ ...s, hidden: !s.hidden }))}>
              {state.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {state.hidden ? "Show drawings" : "Hide drawings"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                commit([]);
                setSelectedId(null);
              }}
              disabled={drawingCount === 0}
              className="text-down focus:text-down"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove all drawings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
          <div className="flex items-center gap-px overflow-x-auto" role="group" aria-label="Chart timeframe">
            {TIMEFRAMES.map((item) => (
              <button
                key={item.id}
                onClick={() => onTimeframe(item.id)}
                className={cn(
                  "focus-ring h-6 shrink-0 rounded px-2 text-[11px] transition-colors",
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
            {tool === "text" ? (
              <input
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder="Annotation text…"
                className="focus-ring h-6 w-40 rounded border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
                autoFocus
              />
            ) : null}
            {legend ? (
              <div className="num hidden items-center gap-2 text-[10px] text-ink-3 md:flex">
                <span>O <span className="text-ink-2">{legend.open.toPrecision(5)}</span></span>
                <span>H <span className="text-up">{legend.high.toPrecision(5)}</span></span>
                <span>L <span className="text-down">{legend.low.toPrecision(5)}</span></span>
                <span>C <span className="text-ink-2">{legend.close.toPrecision(5)}</span></span>
                <span className="hidden lg:inline">{timeLabel}</span>
              </div>
            ) : (
              <span className="text-[10px] text-ink-3">Live OHLCV</span>
            )}
            <Button variant="ghost" size="icon-sm" onClick={() => void toggleFullscreen()} aria-label="Toggle fullscreen chart">
              {fullscreen ? <Minimize2Icon /> : <Maximize2Icon />}
            </Button>
          </div>
        </div>

        <div className="relative min-h-[340px] flex-1">
          <div ref={containerRef} className="absolute inset-0" />
          <canvas
            ref={overlayRef}
            className={cn(
              "absolute inset-0 h-full w-full",
              // Only move/eraser need raw pointer drags. Drawing tools go
              // through chart.subscribeClick, so the canvas must stay
              // transparent to events or it would swallow every click.
              tool === "move" || tool === "eraser" ? "pointer-events-auto cursor-crosshair" : "pointer-events-none",
            )}
            style={{ touchAction: "none" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => { hoverRef.current = null; }}
          />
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
    </div>
  );
}

/* ---------------- hit testing ---------------- */

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToInfiniteLine(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(px - x1, py - y1);
  return Math.abs((px - x1) * dy - (py - y1) * dx) / len;
}

function hitTestPixels(
  px: number,
  py: number,
  drawings: Drawing[],
  toX: (t: number) => number | null,
  toY: (p: number) => number | null,
): Drawing | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    const x1 = toX(d.p1.time);
    const y1 = toY(d.p1.price);
    if (x1 == null || y1 == null) continue;
    const p2 = d.p2;
    const x2 = p2 ? toX(p2.time) : null;
    const y2 = p2 ? toY(p2.price) : null;
    const near = (x: number | null, y: number | null) => x != null && y != null && Math.hypot(px - x, py - y) < 8;

    switch (d.tool) {
      case "hline":
        if (Math.abs(py - y1) < 5) return d;
        break;
      case "vline":
        if (Math.abs(px - x1) < 5) return d;
        break;
      case "text":
        if (near(x1, y1)) return d;
        break;
      case "trend":
      case "ray":
      case "xline":
      case "rect":
      case "measure":
      case "long":
      case "short":
      case "fib": {
        if (x2 == null || y2 == null) {
          if (near(x1, y1)) return d;
          break;
        }
        if (d.tool === "rect") {
          const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
          const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
          const onEdge =
            (Math.abs(py - ry) < 5 && px >= rx - 4 && px <= rx + rw + 4) ||
            (Math.abs(py - (ry + rh)) < 5 && px >= rx - 4 && px <= rx + rw + 4) ||
            (Math.abs(px - rx) < 5 && py >= ry - 4 && py <= ry + rh + 4) ||
            (Math.abs(px - (rx + rw)) < 5 && py >= ry - 4 && py <= ry + rh + 4);
          if (onEdge) return d;
        } else if (d.tool === "fib") {
          if (distToSegment(px, py, x1, y1, x2, y2) < 6) return d;
          const lo = Math.min(d.p1.price, p2!.price);
          const hi = Math.max(d.p1.price, p2!.price);
          for (const l of [...FIB_LEVELS, ...FIB_EXTENSIONS]) {
            const price = l <= 1 ? lo + (hi - lo) * l : (d.p1.price <= p2!.price ? p2!.price + (p2!.price - d.p1.price) * (l - 1) : p2!.price - (d.p1.price - p2!.price) * (l - 1));
            const fy = toY(price);
            if (fy != null && Math.abs(py - fy) < 4 && px >= Math.min(x1, x2) - 4) return d;
          }
        } else if (d.tool === "long" || d.tool === "short") {
          // Hit any of the three horizontal levels.
          const entry = d.p1.price;
          const stop = p2!.price;
          const risk = Math.abs(entry - stop);
          const tp = d.tool === "long" ? entry + risk * 2 : entry - risk * 2;
          for (const price of [entry, stop, tp]) {
            const ly = toY(price);
            if (ly != null && Math.abs(py - ly) < 5 && px >= Math.min(x1, x2) - 4) return d;
          }
        } else if (d.tool === "xline") {
          if (distToInfiniteLine(px, py, x1, y1, x2, y2) < 6) return d;
        } else {
          if (distToSegment(px, py, x1, y1, x2, y2) < 6) return d;
        }
        if (near(x1, y1) || near(x2, y2)) return d;
        break;
      }
    }
  }
  return null;
}


