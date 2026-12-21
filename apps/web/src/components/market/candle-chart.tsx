"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  PriceScaleMode,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type SeriesMarker,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowDownToLine,
  ArrowUpToLine,
  BetweenVerticalStart,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Maximize2 as Maximize2Icon,
  Minimize2 as Minimize2Icon,
  Minus,
  MousePointer2,
  Infinity as InfiniteIcon,
  Lock,
  LockOpen,
  Magnet,
  MoveUpRight,
  PenLine,
  Pin,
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
import {
  computeIndicators,
  defaultIndicatorConfigs,
  INDICATOR_DEFS,
  type IndicatorConfig,
  type IndicatorId,
} from "@/lib/chart/indicators";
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
  | "channel" | "rect" | "circle" | "brush" | "fib" | "fibext" | "text"
  | "measure" | "long" | "short" | "eraser";

interface Drawing {
  id: string;
  tool: Exclude<DrawingTool, "cursor" | "move" | "eraser">;
  p1: ChartPoint;
  p2?: ChartPoint;
  /** Third anchor for 3-point tools (parallel channel offset). */
  p3?: ChartPoint;
  /** Freehand stroke points for the brush tool. */
  points?: ChartPoint[];
  text?: string;
  /** Per-drawing lock: selectable but not movable/erasable. */
  locked?: boolean;
}

interface DrawingState {
  drawings: Drawing[];
  hidden: boolean;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_EXTENSIONS = [1.272, 1.618, 2.618];

const SECOND_POINT_TOOLS = new Set<DrawingTool>([
  "trend", "ray", "xline", "rect", "circle", "fib", "fibext", "measure", "long", "short",
]);
const THIRD_POINT_TOOLS = new Set<DrawingTool>(["channel"]);
const needsSecondPointTool = (t: DrawingTool | null | undefined) =>
  t != null && SECOND_POINT_TOOLS.has(t);
const needsThirdPointTool = (t: DrawingTool | null | undefined) =>
  t != null && THIRD_POINT_TOOLS.has(t);

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Terminal-style candle normalization (Axiom/DexScreener behavior):
 *  - timestamps are floored to exact interval buckets,
 *  - empty buckets are forward-filled with flat zero-volume candles,
 *  - every candle's open is anchored to the previous candle's close so the
 *    series is continuous across low-liquidity gaps.
 * Input must already be sorted ascending with exact-time duplicates removed.
 * Returns the input unchanged when the span would exceed the safety cap —
 * a dead token's month-old 1m chart must not expand into millions of flats.
 */
const MAX_FILLED_BARS = 50_000;
function connectCandles(candles: Candle[], intervalSeconds: number | null | undefined): Candle[] {
  const step = intervalSeconds != null && Number.isFinite(intervalSeconds) && intervalSeconds > 0 ? intervalSeconds : null;
  if (step == null || candles.length === 0) return candles;

  const first = Math.floor(candles[0].time / step) * step;
  const last = Math.floor(candles[candles.length - 1].time / step) * step;
  const span = Math.floor((last - first) / step) + 1;
  if (!Number.isFinite(span) || span > MAX_FILLED_BARS) return candles;

  // Collapse same-bucket candles (provider data can land two prints inside
  // one interval with slightly different timestamps) keeping the latest.
  const byBucket = new Map<number, Candle>();
  for (const c of candles) {
    const bucket = Math.floor(c.time / step) * step;
    byBucket.set(bucket, { ...c, time: bucket });
  }

  const out: Candle[] = [];
  let lastClose = candles[0].open;
  let idx = 0;
  const buckets = [...byBucket.keys()].sort((a, b) => a - b);
  for (let t = first; t <= last; t += step) {
    // Advance past buckets that fell before this slot (sparse/unaligned data).
    while (idx < buckets.length && buckets[idx] < t) idx += 1;
    const real = idx < buckets.length && buckets[idx] === t ? byBucket.get(t) : null;
    if (real) {
      const open = lastClose;
      out.push({
        ...real,
        time: t,
        open,
        high: Math.max(real.high, open),
        low: Math.min(real.low, open),
        close: real.close,
      });
      lastClose = real.close;
      idx += 1;
    } else {
      out.push({ time: t, open: lastClose, high: lastClose, low: lastClose, close: lastClose, volume: 0 });
    }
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
      { id: "channel", label: "Parallel channel", icon: ChannelIcon },
      { id: "hline", label: "Horizontal line", icon: Minus },
      { id: "vline", label: "Vertical line", icon: BetweenVerticalStart },
    ],
  },
  {
    label: "Fibonacci",
    tools: [
      { id: "fib", label: "Fibonacci retracement", icon: TrendingFibIcon },
      { id: "fibext", label: "Fibonacci extension", icon: FibExtIcon },
    ],
  },
  {
    label: "Shapes & measure",
    tools: [
      { id: "rect", label: "Rectangle / zone", icon: Square },
      { id: "circle", label: "Circle / ellipse", icon: CircleIcon },
      { id: "brush", label: "Brush — freehand draw", icon: BrushIcon },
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

function ChannelIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden>
      <path d="M3 7l14-3 4 3-14 3z" />
      <path d="M3 13l14-3 4 3-14 3z" opacity="0.55" />
    </svg>
  );
}

function FibExtIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden>
      <path d="M3 18c5-8 8-2 12-6s4-4 6-6" />
      <path d="M3 14h18M3 10h18M3 6h18" strokeDasharray="2 3" opacity="0.6" />
    </svg>
  );
}

function CircleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <ellipse cx="12" cy="12" rx="8" ry="5" />
    </svg>
  );
}

function BrushIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 20c1-4 4-6 8-6s6 1 8-2c1-2 0-5-2-6-3-1-7 1-9 4-1 2-1 5 1 7" />
      <path d="M14 4l5 5" opacity="0.6" />
    </svg>
  );
}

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

export interface TradeMarkerInput {
  /** Epoch seconds of the trade. */
  time: number;
  side: "buy" | "sell";
  volumeUsd: number | null;
  priceUsd: number | null;
  txHash: string;
  wallet: string | null;
}

