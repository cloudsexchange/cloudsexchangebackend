"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Loader2, RefreshCw, Share2 } from "lucide-react";
import { getChain, getAsset, ASSETS, shortAddress } from "@clouds/core";
import type { CalloutView, TokenDetailView } from "@/lib/view-types";
import type { Candle, MarketTrade, Timeframe } from "@/lib/market/types";
import { SECOND_TIMEFRAMES, TIMEFRAMES, timeframeSeconds } from "@/lib/market/types";
import type { LiveToken, LiveTrade } from "@/lib/market/live";
import { api, errorMessage } from "@/lib/client";
import { liveLatencyStats, subscribeLiveBatched } from "@/lib/client/live-stream";
import type { LiveLatencyStats } from "@/lib/client/live-stream";
import { earlyBuyers, topTraders } from "@/lib/market/trade-stats";
import { useSession } from "@/components/session-provider";
import { Change, MarketCapValue, Price, TokenAvatar } from "@/components/common/format";
import { displayMarketCap } from "@/lib/market/plausible";
import { MAX_ABS_CHANGE_PCT } from "@/lib/market/sanitize";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CandleChart } from "@/components/market/candle-chart";
import { TradePanel } from "@/components/trade/trade-panel";
import { DiscoverRail } from "@/components/trade/discover-rail";
import { SecurityPanel } from "@/components/trade/security-panel";
import { GmgnResearchPanel } from "@/components/trade/gmgn-research-panel";
import { formatBps, timeAgo } from "@/components/social/callout-card";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const compact = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const trim = (formatted: string, suffix: "K" | "M" | "B") =>
    formatted.replace(/\.0(K|M|B)$/, suffix);
  if (value >= 1_000_000_000) return trim(`$${(value / 1_000_000_000).toFixed(1)}B`, "B");
  if (value >= 1_000_000) return trim(`$${(value / 1_000_000).toFixed(1)}M`, "M");
  if (value >= 1_000) return trim(`$${(value / 1_000).toFixed(1)}K`, "K");
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
};

const num = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 0 });

const safePct = (value: number | null | undefined): number | null =>
  value != null && Number.isFinite(value) && Math.abs(value) <= MAX_ABS_CHANGE_PCT ? value : null;

const TIMEFRAME_STORAGE_KEY = "clouds.chart.timeframe";

function loadTimeframe(): Timeframe {
  if (typeof window === "undefined") return "1h";
  try {
    const saved = window.localStorage.getItem(TIMEFRAME_STORAGE_KEY);
    if (saved && TIMEFRAMES.some((t) => t.id === saved)) return saved as Timeframe;
  } catch { /* storage unavailable */ }
  return "1h";
}