export function CandleChart({
  candles,
  timeframe,
  onTimeframe,
  loading,
  error,
  emptyReason,
  storageKey,
  tradeMarkers,
  intervalSeconds,
  marketCapRatio,
  marketCapKind = "marketcap",
}: {
  candles: Candle[];
  timeframe: Timeframe;
  onTimeframe: (timeframe: Timeframe) => void;
  loading?: boolean;
  error?: string | null;
  emptyReason?: string | null;
  storageKey?: string;
  /** Real swap prints rendered as buy/sell markers on the candles. */
  tradeMarkers?: TradeMarkerInput[];
  /** Candle interval in seconds — used to bucket marker timestamps. */
  intervalSeconds?: number | null;
  /** Market cap / price ratio for toggling between Price and MCap views. */
  marketCapRatio?: number | null;
  /** Whether the ratio is a verified market cap or an FDV-only estimate. */
  marketCapKind?: "marketcap" | "fdv";
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const areaRef = useRef<ISeriesApi<"Area"> | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
  /** key -> live indicator series (created/destroyed as configs change). */
  const indicatorSeriesRef = useRef<Map<string, ISeriesApi<"Line" | "Histogram">>>(new Map());
  const candlesRef = useRef<Candle[]>([]);
  const modeRef = useRef<"candles" | "line" | "area">("candles");

  const [mode, setMode] = useState<"candles" | "line" | "area">("candles");
  const [scaleTarget, setScaleTarget] = useState<"price" | "mcap">(() => (marketCapRatio != null && marketCapRatio > 0 ? "mcap" : "price"));
  const [volumeVisible, setVolumeVisible] = useState(true);
  const [gridVisible, setGridVisible] = useState(true);
  const [logScale, setLogScale] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [indicatorConfigs, setIndicatorConfigs] = useState<IndicatorConfig[]>(() => defaultIndicatorConfigs());
  const [magnet, setMagnet] = useState(false);
  const [stayInMode, setStayInMode] = useState(false);
  const [lockDrawings, setLockDrawings] = useState(false);
  const [markerInfo, setMarkerInfo] = useState<{ side: "buy" | "sell"; volumeUsd: number | null; priceUsd: number | null; txHash: string; wallet: string | null; time: number } | null>(null);
  // Trade markers are opt-in: on busy tokens every swap would otherwise draw
  // an arrow on the candles. Users enable categories from the Markers menu.
  const [markerFilter, setMarkerFilter] = useState({ buys: false, sells: false, largeOnly: false });
  const magnetRef = useRef(false);
  magnetRef.current = magnet;
  const stayRef = useRef(false);
  stayRef.current = stayInMode;
  const lockRef = useRef(false);
  lockRef.current = lockDrawings;
  /** In-progress brush stroke / potential drag anchor (native pointer path). */
  const strokeRef = useRef<{ points: ChartPoint[] } | null>(null);
  const dragCreateRef = useRef<{ start: ChartPoint; current: ChartPoint | null; moved: boolean; startClient: { x: number; y: number } } | null>(null);
  const markerMetaRef = useRef<Map<string, TradeMarkerInput>>(new Map());
  const fitSignatureRef = useRef<string | null>(null);
  const priceFormatSigRef = useRef<string>("");
  const suppressClickRef = useRef(0);
  const resolveClientPointRef = useRef<((clientX: number, clientY: number) => { point: ChartPoint; px: number; py: number } | null) | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [legend, setLegend] = useState<Candle | null>(null);
  // crosshairMove fires on every mousemove, but the legend only changes when
  // the hovered candle changes — a new object each tick would rerender the
  // whole chart subtree ~60x/sec and reads as hover flicker. Mirror the last
  // emitted values and skip identical updates.
  const legendRef = useRef<Candle | null>(null);

  const [tool, setTool] = useState<DrawingTool>("cursor");
  const [state, setState] = useState<DrawingState>(() => loadDrawings(storageKey ?? null));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Right-click context menu anchored at client coordinates. */
  const [drawingMenu, setDrawingMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const drawingMenuRef = useRef<HTMLDivElement>(null);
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
    /** "move" translates the whole drawing; "endpoint" drags one anchor. */
    mode: "move" | "endpoint";
    endpoint?: "p1" | "p2" | "p3";
  } | null>(null);
  const drawingsRef = useRef<Drawing[]>([]);
  drawingsRef.current = state.drawings;
  const hiddenRef = useRef(false);
  hiddenRef.current = state.hidden;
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
        fontSize: 12,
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
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    });
    const lineSeries = chart.addLineSeries({
      color: "#3b82f6",
      lineWidth: 2,
      priceLineColor: "#3b82f6",
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
      visible: false,
    });
    const areaSeries = chart.addAreaSeries({
      lineColor: "#3b82f6",
      topColor: "rgba(59, 130, 246, 0.28)",
      bottomColor: "rgba(59, 130, 246, 0.02)",
      lineWidth: 2,
      priceLineVisible: false,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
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
      // Live preview for the pending anchor of multi-point drawing tools.
      const draft = draftRef.current;
      const armed = toolRef.current;
      if (draft && (needsSecondPointTool(armed) || needsThirdPointTool(armed)) && param.point) {
        const resolved = paramPointRef.current?.(param);
        if (resolved) {
          draft.point = resolved.point;
          redrawRef.current();
        }
      }
      // Hovering the right price scale or the time gutter yields a point but no
      // time. Clearing the legend there made it flicker off/on every time the
      // cursor crossed the axis. Keep the last hovered candle while the pointer
      // is still inside the widget, and clear only when the crosshair truly
      // leaves (no point at all).
      if (!param.time) {
        if (param.point == null) {
          if (legendRef.current !== null) {
            legendRef.current = null;
            setLegend(null);
          }
        }
        return;
      }
      const data = param.seriesData.get(candleSeries) as CandlestickData | undefined;
      const lineData = param.seriesData.get(lineSeries) as LineData | undefined;
      const areaData = param.seriesData.get(areaSeries) as LineData | undefined;
      const volume = param.seriesData.get(volumeSeries) as HistogramData | undefined;
      const close = data?.close ?? lineData?.value ?? areaData?.value;
      if (data || lineData || areaData) {
        const next: Candle = {
          time: Number(param.time),
          open: data?.open ?? close ?? 0,
          high: data?.high ?? close ?? 0,
          low: data?.low ?? close ?? 0,
          close: close ?? 0,
          volume: volume?.value ?? 0,
        };
        const prev = legendRef.current;
        if (
          !prev ||
          prev.time !== next.time ||
          prev.open !== next.open ||
          prev.high !== next.high ||
          prev.low !== next.low ||
          prev.close !== next.close ||
          prev.volume !== next.volume
        ) {
          legendRef.current = next;
          setLegend(next);
        }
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
    areaRef.current = areaSeries;
    volumeRef.current = volumeSeries;
    // The current-price line is created lazily on the first candle so a "0"
    // placeholder never flashes on the axis.

    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      lineRef.current = null;
      areaRef.current = null;
      volumeRef.current = null;
      priceLineRef.current = null;
      indicatorSeriesRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- candle data ---------------- */

  const lastSignature = useRef<string>("");

  useEffect(() => {
    const candleSeries = candleRef.current;
    const lineSeries = lineRef.current;
    const areaSeries = areaRef.current;
    const volumeSeries = volumeRef.current;
    if (!candleSeries || !lineSeries || !areaSeries || !volumeSeries) return;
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
    // Terminal-style normalization: floor to bucket boundaries, forward-fill
    // empty intervals with flat candles, and anchor each open to the previous
    // close so low-liquidity gaps render as a continuous series.
    const stepSeconds = intervalSeconds ?? timeframeSeconds(timeframe);
    const normalized = connectCandles(deduped, stepSeconds);
    const scaleFactor =
      scaleTarget === "mcap" && marketCapRatio != null && Number.isFinite(marketCapRatio) && marketCapRatio > 0
        ? marketCapRatio
        : 1;
    const connected =
      scaleFactor === 1
        ? normalized
        : normalized.map((c) => ({
            ...c,
            open: c.open * scaleFactor,
            high: c.high * scaleFactor,
            low: c.low * scaleFactor,
            close: c.close * scaleFactor,
          }));
    candlesRef.current = connected;

    // Fast path: only the final candle changed (live tick) — update in place
    // instead of rebuilding the whole series.
    const signature = connected.length > 0 ? `${connected.length}:${connected[connected.length - 1].time}:${scaleTarget}` : "empty";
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
    const toArea = (c: Candle): LineData<UTCTimestamp> => ({ time: c.time as UTCTimestamp, value: c.close });
    const toVolume = (c: Candle): HistogramData<UTCTimestamp> => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? "rgba(65, 211, 154, 0.28)" : "rgba(255, 95, 115, 0.28)",
    });

    // Match the price axis precision to the token's magnitude so sub-cent
    // prices (e.g. 0.00001234) never collapse to 0.00 on the scale.
    const closes = connected.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);
    const samplePrice = closes.length > 0 ? Math.min(...closes) : 0;
    const precision =
      samplePrice >= 100
        ? 2
        : samplePrice >= 1
          ? 4
          : samplePrice > 0
            ? Math.min(10, Math.max(4, Math.ceil(-Math.log10(samplePrice)) + 3))
            : 2;

    // Market-cap axis: the series is scaled by the cap ratio, so axis values
    // are market caps. Format them abbreviated ($1M / $900K / $784.8K) and put
    // the same formatter on the live price line so the current value reads as
    // a clean label instead of a raw 1000000. In price mode keep the precision
    // formatter so sub-cent prices stay readable.
    const capPrefix = marketCapKind === "fdv" ? "~$" : "$";
    const compactAxis = (v: number) => {
      if (!Number.isFinite(v)) return "—";
      const trim = (formatted: string, suffix: "K" | "M" | "B") =>
        formatted.replace(/\.0(K|M|B)$/, suffix);
      // A price-scale margin can push the lowest visible tick below zero on
      // wide-range charts. Format those ticks with the same compact units
      // instead of falling through to a raw -50000000 label.
      const sign = v < 0 ? "-" : "";
      const abs = Math.abs(v);
      if (abs >= 1_000_000_000) return `${sign}${trim(`${capPrefix}${(abs / 1_000_000_000).toFixed(1)}B`, "B")}`;
      if (abs >= 1_000_000) return `${sign}${trim(`${capPrefix}${(abs / 1_000_000).toFixed(1)}M`, "M")}`;
      if (abs >= 1_000) return `${sign}${trim(`${capPrefix}${(abs / 1_000).toFixed(1)}K`, "K")}`;
      return `${sign}${capPrefix}${abs.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    };
    const isMcap =
      scaleTarget === "mcap" && marketCapRatio != null && Number.isFinite(marketCapRatio) && marketCapRatio > 0;
    const priceFormat = isMcap
      ? ({ type: "custom", formatter: (p: number) => compactAxis(p) } as const)
      : ({ type: "price", precision, minMove: 10 ** -precision } as const);
    const formatSig = isMcap ? `${marketCapKind}:${precision}:${marketCapKind === "fdv" ? "fdv" : "mc"}` : `price:${precision}`;
    if (priceFormatSigRef.current !== formatSig) {
      priceFormatSigRef.current = formatSig;
      candleSeries.applyOptions({ priceFormat: priceFormat as never });
      lineSeries.applyOptions({ priceFormat: priceFormat as never });
      areaSeries.applyOptions({ priceFormat: priceFormat as never });
    }

    // Current-price line tracks the last close in the active scale
    // (`connected` is already scaled by the cap ratio in mcap mode) so it
    // aligns with the series and the axis/price-line label uses the matching
    // compact formatter instead of a raw value.
    const lastClose = connected[connected.length - 1]?.close;
    if (lastClose != null && Number.isFinite(lastClose)) {
      if (!priceLineRef.current) {
        priceLineRef.current = candleSeries.createPriceLine({
          price: lastClose,
          color: "#e8ecf4",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "",
        });
      } else {
        priceLineRef.current.applyOptions({ price: lastClose });
      }
    }

    if (prev && prev !== "empty" && signature !== "empty" && connected.length >= Number(prev.split(":")[0])) {
      const last = connected[connected.length - 1];
      const prevCount = Number(prev.split(":")[0]);
      const prevLastTime = Number(prev.split(":")[1]);
      const prevTarget = prev.split(":")[2];
      if (connected.length === prevCount && last.time === prevLastTime && prevTarget === scaleTarget) {
        // Same candle count and same last timestamp: incremental update only.
        candleSeries.update(toCandle(last));
        lineSeries.update(toLine(last));
        areaSeries.update(toArea(last));
        volumeSeries.update(toVolume(last));
        return;
      }
    }

    candleSeries.setData(connected.map(toCandle));
    lineSeries.setData(connected.map(toLine));
    areaSeries.setData(connected.map(toArea));
    volumeSeries.setData(connected.map(toVolume));
    // Fit only when the visible window actually changes (timeframe switch,
    // first load, or the leading candle sliding out of the buffer). Refitting
    // on every poll rescaled the price axis constantly — the "fragmented"
    // 1s-chart look — and fought the user's own zoom/pan.
    // Fit only when the visible window actually changes (timeframe switch,
    // first load, or scale target switch). Do NOT refit on every poll — that
    // constantly rescales the price axis and fights the user's own zoom/pan.
    const fitSig = `${timeframe}:${scaleTarget}`;
    if (connected.length > 0 && fitSignatureRef.current !== fitSig) {
      fitSignatureRef.current = fitSig;
      chartRef.current?.timeScale().fitContent();
    }
  }, [candles, timeframe, intervalSeconds, scaleTarget, marketCapRatio, marketCapKind]);

  /* ---------------- indicators ---------------- */

  // Recompute and rebind indicator series whenever candles or configs change.
  // Series are created lazily per pane and destroyed when disabled.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const data = candlesRef.current;
    const result = computeIndicators(data, indicatorConfigs);
    const wanted = new Map<string, { pane: string; kind: "line" | "histogram" }>();
    for (const line of result.lines) wanted.set(line.key, { pane: line.pane, kind: "line" });
    for (const h of result.histograms) wanted.set(h.key, { pane: h.pane, kind: "histogram" });

    const live = indicatorSeriesRef.current;
    // Drop series that are no longer wanted.
    for (const [key, series] of live) {
      if (!wanted.has(key)) {
        try { chart.removeSeries(series); } catch { /* already removed */ }
        live.delete(key);
      }
    }
    // Create missing series.
    for (const [key, meta] of wanted) {
      if (live.has(key)) continue;
      const paneScale = meta.pane === "right" ? "right" : meta.pane;
      const series =
        meta.kind === "histogram"
          ? chart.addHistogramSeries({
              priceScaleId: paneScale,
              priceLineVisible: false,
              lastValueVisible: false,
            })
          : chart.addLineSeries({
              color: "#888",
              lineWidth: 1,
              priceScaleId: paneScale,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
            });
      live.set(key, series);
    }
    // Push data.
    for (const line of result.lines) {
      const s = live.get(line.key);
      if (!s) continue;
      s.applyOptions({ color: line.color });
      s.setData(
        line.points.map((p) =>
          p.value == null ? { time: p.time as UTCTimestamp } : { time: p.time as UTCTimestamp, value: p.value },
        ) as never,
      );
    }
    for (const h of result.histograms) {
      const s = live.get(h.key);
      if (!s) continue;
      s.setData(h.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value, color: p.color })) as never);
    }
    // Show/hide sub-panes based on whether anything uses them.
    const panes = new Set([...wanted.values()].map((w) => w.pane));
    for (const id of ["rsi", "macd"] as const) {
      if (!panes.has(id)) continue;
      try {
        chart.priceScale(id).applyOptions({
          scaleMargins: id === "rsi" ? { top: 0.78, bottom: 0.52 } : { top: 0.5, bottom: 0.26 },
          visible: true,
        });
      } catch {
        // Price scale is created lazily when its series is attached.
      }
    }
  }, [candles, indicatorConfigs, timeframe]);

  /* ---------------- trade markers ---------------- */

  // Buy/sell markers derived from real swap prints, bucketed to candle times.
  // Marker size scales with USD size; ids let clicks resolve back to the trade.
  useEffect(() => {
    const candleSeries = candleRef.current;
    if (!candleSeries) return;
    const interval = intervalSeconds && intervalSeconds > 0 ? intervalSeconds : 60;
    const candleTimes = new Set(candlesRef.current.map((c) => c.time));
    const markers: SeriesMarker<UTCTimestamp>[] = [];
    const meta = new Map<string, TradeMarkerInput>();
    const sorted = [...(tradeMarkers ?? [])]
      .filter((m) => Number.isFinite(m.time))
      .filter((m) => {
        const isLarge = m.volumeUsd != null && m.volumeUsd >= 1_000;
        if (markerFilter.largeOnly && !isLarge) return false;
        if (m.side === "buy" && !markerFilter.buys) return false;
        if (m.side === "sell" && !markerFilter.sells) return false;
        return true;
      })
      .sort((a, b) => a.time - b.time)
      .slice(-400);
    for (const m of sorted) {
      const bucket = Math.floor(m.time / interval) * interval;
      if (!candleTimes.has(bucket)) continue;
      const size = m.volumeUsd == null ? 1 : m.volumeUsd >= 50_000 ? 3 : m.volumeUsd >= 10_000 ? 2 : 1;
      const id = `${m.txHash}:${m.side}:${m.time}`;
      meta.set(id, m);
      markers.push({
        time: bucket as UTCTimestamp,
        position: m.side === "buy" ? "belowBar" : "aboveBar",
        color: m.side === "buy" ? UP : DOWN,
        shape: m.side === "buy" ? "arrowUp" : "arrowDown",
        id,
        size,
      });
    }
    markerMetaRef.current = meta;
    candleSeries.setMarkers(markers);
  }, [tradeMarkers, intervalSeconds, candles, markerFilter]);

  useEffect(() => {
    modeRef.current = mode;
    candleRef.current?.applyOptions({ visible: mode === "candles" });
    lineRef.current?.applyOptions({ visible: mode === "line" });
    areaRef.current?.applyOptions({ visible: mode === "area" });
  }, [mode]);

  useEffect(() => {
    volumeRef.current?.applyOptions({ visible: volumeVisible });
  }, [volumeVisible]);

  useEffect(() => {
    chartRef.current?.applyOptions({
      grid: {
        vertLines: { visible: gridVisible, color: "rgba(29, 33, 41, 0.55)" },
        horzLines: { visible: gridVisible, color: "rgba(29, 33, 41, 0.55)" },
      },
    });
  }, [gridVisible]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const id of ["right", "volume", "rsi", "macd"] as const) {
      try {
        chart.priceScale(id).applyOptions({
          mode: logScale && id === "right" ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
        });
      } catch {
        // Optional oscillator scales only exist once an indicator series is attached.
      }
    }
  }, [logScale]);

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

  const series = () =>
    modeRef.current === "line" ? lineRef.current : modeRef.current === "area" ? areaRef.current : candleRef.current;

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

    // Clamp all drawing x-coordinates to the chart pane (exclude the right
    // price scale so tools never draw over the MC / price numbers on the right).
    const tsApi = chart.timeScale();
    const paneH = Math.max(1, rect.height - (tsApi.height?.() ?? 0));
    let scaleW = 0;
    try { scaleW = series()?.priceScale()?.width?.() ?? 0; } catch { scaleW = 0; }
    const paneW = Math.max(1, rect.width - scaleW);
    const clampX = (x: number) => Math.min(Math.max(x, 0), paneW);

    const drawOne = (d: Drawing, isDraft = false, isSelected = false) => {
      const p1x = toX(d.p1.time);
      const p1y = toY(d.p1.price);
      if (p1x == null || p1y == null) return;
      const alpha = isDraft ? 0.75 : 1;
      const width = isSelected ? 2 : 1.25;

      const p2 = d.p2 ?? (draft && d.id === draft.drawing.id ? draft.point : undefined);
      const p2x = p2 ? clampX(toX(p2.time) ?? p1x) : null;
      const p2y = p2 ? toY(p2.price) : null;
      // Third anchor (channel offset) — draft.point previews the pending click.
      const p3 = d.p3 ?? (draft && d.id === draft.drawing.id && d.p2 ? draft.point : undefined);
      const p3x = p3 ? toX(p3.time) : null;
      const p3y = p3 ? toY(p3.price) : null;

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
          ctx.lineTo(paneW, p1y);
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
          if (Math.abs(dx) > 0.001) ts.push((0 - p1x) / dx, (paneW - p1x) / dx);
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
        case "circle": {
          if (p2x == null || p2y == null) break;
          // Ellipse inscribed in the p1–p2 bounding box.
          stroke(ACCENT);
          ctx.beginPath();
          ctx.ellipse(
            (p1x + p2x) / 2,
            (p1y + p2y) / 2,
            Math.max(1, Math.abs(p2x - p1x) / 2),
            Math.max(1, Math.abs(p2y - p1y) / 2),
            0, 0, Math.PI * 2,
          );
          ctx.stroke();
          break;
        }
        case "channel": {
          // p1→p2 is the base rail; p3 (or draft point) sets the parallel rail.
          if (p2x == null || p2y == null) break;
          const dx = p2x - p1x;
          const dy = p2y - p1y;
          stroke(ACCENT);
          ctx.beginPath();
          ctx.moveTo(p1x, p1y);
          ctx.lineTo(p2x, p2y);
          ctx.stroke();
          if (p3x == null || p3y == null || !p3) break;
          // Offset vector from the rail midpoint to p3, applied in pixels.
          const midX = (p1x + p2x) / 2;
          const midY = (p1y + p2y) / 2;
          const ox = p3x - midX;
          const oy = p3y - midY;
          // Extend both rails to canvas edges like the xline math.
          const rails: [number, number, number, number][] = [
            [p1x, p1y, p2x, p2y],
            [p1x + ox, p1y + oy, p2x + ox, p2y + oy],
          ];
          for (const [ax, ay, bx, by] of rails) {
            const rdx = bx - ax;
            const rdy = by - ay;
            if (Math.abs(rdx) < 0.001 && Math.abs(rdy) < 0.001) continue;
            const ts: number[] = [];
            if (Math.abs(rdx) > 0.001) ts.push((0 - ax) / rdx, (rect.width - ax) / rdx);
            if (Math.abs(rdy) > 0.001) ts.push((0 - ay) / rdy, (rect.height - ay) / rdy);
            if (ts.length === 0) continue;
            const tMin = Math.min(...ts);
            const tMax = Math.max(...ts);
            ctx.beginPath();
            ctx.moveTo(ax + rdx * tMin, ay + rdy * tMin);
            ctx.lineTo(ax + rdx * tMax, ay + rdy * tMax);
            ctx.stroke();
          }
          break;
        }
        case "fibext": {
          // Extension levels projected from p1 through p2 (levels >1 extend past p2).
          if (p2x == null || p2y == null || !p2) break;
          const levels = [...FIB_LEVELS.slice(1), ...FIB_EXTENSIONS];
          for (const l of levels) {
            const price = d.p1.price + (p2.price - d.p1.price) * l;
            const y = toY(price);
            if (y == null) continue;
            const beyond = l > 1;
            ctx.strokeStyle = FIB_COLOR;
            ctx.lineWidth = 1;
            ctx.setLineDash(beyond ? [6, 4] : [2, 3]);
            ctx.beginPath();
            ctx.moveTo(Math.min(p1x, p2x), y);
            ctx.lineTo(paneW, y);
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
        case "brush": {
          const pts = d.points;
          if (!pts || pts.length < 2) break;
          stroke(ACCENT);
          ctx.lineWidth = 1.5;
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.beginPath();
          let started = false;
          for (const p of pts) {
            const x = toX(p.time);
            const y = toY(p.price);
            if (x == null || y == null) continue;
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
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
            ctx.lineTo(paneW, y);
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
          const x1 = paneW;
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

      // Anchor handles appear only on the selected drawing — permanent dots
      // on every object read as clutter and hide which drawing is active.
      if (isSelected && p2x != null && p2y != null && (d.tool === "trend" || d.tool === "ray" || d.tool === "xline" || d.tool === "channel" || d.tool === "rect" || d.tool === "circle" || d.tool === "fib" || d.tool === "fibext" || d.tool === "measure" || d.tool === "long" || d.tool === "short")) {
        ctx.fillStyle = ACCENT;
        ctx.beginPath(); ctx.arc(p1x, p1y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(p2x, p2y, 4, 0, Math.PI * 2); ctx.fill();
        if (d.tool === "channel" && p3x != null && p3y != null) {
          ctx.beginPath(); ctx.arc(p3x, p3y, 4, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (isSelected && (d.tool === "hline" || d.tool === "vline" || d.tool === "text")) {
        ctx.fillStyle = ACCENT;
        ctx.beginPath(); ctx.arc(p1x, p1y, 4, 0, Math.PI * 2); ctx.fill();
      }

      ctx.restore();
    };

    for (const d of drawings) drawOne(d, false, d.id === selectedId);
    if (draftRef.current) drawOne(draftRef.current.drawing, true, false);

    // Press-drag preview for two-point tools (native pointer path).
    const dragCreate = dragCreateRef.current;
    if (dragCreate?.current && dragCreate.moved) {
      drawOne({ id: "__drag__", tool: "trend", p1: dragCreate.start, p2: dragCreate.current }, true, false);
    }
    // In-progress brush stroke.
    const stroke = strokeRef.current;
    if (stroke && stroke.points.length > 1) {
      ctx.save();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      let started = false;
      for (const p of stroke.points) {
        const x = toX(p.time);
        const y = toY(p.price);
        if (x == null || y == null) continue;
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }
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

  /** Magnet mode: snap a resolved price to the nearest OHLC of the candle at that time. */
  const snapMagnet = useCallback((point: ChartPoint): ChartPoint => {
    if (!magnetRef.current) return point;
    const candles = candlesRef.current;
    if (candles.length === 0) return point;
    // Binary-search-ish: candles are time-sorted.
    let lo = 0, hi = candles.length - 1, best = candles[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = candles[mid];
      if (Math.abs(c.time - point.time) < Math.abs(best.time - point.time)) best = c;
      if (c.time < point.time) lo = mid + 1; else hi = mid - 1;
    }
    const candidates = [best.open, best.high, best.low, best.close];
    let snapped = point.price;
    let bestDiff = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c - point.price);
      if (d < bestDiff) { bestDiff = d; snapped = c; }
    }
    return { time: point.time, price: snapped };
  }, []);

  const resolveClientPoint = useCallback((clientX: number, clientY: number): { point: ChartPoint; px: number; py: number } | null => {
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
    const px = Math.min(Math.max(clientX - rect.left, 0), paneW);
    const py = Math.min(Math.max(clientY - rect.top, 0), paneH - 1);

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

    return { point: snapMagnet({ time, price }), px, py };
  }, [snapMagnet]);

  const eventPoint = useCallback((event: React.PointerEvent): { point: ChartPoint; px: number; py: number } | null => {
    try {
      return resolveClientPoint(event.clientX, event.clientY);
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
  }, [resolveClientPoint]);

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

    return { point: snapMagnet({ time, price }), px: x, py: y };
  }, [snapMagnet]);

  paramPointRef.current = paramPoint;
  redrawRef.current = redraw;
  resolveClientPointRef.current = resolveClientPoint;

  // Drawing tools act on chart clicks (subscribeClick). Move/eraser stay on
  // the overlay canvas because they need press-drag, and cursor leaves the
  // chart's native pan/zoom untouched.
  chartClickRef.current = (param: MouseEventParams) => {
    // A completed press-drag already committed its drawing — swallow the
    // trailing click so it doesn't open a stray draft.
    if (Date.now() - suppressClickRef.current < 400) return;
    const active = toolRef.current;

    // Marker clicks surface trade details regardless of the armed tool.
    const hovered = param.hoveredObjectId;
    if (typeof hovered === "string") {
      const meta = markerMetaRef.current.get(hovered);
      if (meta) {
        setMarkerInfo({
          side: meta.side,
          volumeUsd: meta.volumeUsd,
          priceUsd: meta.priceUsd,
          txHash: meta.txHash,
          wallet: meta.wallet,
          time: meta.time,
        });
        return;
      }
    }

    // Cursor tool: a plain click selects the topmost drawing under the
    // pointer (or clears the selection) so Delete/Backspace and the action
    // bar work without switching to the move tool first.
    if (active === "cursor") {
      const hit0 = paramPoint(param);
      if (hit0) {
        const hit = hitAt(hit0.px, hit0.py);
        setSelectedId(hit?.id ?? null);
      }
      return;
    }

    if (!active || active === "move" || active === "eraser" || active === "brush") return;
    const hit0 = paramPoint(param);
    if (!hit0) return;
    const { point, px, py } = hit0;

    if (active === "text") {
      const text = textDraftRef.current.trim() || "Note";
      commit([...drawingsRef.current, { id: uid(), tool: "text", p1: point, text }]);
      return;
    }

    const finish = () => {
      if (!stayRef.current) setTool("cursor");
      redraw();
    };

    // Parallel channel is a 3-click tool: rail p1→p2, then p3 sets the offset.
    if (needsThirdPointTool(active)) {
      const existing = draftRef.current;
      if (!existing) {
        draftRef.current = { drawing: { id: uid(), tool: active as Drawing["tool"], p1: point }, point, startX: px, startY: py };
        setSelectedId(null);
        redraw();
        return;
      }
      if (!existing.drawing.p2) {
        existing.drawing = { ...existing.drawing, p2: point };
        existing.point = point;
        redraw();
        return;
      }
      const completed: Drawing = { ...existing.drawing, p3: point };
      draftRef.current = null;
      commit([...drawingsRef.current, completed]);
      finish();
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
      finish();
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
      if (lockRef.current) {
        // Locked drawings can't be moved or erased — selection still works.
        const hit = hitAt(px, py);
        setSelectedId(hit?.id ?? null);
        return;
      }
      const hit = hitAt(px, py);
      if (tool === "eraser") {
        if (hit && !hit.locked) {
          commit(drawingsRef.current.filter((d) => d.id !== hit.id));
          setSelectedId(null);
        } else if (hit) {
          // Locked drawings resist the eraser but still select.
          setSelectedId(hit.id);
        }
        return;
      }
      if (hit) {
        setSelectedId(hit.id);
        if (hit.locked) return;
        // Endpoint resize: pressing within ~10px of an anchor handle drags
        // just that point instead of translating the whole drawing.
        let endpoint: "p1" | "p2" | "p3" | null = null;
        if (hit.tool !== "brush") {
          const anchors: Array<["p1" | "p2" | "p3", ChartPoint | undefined]> = [
            ["p1", hit.p1],
            ["p2", hit.p2],
            ["p3", hit.p3],
          ];
          let best = 10;
          for (const [key, pt] of anchors) {
            if (!pt) continue;
            const ax = toX(pt.time);
            const ay = toY(pt.price);
            if (ax == null || ay == null) continue;
            const dist = Math.hypot(ax - px, ay - py);
            if (dist < best) {
              best = dist;
              endpoint = key;
            }
          }
        }
        dragRef.current = {
          id: hit.id,
          snapshot: drawingsRef.current.map((d) => JSON.parse(JSON.stringify(d))),
          orig: JSON.parse(JSON.stringify(hit)) as Drawing,
          startClient: { x: event.clientX, y: event.clientY },
          moved: false,
          mode: endpoint ? "endpoint" : "move",
          endpoint: endpoint ?? undefined,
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
  }, [tool, textDraft, eventPoint, hitAt, commit, redraw, toX, toY]);

  const onPointerMove = useCallback((event: React.PointerEvent) => {
    const hit0 = eventPoint(event);
    const point = hit0?.point ?? null;
    if (point) hoverRef.current = point;

    const drag = dragRef.current;
    if (drag && point) {
      const dx = event.clientX - drag.startClient.x;
      const dy = event.clientY - drag.startClient.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved && drag.mode === "endpoint" && drag.endpoint) {
        // Resize: move only the grabbed anchor to the cursor's time/price.
        const key = drag.endpoint;
        const orig = drag.orig;
        const resized: Drawing = { ...orig, [key]: point };
        setState((st) => ({
          ...st,
          drawings: st.drawings.map((d) => (d.id === drag.id ? resized : d)),
        }));
        redraw();
        return;
      }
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

  /* ---------------- native pointer: brush + drag-create ---------------- */

  // The overlay canvas is pointer-events-none for draw tools so clicks reach
  // the chart (subscribeClick). Brush and press-drag creation need raw pointer
  // streams, so they listen on the chart container directly — the chart's own
  // pan/zoom is already suspended while a tool is armed.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDrawTool = (t: DrawingTool) =>
      t !== "cursor" && t !== "move" && t !== "eraser";

    const onDown = (event: PointerEvent) => {
      const t = toolRef.current;
      if (!isDrawTool(t) || event.button !== 0) return;
      const hit0 = (() => {
        try { return resolveClientPointRef.current?.(event.clientX, event.clientY) ?? null; }
        catch { return null; }
      })();
      if (!hit0) return;
      el.setPointerCapture?.(event.pointerId);
      if (t === "brush") {
        strokeRef.current = { points: [hit0.point] };
        redrawRef.current();
        return;
      }
      if (needsSecondPointTool(t)) {
        dragCreateRef.current = { start: hit0.point, current: hit0.point, moved: false, startClient: { x: event.clientX, y: event.clientY } };
      }
    };

    const onMove = (event: PointerEvent) => {
      const stroke = strokeRef.current;
      if (stroke) {
        const hit0 = (() => {
          try { return resolveClientPointRef.current?.(event.clientX, event.clientY) ?? null; }
          catch { return null; }
        })();
        if (hit0) {
          const last = stroke.points[stroke.points.length - 1];
          // Thin the stroke: keep every point but skip sub-pixel duplicates.
          if (!last || Math.abs(hit0.point.time - last.time) > 0 || Math.abs(hit0.point.price - last.price) > 0) {
            stroke.points.push(hit0.point);
            if (stroke.points.length > 600) stroke.points.splice(0, stroke.points.length - 600);
          }
          redrawRef.current();
        }
        return;
      }
      const drag = dragCreateRef.current;
      if (drag) {
        const hit0 = (() => {
          try { return resolveClientPointRef.current?.(event.clientX, event.clientY) ?? null; }
          catch { return null; }
        })();
        if (hit0) {
          drag.current = hit0.point;
          if (Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y) > 8) {
            drag.moved = true;
          }
          redrawRef.current();
        }
      }
    };

    const onUp = (event: PointerEvent) => {
      const stroke = strokeRef.current;
      if (stroke) {
        strokeRef.current = null;
        if (stroke.points.length >= 2) {
          commit([...drawingsRef.current, {
            id: uid(),
            tool: "brush",
            p1: stroke.points[0],
            points: stroke.points,
          }]);
        }
        redrawRef.current();
        return;
      }
      const drag = dragCreateRef.current;
      dragCreateRef.current = null;
      if (!drag || !drag.moved || !drag.current) return;
      const t = toolRef.current;
      if (!needsSecondPointTool(t)) return;
      suppressClickRef.current = Date.now();
      const completed: Drawing = {
        id: uid(),
        tool: t as Drawing["tool"],
        p1: drag.start,
        p2: drag.current,
      };
      commit([...drawingsRef.current, completed]);
      if (!stayRef.current) setTool("cursor");
      redrawRef.current();
      void event;
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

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
          // Stop the browser's Backspace navigation and any other default —
          // the keypress is consumed by the drawing selection.
          event.preventDefault();
          commit(drawingsRef.current.filter((d) => d.id !== selectedId));
          setSelectedId(null);
        }
        return;
      }
      if (event.key === "Escape") {
        draftRef.current = null;
        strokeRef.current = null;
        dragCreateRef.current = null;
        setSelectedId(null);
        setTool("cursor");
        redraw();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, selectedId, commit, redraw]);

  /* ---------------- drawing context menu ---------------- */

  // Right-click on a drawing opens a compact action menu anchored at the
  // cursor. Works under every tool because it listens on the chart container
  // (the overlay canvas is pointer-transparent for non-move tools).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onContext = (event: MouseEvent) => {
      if (hiddenRef.current) {
        setDrawingMenu(null);
        return;
      }
      const hit0 = resolveClientPointRef.current?.(event.clientX, event.clientY) ?? null;
      if (!hit0) {
        setDrawingMenu(null);
        return;
      }
      const hit = hitTestPixels(hit0.px, hit0.py, drawingsRef.current, toX, toY);
      if (!hit) {
        setDrawingMenu(null);
        return;
      }
      event.preventDefault();
      setSelectedId(hit.id);
      setDrawingMenu({ x: event.clientX, y: event.clientY, id: hit.id });
    };
    el.addEventListener("contextmenu", onContext);
    return () => el.removeEventListener("contextmenu", onContext);
  }, [toX, toY]);

  // Close the menu on any outside press, Escape, or scroll/resize.
  useEffect(() => {
    if (!drawingMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (drawingMenuRef.current && !drawingMenuRef.current.contains(event.target as Node)) {
        setDrawingMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawingMenu(null);
    };
    const onResize = () => setDrawingMenu(null);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [drawingMenu]);

  const timeLabel = legend ? new Date(legend.time * 1000).toLocaleString("en-US", { hour12: false }) : null;
  const drawingCount = state.drawings.length;

  return (
    <div
      ref={wrapperRef}
      className={cn(
        "flex overflow-hidden rounded-xl border border-white/[0.06] bg-[#0b0b11]",
        fullscreen && "h-dvh rounded-none border-0 bg-bg",
      )}
    >
      {/* Drawing toolbar */}
      <div className="flex w-10 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-white/[0.06] bg-[#0d0d14] py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
        <button
          type="button"
          onClick={() => setMagnet((v) => !v)}
          title="Magnet — snap anchors to OHLC"
          aria-label="Magnet mode"
          aria-pressed={magnet}
          className={cn(
            "focus-ring mt-1 grid h-8 w-8 place-items-center rounded-md transition-colors",
            magnet ? "bg-brand text-white" : "text-ink-2 hover:bg-hover hover:text-ink",
          )}
        >
          <Magnet className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setStayInMode((v) => !v)}
          title="Stay in drawing mode after each drawing"
          aria-label="Stay in drawing mode"
          aria-pressed={stayInMode}
          className={cn(
            "focus-ring grid h-8 w-8 place-items-center rounded-md transition-colors",
            stayInMode ? "bg-brand text-white" : "text-ink-2 hover:bg-hover hover:text-ink",
          )}
        >
          <Pin className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setLockDrawings((v) => !v)}
          title={lockDrawings ? "Unlock drawings" : "Lock drawings"}
          aria-label="Lock drawings"
          aria-pressed={lockDrawings}
          className={cn(
            "focus-ring grid h-8 w-8 place-items-center rounded-md transition-colors",
            lockDrawings ? "bg-brand text-white" : "text-ink-2 hover:bg-hover hover:text-ink",
          )}
        >
          <Lock className="h-4 w-4" />
        </button>
      </div>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.06] bg-[#0e0e16] px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Chart timeframe">
            {TIMEFRAMES.map((item) => (
              <button
                key={item.id}
                onClick={() => onTimeframe(item.id)}
                className={cn(
                  "focus-ring h-7 shrink-0 rounded-lg px-2 text-[11.5px] transition-colors",
                  timeframe === item.id ? "bg-white/[0.09] font-medium text-ink" : "text-ink-3 hover:bg-white/[0.04] hover:text-ink-2",
                )}
                aria-pressed={timeframe === item.id}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="ml-1.5 flex items-center gap-0.5 border-l border-white/[0.06] pl-2">
            {(["candles", "line", "area"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn("focus-ring h-6 rounded-lg px-2 text-[11px] capitalize transition-colors", mode === m ? "bg-white/[0.09] text-ink" : "text-ink-3 hover:text-ink-2")}
                aria-pressed={mode === m}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="ml-1.5 flex items-center gap-0.5 border-l border-white/[0.06] pl-2">
            <button
              onClick={() => setIndicatorsOpen((v) => !v)}
              className={cn("focus-ring h-6 rounded-lg px-2 text-[11px] transition-colors", indicatorsOpen || indicatorConfigs.some((c) => c.enabled) ? "bg-white/[0.09] text-ink" : "text-ink-3 hover:text-ink-2")}
              aria-pressed={indicatorsOpen}
            >
              Indicators
            </button>
            {marketCapRatio != null && marketCapRatio > 0 ? (
              <div className="flex items-center rounded-lg bg-white/[0.04] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setScaleTarget("price")}
                  className={cn(
                    "rounded-md px-1.5 py-0.5 transition-colors",
                    scaleTarget === "price" ? "bg-white/[0.1] font-medium text-ink" : "text-ink-3 hover:text-ink-2",
                  )}
                >
                  Price
                </button>
                <button
                  type="button"
                  onClick={() => setScaleTarget("mcap")}
                  className={cn(
                    "rounded-md px-1.5 py-0.5 transition-colors",
                    scaleTarget === "mcap" ? "bg-white/[0.1] font-medium text-ink" : "text-ink-3 hover:text-ink-2",
                  )}
                >
                  {marketCapKind === "fdv" ? "FDV" : "MCap"}
                </button>
              </div>
            ) : null}
            {([
              { key: "volume" as const, label: "Vol", active: volumeVisible, toggle: () => setVolumeVisible((v) => !v) },
              { key: "grid" as const, label: "Grid", active: gridVisible, toggle: () => setGridVisible((v) => !v) },
              { key: "log" as const, label: "Log", active: logScale, toggle: () => setLogScale((v) => !v) },
            ]).map((ctl) => (
              <button
                key={ctl.key}
                onClick={ctl.toggle}
                className={cn("focus-ring h-6 rounded-lg px-1.5 text-[10.5px] transition-colors", ctl.active ? "bg-white/[0.07] text-ink" : "text-ink-3/70 hover:text-ink-2")}
                aria-pressed={ctl.active}
                title={`${ctl.label} ${ctl.active ? "on" : "off"}`}
              >
                {ctl.label}
              </button>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className={cn("focus-ring h-6 rounded px-1.5 text-[10px]", markerFilter.buys || markerFilter.sells ? "text-ink" : "text-ink-3/60 hover:text-ink-2")}
                  aria-label="Trade marker filters"
                  title="Trade marker filters"
                >
                  Markers
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuLabel>Trade markers</DropdownMenuLabel>
                {([
                  { key: "buys" as const, label: "Buy markers" },
                  { key: "sells" as const, label: "Sell markers" },
                  { key: "largeOnly" as const, label: "Large trades only ($1k+)" },
                ]).map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    onSelect={(e) => {
                      e.preventDefault();
                      setMarkerFilter((f) => ({ ...f, [item.key]: !f[item.key] }));
                    }}
                  >
                    <span className={cn("grid h-3.5 w-3.5 place-items-center rounded-sm border", markerFilter[item.key] ? "border-brand bg-brand text-white" : "border-line-strong")}>
                      {markerFilter[item.key] ? "✓" : ""}
                    </span>
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              onClick={() => {
                const ts = chartRef.current?.timeScale();
                ts?.fitContent();
                ts?.scrollToRealTime();
              }}
              className="focus-ring h-6 rounded px-1.5 text-[10px] text-ink-3 hover:text-ink-2"
              title="Reset chart view"
            >
              Reset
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
            {(() => {
              const selectedText = state.drawings.find((d) => d.id === selectedId && d.tool === "text");
              return selectedText ? (
                <input
                  key={selectedText.id}
                  defaultValue={selectedText.text ?? ""}
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value && value !== selectedText.text) {
                      commit(drawingsRef.current.map((d) => (d.id === selectedText.id ? { ...d, text: value } : d)));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  placeholder="Edit annotation…"
                  aria-label="Edit selected annotation"
                  className="focus-ring h-6 w-44 rounded border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
                />
              ) : null;
            })()}
            <span className="num text-[10px] text-ink-3">Live OHLCV</span>
            <Button variant="ghost" size="icon-sm" onClick={() => void toggleFullscreen()} aria-label="Toggle fullscreen chart">
              {fullscreen ? <Minimize2Icon /> : <Maximize2Icon />}
            </Button>
          </div>
        </div>

        {indicatorsOpen ? (
          <div className="absolute left-2 top-11 z-40 w-64 rounded-md border border-line bg-panel p-2 shadow-xl">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-[10px] font-medium uppercase tracking-wide text-ink-3">Indicators</span>
              <button
                className="text-[10px] text-brand hover:underline"
                onClick={() => setIndicatorConfigs(defaultIndicatorConfigs().map((c) => ({ ...c, enabled: false })))}
              >
                Clear all
              </button>
            </div>
            <div className="space-y-0.5">
              {INDICATOR_DEFS.map((def) => {
                const cfg = indicatorConfigs.find((c) => c.id === def.id);
                const enabled = cfg?.enabled ?? false;
                return (
                  <div key={def.id} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-hover/60">
                    <button
                      type="button"
                      onClick={() =>
                        setIndicatorConfigs((prev) =>
                          prev.map((c) => (c.id === def.id ? { ...c, enabled: !c.enabled } : c)),
                        )
                      }
                      className={cn(
                        "flex h-4 w-4 items-center justify-center rounded border text-[9px]",
                        enabled ? "border-brand bg-brand text-white" : "border-line-strong text-transparent",
                      )}
                      aria-pressed={enabled}
                      aria-label={`Toggle ${def.label}`}
                    >
                      ✓
                    </button>
                    <span className="flex-1 text-[11px] text-ink-2" title={def.description}>{def.label}</span>
                    <span className="text-[9px] uppercase text-ink-3">{def.pane === "right" ? "price" : def.pane}</span>
                    {enabled && (def.id === "sma" || def.id === "ema" || def.id === "bollinger" || def.id === "rsi" || def.id === "volma") ? (
                      <input
                        type="number"
                        min={2}
                        max={500}
                        value={cfg?.period ?? 20}
                        onChange={(e) => {
                          const v = Math.max(2, Math.min(500, Number(e.target.value) || 20));
                          setIndicatorConfigs((prev) => prev.map((c) => (c.id === def.id ? { ...c, period: v } : c)));
                        }}
                        className="num h-5 w-12 rounded border border-line bg-elevated px-1 text-[10px] text-ink outline-none"
                        aria-label={`${def.label} period`}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="mt-1.5 border-t border-line px-1 pt-1.5 text-[9px] leading-snug text-ink-3">
              Calculated from the loaded OHLCV candles. Sub-pane indicators share the lower panes.
            </p>
          </div>
        ) : null}

        <div className="relative min-h-[440px] flex-1">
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
          {legend ? (
            <div className="pointer-events-none absolute left-2 top-1 hidden items-center gap-2 text-[10px] text-ink-3 md:flex">
              <span>O <span className="text-ink-2">{legend.open.toPrecision(5)}</span></span>
              <span>H <span className="text-up">{legend.high.toPrecision(5)}</span></span>
              <span>L <span className="text-down">{legend.low.toPrecision(5)}</span></span>
              <span>{scaleTarget === "mcap" ? (marketCapKind === "fdv" ? "FDV" : "MC") : "C"}<span className="text-ink-2">{legend.close.toPrecision(5)}</span></span>
              <span className="hidden lg:inline">{timeLabel}</span>
            </div>
          ) : null}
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
          {markerInfo ? (
            <div className="absolute bottom-3 right-3 z-30 w-56 rounded-md border border-line bg-panel/95 p-2.5 text-[11px] shadow-xl backdrop-blur">
              <div className="flex items-center justify-between">
                <span className={cn("font-medium uppercase", markerInfo.side === "buy" ? "text-up" : "text-down")}>
                  {markerInfo.side}
                </span>
                <button
                  className="text-ink-3 hover:text-ink"
                  onClick={() => setMarkerInfo(null)}
                  aria-label="Close trade details"
                >
                  ×
                </button>
              </div>
              <dl className="num mt-1.5 space-y-0.5 text-ink-2">
                {markerInfo.priceUsd != null ? <div className="flex justify-between"><dt className="text-ink-3">Price</dt><dd>${markerInfo.priceUsd.toPrecision(6)}</dd></div> : null}
                {markerInfo.volumeUsd != null ? <div className="flex justify-between"><dt className="text-ink-3">Value</dt><dd>${markerInfo.volumeUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}</dd></div> : null}
                <div className="flex justify-between"><dt className="text-ink-3">Time</dt><dd>{new Date(markerInfo.time * 1000).toLocaleTimeString("en-US", { hour12: false })}</dd></div>
                {markerInfo.wallet ? <div className="flex justify-between gap-2"><dt className="text-ink-3">Wallet</dt><dd className="truncate">{markerInfo.wallet.slice(0, 4)}…{markerInfo.wallet.slice(-4)}</dd></div> : null}
              </dl>
              {markerInfo.txHash ? (
                <div className="num mt-1 truncate text-[9px] text-ink-3" title={markerInfo.txHash}>{markerInfo.txHash}</div>
              ) : null}
            </div>
          ) : null}
          {selectedId && (tool === "cursor" || tool === "move") && !lockDrawings ? (
            <div className="absolute left-3 top-3 z-30 flex items-center gap-1 rounded-md border border-line bg-panel/95 p-1 shadow-lg backdrop-blur">
              <button
                className="focus-ring rounded px-2 py-1 text-[10px] font-medium text-down hover:bg-hover"
                onClick={() => {
                  commit(drawingsRef.current.filter((d) => d.id !== selectedId));
                  setSelectedId(null);
                }}
              >
                Delete
              </button>
              <button
                className="focus-ring rounded px-2 py-1 text-[10px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
                onClick={() => {
                  const src = drawingsRef.current.find((d) => d.id === selectedId);
                  if (!src) return;
                  const copy: Drawing = JSON.parse(JSON.stringify(src)) as Drawing;
                  copy.id = uid();
                  commit([...drawingsRef.current.filter((d) => d.id !== selectedId), copy]);
                  setSelectedId(copy.id);
                }}
              >
                Duplicate
              </button>
              <button
                className="focus-ring rounded px-2 py-1 text-[10px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
                onClick={() => {
                  const rest = drawingsRef.current.filter((d) => d.id !== selectedId);
                  const src = drawingsRef.current.find((d) => d.id === selectedId);
                  if (!src) return;
                  commit([...rest, src]);
                }}
                title="Draw on top of other drawings"
              >
                Bring to front
              </button>
            </div>
          ) : null}
          {drawingMenu
            ? (() => {
                const d = state.drawings.find((x) => x.id === drawingMenu.id);
                if (!d) return null;
                const reorder = (toEnd: boolean) => {
                  const rest = state.drawings.filter((x) => x.id !== d.id);
                  commit(toEnd ? [...rest, d] : [d, ...rest]);
                };
                const duplicate = () => {
                  const copy: Drawing = JSON.parse(JSON.stringify(d)) as Drawing;
                  copy.id = uid();
                  const idx = state.drawings.findIndex((x) => x.id === d.id);
                  const next = [...state.drawings];
                  next.splice(idx + 1, 0, copy);
                  commit(next);
                  setSelectedId(copy.id);
                };
                const toggleLock = () => {
                  commit(state.drawings.map((x) => (x.id === d.id ? { ...x, locked: !x.locked } : x)));
                };
                const remove = () => {
                  commit(state.drawings.filter((x) => x.id !== d.id));
                  setSelectedId(null);
                };
                const item =
                  "focus-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] text-ink-2 hover:bg-hover hover:text-ink";
                return (
                  <div
                    ref={drawingMenuRef}
                    role="menu"
                    aria-label="Drawing actions"
                    className="fixed z-50 w-44 rounded-md border border-line bg-panel p-1 shadow-xl"
                    style={{
                      left: Math.max(4, Math.min(drawingMenu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 190)),
                      top: Math.max(4, Math.min(drawingMenu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 190)),
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button type="button" role="menuitem" className={item} onClick={() => { duplicate(); setDrawingMenu(null); }}>
                      <Copy className="h-3.5 w-3.5" /> Duplicate
                    </button>
                    <button type="button" role="menuitem" className={item} onClick={() => { toggleLock(); setDrawingMenu(null); }}>
                      {d.locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      {d.locked ? "Unlock" : "Lock"}
                    </button>
                    <button type="button" role="menuitem" className={item} onClick={() => { reorder(true); setDrawingMenu(null); }}>
                      <ArrowUpToLine className="h-3.5 w-3.5" /> Bring to front
                    </button>
                    <button type="button" role="menuitem" className={item} onClick={() => { reorder(false); setDrawingMenu(null); }}>
                      <ArrowDownToLine className="h-3.5 w-3.5" /> Send to back
                    </button>
                    <div className="my-1 h-px bg-line" />
                    <button type="button" role="menuitem" className={cn(item, "text-down hover:text-down")} onClick={() => { remove(); setDrawingMenu(null); }}>
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                );
              })()
            : null}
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

    if (d.tool === "brush" && d.points && d.points.length > 1) {
      for (let i = 1; i < d.points.length; i++) {
        const ax = toX(d.points[i - 1].time);
        const ay = toY(d.points[i - 1].price);
        const bx = toX(d.points[i].time);
        const by = toY(d.points[i].price);
        if (ax == null || ay == null || bx == null || by == null) continue;
        if (distToSegment(px, py, ax, ay, bx, by) < 6) return d;
      }
      continue;
    }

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
      case "channel":
      case "rect":
      case "circle":
      case "measure":
      case "long":
      case "short":
      case "fib":
      case "fibext": {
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
        } else if (d.tool === "circle") {
          // Approximate: hit the ellipse outline via bounding-box distance.
          const cx = (x1 + x2) / 2;
          const cy = (y1 + y2) / 2;
          const rx = Math.max(1, Math.abs(x2 - x1) / 2);
          const ry = Math.max(1, Math.abs(y2 - y1) / 2);
          const dx = (px - cx) / rx;
          const dy = (py - cy) / ry;
          const r = Math.sqrt(dx * dx + dy * dy);
          if (Math.abs(r - 1) * Math.min(rx, ry) < 7) return d;
        } else if (d.tool === "channel") {
          if (d.p3) {
            const x3 = toX(d.p3.time);
            const y3 = toY(d.p3.price);
            if (x3 != null && y3 != null) {
              const ox = x3 - (x1 + x2) / 2;
              const oy = y3 - (y1 + y2) / 2;
              if (distToInfiniteLine(px, py, x1 + ox, y1 + oy, x2 + ox, y2 + oy) < 6) return d;
            }
          }
          if (distToInfiniteLine(px, py, x1, y1, x2, y2) < 6) return d;
        } else if (d.tool === "fib" || d.tool === "fibext") {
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