export function TokenTerminal({ chain, address }: { chain: string; address: string }) {
  const [timeframe, setTimeframeState] = useState<Timeframe>(loadTimeframe);
  const setTimeframe = useCallback((next: Timeframe) => {
    setTimeframeState(next);
    try { window.localStorage.setItem(TIMEFRAME_STORAGE_KEY, next); } catch { /* ignore */ }
  }, []);
  const [copied, setCopied] = useState(false);
  const [liveTick, setLiveTick] = useState<{ priceUsd: number | null; at: number } | null>(null);
  const candlesRefetchRef = useRef<(() => void) | null>(null);
  const tradesRefetchRef = useRef<(() => void) | null>(null);
  const lastCandlesRefetch = useRef(0);
  const lastTradesRefetch = useRef(0);
  const [freshTradeKeys, setFreshTradeKeys] = useState<Set<string>>(new Set());
  const [tradeFilter, setTradeFilter] = useState<"all" | "buy" | "sell">("all");
  const knownTradesRef = useRef<Set<string> | null>(null);
  const [liveTrades, setLiveTrades] = useState<LiveTrade[]>([]);
  const [liveTokenSnap, setLiveTokenSnap] = useState<LiveToken | null>(null);
  const [latency, setLatency] = useState<LiveLatencyStats | null>(null);

  const detailQuery = useQuery({
    queryKey: ["token", chain, address],
    queryFn: () => api<TokenDetailView>(`/api/v1/market/token/${chain}/${address}`),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });

  const subMinute = SECOND_TIMEFRAMES.has(timeframe);

  const poolAddress = detailQuery.data?.primaryPool?.poolAddress ?? null;

  const candlesQuery = useQuery({
    // poolAddress in the key refetches once the detail resolves it — passing
    // it to the route skips the expensive getTokenDetail lookup server-side.
    queryKey: ["candles", chain, address, timeframe, poolAddress ?? ""],
    queryFn: () =>
      api<{ candles: Candle[]; timeframe: Timeframe; pool: string | null; reason: string | null; source?: string }>(
        `/api/v1/market/token/${chain}/${address}/candles?timeframe=${timeframe}${poolAddress ? `&pool=${encodeURIComponent(poolAddress)}` : ""}`,
      ),
    enabled: detailQuery.isSuccess,
    staleTime: subMinute ? 1_500 : 4_000,
    // Keep the previous timeframe's candles on screen while the new fetch is
    // in flight — otherwise every timeframe switch blanks the chart, which
    // reads as "candles don't load".
    placeholderData: keepPreviousData,
    retry: 2,
    // Poll tightly on every timeframe — the forming candle and latest trades
    // keep moving without a page reload. SSE trade events trigger extra
    // refetches between polls, so this is only the backstop. Sub-minute
    // candles need ~1s cadence to feel live.
    refetchInterval: subMinute ? 1_000 : 4_000,
    refetchOnWindowFocus: true,
  });
  candlesRefetchRef.current = () => void candlesQuery.refetch();

  const tradesQuery = useQuery({
    queryKey: ["trades", chain, address],
    queryFn: () => api<{ trades: MarketTrade[]; pool: string | null }>(`/api/v1/market/token/${chain}/${address}/trades`),
    enabled: detailQuery.isSuccess,
    staleTime: 1_000,
    refetchInterval: 1_000,
    refetchOnWindowFocus: true,
  });
  tradesRefetchRef.current = () => void tradesQuery.refetch();

  const calloutsQuery = useQuery({
    queryKey: ["token-callouts", chain, address],
    queryFn: () =>
      api<{ callouts: CalloutView[] }>(
        `/api/v1/social/callouts?tab=latest&chain=${chain}&tokenAddress=${address}&limit=20`,
      ),
    enabled: detailQuery.isSuccess,
  });

  const { user } = useSession();
  // User's own orders filtered to this token — auth-gated endpoint.
  const ordersQuery = useQuery({
    queryKey: ["token-orders", user?.id],
    queryFn: () =>
      api<{ orders: {
        id: string; chain: string; tokenAddress: string; side: "buy" | "sell"; type: string;
        triggerPriceUsd: number; amount: string; amountKind: string; status: string;
        slippageBps: number; txHash: string | null; createdAt: string; failureReason: string | null;
      }[] }>("/api/v1/orders"),
    enabled: Boolean(user?.id),
    staleTime: 15_000,
  });
  const tokenOrders = useMemo(
    () =>
      (ordersQuery.data?.orders ?? []).filter(
        (o) => o.chain === chain && o.tokenAddress.toLowerCase() === address.toLowerCase(),
      ),
    [ordersQuery.data, chain, address],
  );

  // Live token stream: instant price ticks + throttled candle refreshes when
  // this specific token is updated by the ingestion engine. Frames arrive one
  // per event — batching keeps a busy trade tape from re-rendering per print.
  useEffect(() => {
    const key = `${chain}:${address}`.toLowerCase();
    const pendingTrades: LiveTrade[] = [];
    let tick: { priceUsd: number; at: number } | null = null;
    let wantCandles = false;
    let wantTrades = false;
    const unsubscribe = subscribeLiveBatched((frames) => {
      for (const event of frames) {
        // Chain-level swap prints arrive ahead of provider polls — prepend
        // them instantly; the polled feed reconciles duplicates by key.
        if (event.type === "trade" && event.trade) {
          const t = event.trade;
          if (`${t.chain}:${t.tokenAddress}`.toLowerCase() !== key) continue;
          pendingTrades.push(t);
          // Every real swap moves the forming candle — tick the price and
          // schedule a candle refetch instead of waiting for the next poll.
          if (t.priceUsd != null && Number.isFinite(t.priceUsd)) {
            tick = { priceUsd: t.priceUsd, at: Date.now() };
          }
          wantCandles = true;
          wantTrades = true;
          continue;
        }
        if (event.type !== "upsert" || !event.token) continue;
        const t = event.token;
        if (`${t.chain}:${t.tokenAddress}`.toLowerCase() !== key) continue;
        setLiveTokenSnap(t);
        if (t.priceUsd != null && Number.isFinite(t.priceUsd)) {
          tick = { priceUsd: t.priceUsd, at: Date.now() };
        }
        wantCandles = true;
        wantTrades = true;
      }
      if (pendingTrades.length > 0) {
        const batch = pendingTrades.splice(0);
        setLiveTrades((prev) => {
          const seen = new Set<string>();
          const merged: LiveTrade[] = [];
          // Newest first; dedupe on txHash+side across batch and polled feed.
          for (const t of [...batch].reverse()) {
            const k = `${t.txHash}:${t.side}`;
            if (seen.has(k)) continue;
            seen.add(k);
            merged.push(t);
          }
          for (const p of prev) {
            const k = `${p.txHash}:${p.side}`;
            if (seen.has(k)) continue;
            seen.add(k);
            merged.push(p);
          }
          return merged.slice(0, 50);
        });
      }
      if (tick) setLiveTick(tick);
      const now = Date.now();
      if (wantCandles && now - lastCandlesRefetch.current > 1_200) {
        lastCandlesRefetch.current = now;
        candlesRefetchRef.current?.();
      }
      if (wantTrades && now - lastTradesRefetch.current > 800) {
        lastTradesRefetch.current = now;
        tradesRefetchRef.current?.();
      }
    });
    return unsubscribe;
  }, [chain, address]);

  // Reset streamed prints when navigating between tokens.
  useEffect(() => {
    setLiveTrades([]);
    setLiveTokenSnap(null);
  }, [chain, address]);

  // Refresh the rolling SSE latency readout (browser receipt vs event time).
  useEffect(() => {
    const tick = () => setLatency(liveLatencyStats());
    tick();
    const id = window.setInterval(tick, 5_000);
    return () => window.clearInterval(id);
  }, []);

  const detail = detailQuery.data;
  const chainDef = getChain(chain);

  useEffect(() => {
    if (detail) document.title = `${detail.token.symbol} · ${detail.chain.name} · Clouds`;
  }, [detail]);

  const copyContract = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      toast.success("Contract address copied");
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      toast.error("Could not copy the address.");
    }
  };

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Token link copied");
    } catch {
      toast.error("Could not copy the link.");
    }
  };

  const primaryPool = detail?.primaryPool ?? null;
  const buyRatio = useMemo(() => {
    if (!primaryPool) return null;
    const total = primaryPool.txns.h24.buys + primaryPool.txns.h24.sells;
    return total > 0 ? Math.round((primaryPool.txns.h24.buys / total) * 100) : null;
  }, [primaryPool]);

  // These hooks MUST stay above the early returns below — calling them only
  // after data loads changes the hook count between renders (React #310).
  const intervalSec = timeframeSeconds(timeframe);

  // Patch the still-forming candle's close with the live tick so the chart
  // moves between provider polls. Verified candles are never touched.
  const chartCandles = useMemo(() => {
    const list = candlesQuery.data?.candles ?? [];
    if (!liveTick?.priceUsd || list.length === 0 || !intervalSec) return list;
    const last = list[list.length - 1];
    const currentBucket = Math.floor(Date.now() / 1000 / intervalSec) * intervalSec;
    if (last.time !== currentBucket) return list;
    const patched: Candle = {
      ...last,
      close: liveTick.priceUsd,
      high: Math.max(last.high, liveTick.priceUsd),
      low: Math.min(last.low, liveTick.priceUsd),
    };
    return [...list.slice(0, -1), patched];
  }, [candlesQuery.data, liveTick, intervalSec]);

  // Trades: merge SSE chain prints with the polled provider feed, dedupe,
  // newest on top so fresh swaps flow in live without a refresh.
  const trades = useMemo(() => {
    const seen = new Set<string>();
    const streamed: MarketTrade[] = liveTrades.map((t) => ({
      txHash: t.txHash,
      side: t.side,
      volumeUsd: t.volumeUsd,
      priceUsd: t.priceUsd,
      baseAmount: t.baseAmount,
      quoteAmount: t.quoteAmount,
      wallet: t.wallet,
      timestamp: t.timestamp,
      block: null,
    }));
    return [...streamed, ...(tradesQuery.data?.trades ?? [])]
      .filter((trade) => {
        const key = `${trade.txHash}:${trade.timestamp}:${trade.side}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 80);
  }, [tradesQuery.data, liveTrades]);

  // Flag trade rows that arrived after the first render so they animate in.
  useEffect(() => {
    const keys = new Set(trades.map((t) => `${t.txHash}:${t.timestamp}:${t.side}`));
    const prev = knownTradesRef.current;
    if (prev) {
      const fresh = new Set([...keys].filter((k) => !prev.has(k)));
      if (fresh.size > 0) setFreshTradeKeys(fresh);
    }
    knownTradesRef.current = keys;
  }, [trades]);

  // Wallet aggregates over the visible trade window (polled feed + SSE prints).
  const traderStats = useMemo(() => topTraders(trades, 20), [trades]);
  const earlyBuyerStats = useMemo(() => earlyBuyers(trades, 20), [trades]);
  const visibleTrades = useMemo(
    () => (tradeFilter === "all" ? trades : trades.filter((t) => t.side === tradeFilter)),
    [trades, tradeFilter],
  );

  // Instant token identity: try the local registry first so the symbol/name
  // render without waiting for the detail API. Falls back to the short address.
  const instantToken = useMemo(() => {
    const asset = getAsset(address); // address may be a symbol for known tokens
    if (asset) return { symbol: asset.symbol, name: asset.name, imageUrl: asset.imageUrl };
    // Try matching by contract address across all chains
    for (const def of ASSETS) {
      const entry = def.chains.find((t) => t.address && t.address.toLowerCase() === address.toLowerCase());
      if (entry) return { symbol: def.symbol, name: def.name, imageUrl: entry.imageUrl ?? def.imageUrl };
    }
    return { symbol: shortAddress(address, 6, 6), name: chainDef?.name ?? chain, imageUrl: null };
  }, [address, chainDef]);

  if (detailQuery.isLoading) {
    return (
      <div className="grid gap-2.5 lg:grid-cols-[285px_minmax(0,1fr)_305px] xl:grid-cols-[305px_minmax(0,1fr)_316px]">
        <div className="hidden h-[calc(100dvh-108px)] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15] lg:block" />
        <div className="space-y-2.5">
          <div className="h-14 animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
          <div className="h-[440px] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
          <div className="h-[240px] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
        </div>
        <div className="h-[calc(100dvh-108px)] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
      </div>
    );
  }

  if (detailQuery.error || !detail) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-[18px] font-semibold">Token unavailable</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
          {errorMessage(detailQuery.error)}
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
          {chainDef?.name ?? chain} · {shortAddress(address, 8, 8)}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" className="rounded-xl" onClick={() => void detailQuery.refetch()}>Retry</Button>
          <Button asChild className="rounded-xl"><Link href="/discover">Find another token</Link></Button>
        </div>
      </div>
    );
  }

  const { token } = detail;
  const explorer = detail.chain.explorer;

  // Token identity renders instantly from the local registry, then updates
  // with detail data once the API resolves.
  const symbol = token?.symbol ?? instantToken.symbol;
  const name = token?.name ?? instantToken.name;
  const tokenImageUrl = token?.imageUrl ?? instantToken.imageUrl;

  // Instant price: prefer the freshest live tick, fall back to the last poll.
  const displayPrice = liveTick?.priceUsd ?? token.priceUsd;
  // Canonical valuation: circulating market cap when coherent, otherwise the
  // FDV estimate — carried with its kind so header and chart axis label it
  // honestly (~$… FDV) instead of presenting FDV as verified market cap.
  const capSource = displayMarketCap(
    liveTokenSnap?.marketCapUsd ?? token?.marketCapUsd ?? null,
    liveTokenSnap?.fdvUsd ?? token?.fdvUsd ?? null,
  );
  const headerMarketCap = capSource?.value ?? null;
  const capKind = capSource?.kind ?? "marketcap";
  const ratioMarketCap = headerMarketCap;

  return (
    <div className="grid gap-2.5 lg:grid-cols-[285px_minmax(0,1fr)_305px] xl:grid-cols-[305px_minmax(0,1fr)_316px]">
      {/* Column 1: Left Token Sidebar */}
      <DiscoverRail chain={chain} address={address} />

      {/* Column 2: Center Token Header + Main Chart + Tabbed Analytics */}
      <div className="flex min-w-0 flex-col gap-2.5">
        {/* Compact horizontal token header — identity left, dense metric strip right */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-line bg-panel px-3 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <TokenAvatar symbol={symbol} imageUrl={tokenImageUrl} address={token?.address ?? address} chain={chain} size={32} priority />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-[14px] font-semibold leading-tight text-ink">{symbol}</h1>
                <span className="truncate text-[11.5px] text-ink-3">{name}</span>
                <span className="rounded-md border border-line bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-ink-2">
                  {detail.chain.shortName}
                </span>
                <span
                  className="inline-flex items-center gap-1 text-[10px] text-ink-3"
                  title={
                    latency && latency.samples > 0 && latency.p50Ms != null
                      ? `Live · feed p50 ${Math.round(latency.p50Ms)}ms`
                      : "Live market feed"
                  }
                >
                  {detailQuery.isFetching ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin text-brand-bright" />
                  ) : (
                    <span className="live-dot h-1.5 w-1.5 rounded-full bg-up" />
                  )}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3">
                {primaryPool?.createdAt ? (
                  <span className="num text-ink-3">{timeAgo(primaryPool.createdAt)}</span>
                ) : null}
                <button
                  onClick={() => void copyContract()}
                  className="num inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-ink-2 transition-colors hover:bg-white/[0.08]"
                >
                  {shortAddress(address, 5, 4)}
                  {copied ? <Check className="h-2.5 w-2.5 text-up" /> : <Copy className="h-2.5 w-2.5" />}
                </button>
                {explorer ? (
                  <a
                    href={`${explorer.address}${address}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-0.5 rounded-md p-0.5 text-ink-3 transition-colors hover:text-ink"
                    title={explorer.name}
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                <button
                  onClick={() => void share()}
                  className="inline-flex items-center gap-0.5 rounded-md p-0.5 text-ink-3 transition-colors hover:text-ink"
                  title="Copy link"
                >
                  <Share2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Dense metric strip — Market cap primary, then the rest, hairline-separated */}
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {[
              {
                label: "Market cap",
                value: (
                  <MarketCapValue
                    marketCapUsd={liveTokenSnap?.marketCapUsd ?? token?.marketCapUsd ?? null}
                    fdvUsd={liveTokenSnap?.fdvUsd ?? token?.fdvUsd ?? null}
                  />
                ),
                primary: true,
              },
              { label: "Price", value: <Price value={displayPrice} />, primary: false },
              { label: "24h change", value: <Change value={safePct(primaryPool?.change.h24)} digits={2} />, primary: false },
              { label: "24h volume", value: compact(token.volume24hUsd), primary: false },
              { label: "Liquidity", value: compact(token.liquidityUsd), primary: false },
              { label: "Holders", value: num(detail.security.holderCount), primary: false },
              {
                label: "Risk",
                value: detail.security.risk
                  ? `${detail.security.risk.score}/100`
                  : detail.security.lpLockedBps != null
                    ? `${(detail.security.lpLockedBps / 100).toFixed(0)}% LP`
                    : "—",
                primary: false,
              },
            ].map((stat, index) => (
              <div
                key={stat.label}
                className={cn("flex flex-col items-end border-l pl-3.5", index === 0 && "border-l-0 pl-0")}
              >
                <span className="text-[8.5px] font-medium uppercase leading-none tracking-[0.06em] text-ink-3">
                  {stat.label}
                </span>
                <span
                  className={cn(
                    "num mt-1 text-[12px] font-semibold leading-none",
                    stat.primary ? "text-ink" : "text-ink-2",
                  )}
                >
                  {stat.value}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Main Chart */}
        <CandleChart
          candles={chartCandles}
          timeframe={timeframe}
          onTimeframe={setTimeframe}
          loading={candlesQuery.isLoading}
          error={candlesQuery.error ? errorMessage(candlesQuery.error) : null}
          emptyReason={candlesQuery.data?.reason ?? null}
          storageKey={`chart:${chain}:${address}`}
          intervalSeconds={intervalSec}
          marketCapRatio={
            ratioMarketCap != null && displayPrice != null && displayPrice > 0
              ? ratioMarketCap / displayPrice
              : null
          }
          marketCapKind={capKind}
          tradeMarkers={trades
            .filter((t) => t.priceUsd != null)
            .map((t) => ({
              time: Math.floor(new Date(t.timestamp).getTime() / 1000),
              side: t.side,
              volumeUsd: t.volumeUsd,
              priceUsd: t.priceUsd,
              txHash: t.txHash,
              wallet: t.wallet,
            }))}
        />

        {/* Chart Lower Section: Compact Tabbed Market Information */}
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
            <Tabs defaultValue="trades">
              <div className="flex items-center justify-between gap-2 border-b border-line px-2">
                <TabsList className="h-9 shrink-0 overflow-x-auto bg-transparent p-0">
                  <TabsTrigger value="trades" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Trades</TabsTrigger>
                  <TabsTrigger value="traders" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Top Traders</TabsTrigger>
                  <TabsTrigger value="early" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Early Buyers</TabsTrigger>
                  <TabsTrigger value="holders" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Holders</TabsTrigger>
                  <TabsTrigger value="orders" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Orders</TabsTrigger>
                  <TabsTrigger value="callouts" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Callouts</TabsTrigger>
                  <TabsTrigger value="pools" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Pools ({detail.pools.length})</TabsTrigger>
                  <TabsTrigger value="info" className="h-9 shrink-0 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Info</TabsTrigger>
                </TabsList>
                <div className="flex items-center gap-1">
                  {(["all", "buy", "sell"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setTradeFilter(f)}
                      className={cn(
                        "focus-ring h-6 rounded px-1.5 text-[10px] capitalize",
                        tradeFilter === f ? "bg-hover text-ink" : "text-ink-3 hover:text-ink-2",
                      )}
                      aria-pressed={tradeFilter === f}
                    >
                      {f === "all" ? "All" : f === "buy" ? "Buys" : "Sells"}
                    </button>
                  ))}
                  <Button variant="ghost" size="icon-sm" onClick={() => void tradesQuery.refetch()} aria-label="Refresh trades">
                    <RefreshCw className={cn("h-3 w-3", tradesQuery.isFetching && "animate-spin")} />
                  </Button>
                </div>
              </div>

              <TabsContent value="trades" className="m-0">
                <div className="max-h-[360px] overflow-y-auto">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th className="pl-3">Side</th>
                        <th className="text-right">Price</th>
                        <th className="text-right">Amount</th>
                        <th className="text-right">Value</th>
                        <th>Wallet</th>
                        <th className="text-right">Time</th>
                        <th className="pr-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {tradesQuery.isLoading ? (
                        <tr><td colSpan={7} className="px-3 py-8 text-center text-[12px] text-ink-3">Loading live trades…</td></tr>
                      ) : null}
                      {tradesQuery.error ? (
                        <tr><td colSpan={7} className="px-3 py-8 text-center text-[12px] text-down">{errorMessage(tradesQuery.error)}</td></tr>
                      ) : null}
                      {!tradesQuery.isLoading && !tradesQuery.error && (tradesQuery.data?.trades.length ?? 0) === 0 ? (
                        <tr><td colSpan={7} className="px-3 py-8 text-center text-[12px] text-ink-3">No recent trades were returned for this pool.</td></tr>
                      ) : null}
                      {!tradesQuery.isLoading && !tradesQuery.error && (tradesQuery.data?.trades.length ?? 0) > 0 && visibleTrades.length === 0 ? (
                        <tr><td colSpan={7} className="px-3 py-8 text-center text-[12px] text-ink-3">No {tradeFilter === "buy" ? "buy" : "sell"} trades in the current window.</td></tr>
                      ) : null}
                      {visibleTrades.map((trade) => {
                        const tradeKey = `${trade.txHash}:${trade.timestamp}:${trade.side}`;
                        return (
                        <tr key={tradeKey} className={freshTradeKeys.has(tradeKey) ? "feed-enter" : undefined}>
                          <td className={cn("pl-3 text-[11px] font-medium uppercase", trade.side === "buy" ? "text-up" : "text-down")}>{trade.side}</td>
                          <td className="text-right text-[11px]"><Price value={trade.priceUsd} /></td>
                          <td className="num text-right text-[11px] text-ink-2">
                            {trade.baseAmount != null ? `${trade.baseAmount.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${token.symbol}` : "—"}
                          </td>
                          <td className="num text-right text-[11px] text-ink-2">{compact(trade.volumeUsd)}</td>
                          <td className="num text-[11px] text-ink-3">
                            {trade.wallet ? (
                              explorer ? (
                                <a
                                  href={`${explorer.address}${trade.wallet}`}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  className="hover:text-ink-2 hover:underline"
                                  title={trade.wallet}
                                >
                                  {shortAddress(trade.wallet, 4, 4)}
                                </a>
                              ) : (
                                shortAddress(trade.wallet, 4, 4)
                              )
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="num text-right text-[10px] text-ink-3" suppressHydrationWarning>{timeAgo(trade.timestamp)}</td>
                          <td className="pr-3 text-right">
                            {explorer ? (
                              <a href={`${explorer.tx}${trade.txHash}`} target="_blank" rel="noreferrer noopener" aria-label="Open transaction" className="text-ink-3 hover:text-ink-2">
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : null}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              <TabsContent value="holders" className="m-0">
                {!detail.security.available ? (
                  <p className="p-3 text-[12px] text-ink-3">
                    Holder data is unavailable — the security provider did not return a report for this token ({detail.security.reason ?? "no reason given"}).
                  </p>
                ) : detail.security.holders.length === 0 ? (
                  <p className="p-3 text-[12px] text-ink-3">No holder distribution was returned by the security provider.</p>
                ) : (
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="dt">
                      <thead>
                        <tr>
                          <th className="pl-3">#</th>
                          <th>Wallet</th>
                          <th className="text-right">Balance</th>
                          <th className="pr-3 text-right">Tags</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.security.holders.slice(0, 50).map((holder, index) => (
                          <tr key={holder.address}>
                            <td className="num pl-3 text-[11px] text-ink-3">{index + 1}</td>
                            <td className="num text-[11px] text-ink-2">
                              {shortAddress(holder.address, 6, 4)}
                              {holder.isContract ? <span className="ml-1 text-[9px] text-ink-3">contract</span> : null}
                            </td>
                            <td className="num text-right text-[11px]">{(holder.percentBps / 100).toFixed(2)}%</td>
                            <td className="pr-3 text-right text-[10px] text-ink-3">
                              {[holder.tag, holder.isLocked ? "locked" : null].filter(Boolean).join(" · ") || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {explorer ? (
                      <div className="border-t border-line px-3 py-2 text-[10px] text-ink-3">
                        Source: {detail.security.provider ?? (detail.security.sources.length > 0 ? detail.security.sources.join(", ") : "security provider")} · fetched {timeAgo(detail.security.fetchedAt)}
                      </div>
                    ) : null}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="orders" className="m-0">
                {!user ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-[12px] text-ink-3">
                    Sign in to view your orders for this token.
                    <Link href={`/trade/${chain}/${address}`} className="text-brand hover:underline">Open trade panel</Link>
                  </div>
                ) : ordersQuery.isLoading ? (
                  <p className="p-3 text-[12px] text-ink-3">Loading orders…</p>
                ) : ordersQuery.error ? (
                  <p className="p-3 text-[12px] text-down">{errorMessage(ordersQuery.error)}</p>
                ) : tokenOrders.length === 0 ? (
                  <p className="p-3 text-[12px] text-ink-3">No orders for this token. Create one from the trade panel.</p>
                ) : (
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="dt">
                      <thead>
                        <tr>
                          <th className="pl-3">Side</th>
                          <th>Type</th>
                          <th className="text-right">Trigger</th>
                          <th className="text-right">Amount</th>
                          <th>Status</th>
                          <th className="pr-3 text-right">Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tokenOrders.map((order) => (
                          <tr key={order.id}>
                            <td className={cn("pl-3 text-[11px] font-medium uppercase", order.side === "buy" ? "text-up" : "text-down")}>{order.side}</td>
                            <td className="text-[11px] text-ink-2">{order.type.replace(/_/g, " ")}</td>
                            <td className="num text-right text-[11px]"><Price value={order.triggerPriceUsd} /></td>
                            <td className="num text-right text-[11px] text-ink-2">
                              {order.amountKind === "usd" ? `$${Number(order.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : order.amount}
                            </td>
                            <td className="text-[11px]">
                              <span className={cn(
                                order.status === "active" ? "text-up" : order.status === "filled" ? "text-brand" : order.status === "cancelled" ? "text-ink-3" : "text-down",
                              )}>
                                {order.status}
                              </span>
                              {order.failureReason ? <span className="ml-1 text-[9px] text-ink-3" title={order.failureReason}>!</span> : null}
                            </td>
                            <td className="num pr-3 text-right text-[10px] text-ink-3" suppressHydrationWarning>{timeAgo(order.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="traders" className="m-0">
                <p className="border-b border-line px-3 py-1.5 text-[10px] text-ink-3">
                  Aggregated from the {trades.length} most recent trades in view — not a full-history leaderboard.
                </p>
                {traderStats.length === 0 ? (
                  <p className="p-3 text-[12px] text-ink-3">No wallet-attributed trades in the current window.</p>
                ) : (
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="dt">
                      <thead>
                        <tr>
                          <th className="pl-3">#</th>
                          <th>Wallet</th>
                          <th className="text-right">Buys</th>
                          <th className="text-right">Sells</th>
                          <th className="text-right">Volume</th>
                          <th className="pr-3 text-right">Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {traderStats.map((stat, index) => (
                          <tr key={stat.wallet}>
                            <td className="num pl-3 text-[11px] text-ink-3">{index + 1}</td>
                            <td className="num text-[11px] text-ink-2">
                              {shortAddress(stat.wallet, 6, 4)}
                              {explorer ? (
                                <a href={`${explorer.address}${stat.wallet}`} target="_blank" rel="noreferrer noopener" className="ml-1 text-ink-3 hover:text-ink-2" aria-label="Open wallet">
                                  <ExternalLink className="inline h-3 w-3" />
                                </a>
                              ) : null}
                            </td>
                            <td className="num text-right text-[11px] text-up">{stat.buys}</td>
                            <td className="num text-right text-[11px] text-down">{stat.sells}</td>
                            <td className="num text-right text-[11px]">{compact(stat.volumeUsd)}</td>
                            <td className={cn("num pr-3 text-right text-[11px]", stat.netUsd >= 0 ? "text-up" : "text-down")}>
                              {stat.netUsd >= 0 ? "+" : "−"}{compact(Math.abs(stat.netUsd))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="early" className="m-0">
                <p className="border-b border-line px-3 py-1.5 text-[10px] text-ink-3">
                  Earliest observed buys within the loaded trade window — true first buyers require full indexer history.
                </p>
                {earlyBuyerStats.length === 0 ? (
                  <p className="p-3 text-[12px] text-ink-3">No buys with wallet attribution in the current window.</p>
                ) : (
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="dt">
                      <thead>
                        <tr>
                          <th className="pl-3">#</th>
                          <th>Wallet</th>
                          <th className="text-right">First buy</th>
                          <th className="text-right">Buys</th>
                          <th className="pr-3 text-right">Volume</th>
                        </tr>
                      </thead>
                      <tbody>
                        {earlyBuyerStats.map((buyer, index) => (
                          <tr key={buyer.wallet}>
                            <td className="num pl-3 text-[11px] text-ink-3">{index + 1}</td>
                            <td className="num text-[11px] text-ink-2">
                              {shortAddress(buyer.wallet, 6, 4)}
                              {explorer ? (
                                <a href={`${explorer.address}${buyer.wallet}`} target="_blank" rel="noreferrer noopener" className="ml-1 text-ink-3 hover:text-ink-2" aria-label="Open wallet">
                                  <ExternalLink className="inline h-3 w-3" />
                                </a>
                              ) : null}
                            </td>
                            <td className="num text-right text-[11px] text-ink-3" suppressHydrationWarning>{timeAgo(buyer.firstBuyAt)}</td>
                            <td className="num text-right text-[11px]">{buyer.buys}</td>
                            <td className="num pr-3 text-right text-[11px]">{compact(buyer.volumeUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="callouts" className="m-0">
                {calloutsQuery.isLoading ? (
                  <div className="space-y-2 p-3">{Array.from({ length: 3 }).map((_, index) => <div key={index} className="h-12 animate-pulse rounded bg-elevated" />)}</div>
                ) : calloutsQuery.error ? (
                  <p className="p-3 text-[12px] text-down">{errorMessage(calloutsQuery.error)}</p>
                ) : (calloutsQuery.data?.callouts.length ?? 0) === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-[12px] text-ink-3">
                    No public callout has been published for this token yet.
                    <Button asChild size="sm" variant="outline" className="h-7 text-[11px]"><Link href={`/social?token=${chain}:${address}`}>Publish the first callout</Link></Button>
                  </div>
                ) : (
                  <div>
                    <ul className="max-h-[340px] divide-y divide-line overflow-y-auto">
                      {calloutsQuery.data?.callouts.map((callout) => (
                        <li key={callout.id}>
                          <Link href={`/social/${callout.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-hover/50">
                            <span className={cn("text-[10px] font-medium uppercase", callout.direction === "bullish" ? "text-up" : callout.direction === "bearish" ? "text-down" : "text-ink-3")}>{callout.direction}</span>
                            <span className="text-[12px] font-medium text-ink">@{callout.author.username}</span>
                            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-3">{callout.thesis}</span>
                            <span className="num text-[10px] text-ink-3" suppressHydrationWarning>{timeAgo(callout.createdAt)}</span>
                            <span className={cn("num text-[11px]", (callout.performance.returnBps ?? 0) > 0 ? "text-up" : (callout.performance.returnBps ?? 0) < 0 ? "text-down" : "text-ink-3")}>{formatBps(callout.performance.returnBps)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <div className="border-t border-line px-3 py-2 text-right">
                      <Button asChild variant="ghost" size="sm" className="h-7 text-[11px]"><Link href={`/social?token=${chain}:${address}`}>Open in Social</Link></Button>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="pools" className="m-0">
                <div className="overflow-x-auto">
                  <table className="dt min-w-[620px]">
                    <thead>
                      <tr>
                        <th className="pl-3">DEX / pool</th>
                        <th className="text-right">Liquidity</th>
                        <th className="text-right">24h volume</th>
                        <th className="text-right">24h change</th>
                        <th className="pr-3">Pair</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.pools.map((pool) => (
                        <tr key={pool.poolAddress}>
                          <td className="pl-3">
                            <div className="text-[12px] font-medium">{pool.dex}</div>
                            <div className="num text-[10px] text-ink-3">{shortAddress(pool.poolAddress, 6, 5)}</div>
                          </td>
                          <td className="num text-right text-[11px]">{compact(pool.liquidityUsd)}</td>
                          <td className="num text-right text-[11px]">{compact(pool.volume.h24)}</td>
                          <td className="text-right"><Change value={pool.change.h24} /></td>
                          <td className="pr-3 text-[11px] text-ink-2">{pool.baseToken.symbol}/{pool.quoteToken.symbol}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              <TabsContent value="info" className="m-0">
                <dl className="grid gap-x-6 gap-y-2 p-3 text-[12px] sm:grid-cols-2">
                  <Info label="Contract" value={address} mono />
                  <Info label="Chain" value={`${detail.chain.name} (${detail.chain.family})`} />
                  <Info label="Decimals" value={token.decimals == null ? "Unavailable" : String(token.decimals)} />
                  <Info label="Primary pool" value={primaryPool?.poolAddress ?? "No pool"} mono />
                  <Info label="DEX" value={primaryPool?.dex ?? "—"} />
                  <Info label="Pool created" value={primaryPool?.createdAt ? new Date(primaryPool.createdAt).toLocaleString("en-US") : "Unavailable"} />
                  <Info label="Price source" value={detail.source || "Unavailable"} />
                  <Info label="Swap provider" value={detail.chain.swapProvider ?? "Not available on this chain"} />
                  <Info label="Socials" value={detail.socials.length > 0 ? `${detail.socials.length} linked account(s)` : "None found"} />
                  <Info label="Websites" value={detail.websites.length > 0 ? `${detail.websites.length} linked site(s)` : "None found"} />
                </dl>
                {detail.socials.length > 0 || detail.websites.length > 0 ? (
                  <div className="flex flex-wrap gap-2 border-t border-line px-3 py-2">
                    {detail.websites.map((site) => (
                      <a key={site.url} href={site.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-1 text-[10px] text-ink-2 hover:border-line-strong">
                        {site.label ?? "Website"} <ExternalLink className="h-3 w-3" />
                      </a>
                    ))}
                    {detail.socials.map((social) => (
                      <a key={social.url} href={social.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-1 text-[10px] text-ink-2 hover:border-line-strong">
                        {social.type} <ExternalLink className="h-3 w-3" />
                      </a>
                    ))}
                  </div>
                ) : null}
                {detail.description ? (
                  <p className="border-t border-line p-3 text-[12px] leading-relaxed text-ink-2">{detail.description}</p>
                ) : null}
              </TabsContent>
            </Tabs>
          </div>
        </div>

        {/* Column 3: Right Trading Panel + Token Info + Positions */}
        <aside className="min-w-0 space-y-2.5 lg:sticky lg:top-[68px] lg:max-h-[calc(100dvh-108px)] lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TradePanel detail={detail} />
          <SecurityPanel security={detail.security} />
          <GmgnResearchPanel chain={chain} address={address} />
        </aside>
      </div>
  );
}

function Info({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line/60 pb-1.5">
      <dt className="text-ink-3">{label}</dt>
      <dd className={cn("break-all text-right text-ink-2", mono && "num text-[11px]")}>{value}</dd>
    </div>
  );
}
