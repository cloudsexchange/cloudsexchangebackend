"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { subscribeLiveBatched } from "@/lib/client/live-stream";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Pause,
  Play,
  Radio,
  Rocket,
  Search,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import { getChain } from "@clouds/core";
import { api } from "@/lib/client";
import { sparklinePoints, useTokenSparklines } from "@/lib/client/sparklines";
import type { LiveToken } from "@/lib/market/live";
import { displayMarketCap } from "@/lib/market/plausible";
import { TokenAvatar, Price, Change, MarketCapValue } from "@/components/common/format";
import { Sparkline } from "@/components/common/sparkline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface LiveSnapshot {
  view: string;
  tokens: LiveToken[];
  providers: { name: string; configured: boolean; status: string; lastEventAt: string | null; detail?: string }[];
  fetchedAt: string;
}

type SortKey = "newest" | "volume" | "liquidity" | "marketCap" | "change5m" | "change15m" | "change30m" | "change1h" | "change6h" | "change24h" | "txns" | "buys" | "holders";
type AgeFilter = "all" | "5m" | "1h" | "6h" | "24h";

const compact = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

function preciseAge(iso: string | null, now: number) {
  if (!iso) return "—";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 60_000) return `${Math.max(1, Math.floor(ms / 1000))}s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function trendDirection(points: number[] | undefined): boolean | null {
  if (!points || points.length < 2) return null;
  return points[points.length - 1] >= points[0];
}

const AGE_FILTERS: { id: AgeFilter; label: string; ms: number | null }[] = [
  { id: "all", label: "All ages", ms: null },
  { id: "5m", label: "< 5m", ms: 5 * 60_000 },
  { id: "1h", label: "< 1h", ms: 3600_000 },
  { id: "6h", label: "< 6h", ms: 6 * 3600_000 },
  { id: "24h", label: "< 24h", ms: 24 * 3600_000 },
];

function sortValue(t: LiveToken, key: SortKey): number {
  switch (key) {
    case "volume": return t.volume.h24 ?? t.volume.h1 ?? -Infinity;
    case "liquidity": return t.liquidityUsd ?? -Infinity;
    case "marketCap": return displayMarketCap(t.marketCapUsd, t.fdvUsd)?.value ?? -Infinity;
    case "change5m": return t.change.m5 ?? -Infinity;
    case "change15m": return t.change.m15 ?? -Infinity;
    case "change30m": return t.change.m30 ?? -Infinity;
    case "change1h": return t.change.h1 ?? -Infinity;
    case "change6h": return t.change.h6 ?? -Infinity;
    case "change24h": return t.change.h24 ?? -Infinity;
    case "txns": return t.txns.h24.buys + t.txns.h24.sells;
    case "buys": return t.txns.h24.buys;
    case "holders": return t.holders ?? -Infinity;
    case "newest":
    default: return new Date(t.discoveredAt || t.createdAt || 0).getTime();
  }
}

function FeedRow({ token, rank, now, fresh, sparkline }: { token: LiveToken; rank: number; now: number; fresh: boolean; sparkline: number[] }) {
  const chain = getChain(token.chain);
  const txns = token.txns.h24;
  const totalTxns = txns.buys + txns.sells;
  const ageMs = token.discoveredAt ? now - new Date(token.discoveredAt).getTime() : Infinity;
  const isNew = fresh || (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 20_000);

  return (
    <div
      className={cn(
        "group flex items-center gap-3 border-b border-line/60 px-3 py-2.5 transition-colors hover:bg-hover/50",
        isNew && "feed-enter",
      )}
    >
      <span className="num w-7 shrink-0 text-[11px] text-ink-3">{rank}</span>
      <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={36} />
      <div className="min-w-0 flex-1 basis-0">
        <div className="flex items-center gap-1.5">
          <Link
            href={`/trade/${token.chain}/${token.tokenAddress}`}
            className="truncate text-[13px] font-semibold text-ink hover:text-brand-bright"
          >
            {token.symbol}
          </Link>
          {token.boosted ? (
            <span className="rounded bg-brand/15 px-1 text-[9px] font-medium uppercase text-brand-bright">boost</span>
          ) : null}
          {token.launchpad ? (
            <span className="hidden items-center gap-0.5 rounded border border-line px-1 text-[9px] uppercase text-ink-3 sm:inline-flex">
              <Rocket className="h-2.5 w-2.5" /> {token.launchpad}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-3">
          <span className="max-w-[140px] truncate">{token.name}</span>
          <span className="rounded border border-line px-1 text-[9px] uppercase leading-4 text-ink-3">
            {chain?.shortName ?? token.chain}
          </span>
          {token.dex ? <span className="max-w-[80px] truncate">{token.dex}</span> : null}
        </div>
      </div>

      <div className="hidden w-16 shrink-0 text-right lg:block">
        <div className="num text-[12px] font-medium text-ink"><Price value={token.priceUsd} /></div>
        <div className="text-[10px] text-ink-3">{preciseAge(token.createdAt ?? token.discoveredAt, now)} old</div>
      </div>
      <div className="hidden w-20 shrink-0 text-right md:block">
        <div className="num text-[12px] text-ink-2">
          <MarketCapValue marketCapUsd={token.marketCapUsd} fdvUsd={token.fdvUsd} />
        </div>
        <div className="text-[10px] text-ink-3">mcap</div>
      </div>
      <div className="hidden w-20 shrink-0 text-right md:block">
        <div className="num text-[12px] text-ink-2">{compact(token.liquidityUsd)}</div>
        <div className="text-[10px] text-ink-3">liq</div>
      </div>
      <div className="hidden w-24 shrink-0 text-right sm:block">
        <div className="num text-[12px] text-ink-2">{compact(token.volume.h24 ?? token.volume.h1)}</div>
        <div className="text-[10px] text-ink-3">24h vol</div>
      </div>
      <div className="hidden w-20 shrink-0 text-right lg:block">
        <div className="num text-[12px] text-ink-2">{totalTxns ? totalTxns.toLocaleString("en-US") : "—"}</div>
        <div className="text-[10px]"><span className="text-up">{txns.buys}</span><span className="text-ink-3">/</span><span className="text-down">{txns.sells}</span></div>
      </div>
      <div className="hidden w-16 shrink-0 text-right xl:block">
        <div className="num inline-flex items-center justify-end gap-1 text-[12px] text-ink-2">
          <Users className="h-3 w-3 text-ink-3" />{token.holders != null ? token.holders.toLocaleString("en-US") : "—"}
        </div>
        <div className="text-[10px] text-ink-3">holders</div>
      </div>
      <div className="hidden w-16 shrink-0 text-right lg:block">
        <div className="num text-[11px] text-ink-3">{preciseAge(token.discoveredAt, now)}</div>
        <div className="text-[10px] text-ink-3">ago</div>
      </div>
      <div className="hidden w-[72px] shrink-0 sm:block">
        <Sparkline
          points={sparkline}
          positive={trendDirection(sparkline)}
          className="h-6 w-[72px]"
        />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="hidden text-right sm:block">
          <Change value={token.change.h1} digits={1} className="text-[11px]" />
        </span>
        <Link
          href={`/trade/${token.chain}/${token.tokenAddress}`}
          className="inline-flex h-8 items-center gap-1 rounded-md bg-brand px-3 text-[12px] font-medium text-white transition-colors hover:bg-brand-bright"
        >
          <Zap className="h-3.5 w-3.5" /> Trade
        </Link>
      </div>
    </div>
  );
}

export function TrenchesFeed({ limit = 400 }: { limit?: number }) {
  const [tokens, setTokens] = useState<Map<string, LiveToken>>(new Map());
  const [providers, setProviders] = useState<LiveSnapshot["providers"]>([]);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(0);
  const [chainFilter, setChainFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [ageFilter, setAgeFilter] = useState<AgeFilter>("all");
  const [minLiquidity, setMinLiquidity] = useState("0");
  const [minVolume, setMinVolume] = useState("0");
  const [minMarketCap, setMinMarketCap] = useState("0");
  const [flowFilter, setFlowFilter] = useState<"all" | "buys" | "sells">("all");
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [freshKeys, setFreshKeys] = useState<Set<string>>(new Set());
  const prevKeysRef = useRef<Set<string> | null>(null);
  const freshTimerRef = useRef<number | null>(null);

  const snapshot = useQuery({
    queryKey: ["market-live", "trenches"],
    queryFn: () => api<LiveSnapshot>(`/api/v1/market/live?view=trenches&limit=${limit}`),
    staleTime: 0,
    refetchOnWindowFocus: false,
    // Poll fallback while SSE is down; slow safety net while it is up.
    refetchInterval: connected ? 60_000 : 10_000,
  });

  useEffect(() => {
    if (!snapshot.data) return;
    setTokens(new Map(snapshot.data.tokens.map((t) => [`${t.chain}:${t.tokenAddress}`, t])));
    setProviders(snapshot.data.providers);
  }, [snapshot.data]);

  // SSE live updates (one shared EventSource per tab). Frames are batched —
  // the virtualized list must not rebuild its token map once per event.
  useEffect(() => {
    const pending = new Map<string, LiveToken>();
    const unsubscribe = subscribeLiveBatched((frames) => {
      for (const event of frames) {
        if (event.type === "upsert" && event.token) {
          setLastEventAt(Date.now());
          if (pausedRef.current) continue;
          const token = event.token;
          pending.set(`${token.chain}:${token.tokenAddress}`, token);
        } else if (event.type === "stats" && event.stats) {
          const stats = event.stats;
          setProviders((prev) =>
            prev.map((p) => ({
              ...p,
              status: stats.providers[p.name.toLowerCase()]?.split(":")[0] ?? p.status,
            })),
          );
        }
      }
      if (pending.size === 0) return;
      const batch = new Map(pending);
      pending.clear();
      setTokens((prev) => {
        const next = new Map(prev);
        for (const [key, token] of batch) next.set(key, token);
        if (next.size > 4000) {
          const entries = [...next.entries()].sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
          for (const [key] of entries.slice(0, next.size - 4000)) next.delete(key);
        }
        return next;
      });
    }, setConnected);
    return unsubscribe;
  }, []);

  // 1s ticker for ages and "last event" display. Starts at 0 so the server
  // and hydration renders match exactly (React #310).
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Keys that appear in the token map after the first snapshot get a brief
  // enter animation, then the flag clears so virtualized rows don't replay it.
  useEffect(() => {
    const keys = new Set(tokens.keys());
    const prev = prevKeysRef.current;
    if (prev) {
      const fresh = new Set([...keys].filter((k) => !prev.has(k)));
      if (fresh.size > 0) {
        setFreshKeys(fresh);
        if (freshTimerRef.current != null) window.clearTimeout(freshTimerRef.current);
        freshTimerRef.current = window.setTimeout(() => setFreshKeys(new Set()), 1_500);
      }
    }
    prevKeysRef.current = keys;
  }, [tokens]);

  const chains = useMemo(() => {
    const set = new Set<string>();
    for (const t of tokens.values()) set.add(t.chain);
    return [...set].sort();
  }, [tokens]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ageMs = AGE_FILTERS.find((a) => a.id === ageFilter)?.ms ?? null;
    const minLiq = Number(minLiquidity) || 0;
    const minVol = Number(minVolume) || 0;
    const minMc = Number(minMarketCap) || 0;
    const list = [...tokens.values()].filter((t) => {
      if (chainFilter !== "all" && t.chain !== chainFilter) return false;
      if (ageMs != null && now - new Date(t.discoveredAt).getTime() > ageMs) return false;
      if ((t.liquidityUsd ?? 0) < minLiq) return false;
      if ((t.volume.h24 ?? t.volume.h1 ?? 0) < minVol) return false;
      if (minMc > 0) {
        // Only verified circulating-supply MC counts toward the floor —
        // FDV-only estimates never satisfy a market-cap filter.
        if ((t.marketCapUsd ?? 0) < minMc) return false;
      }
      if (flowFilter !== "all") {
        const txns = t.txns.h24.buys + t.txns.h24.sells > 0 ? t.txns.h24 : t.txns.h1;
        const buys = txns.buys;
        const sells = txns.sells;
        if (flowFilter === "buys" && buys <= sells) return false;
        if (flowFilter === "sells" && sells <= buys) return false;
      }
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.tokenAddress.toLowerCase() === q ||
        t.poolAddress?.toLowerCase() === q
      );
    });
    list.sort((a, b) => {
      const diff = sortValue(a, sortKey) - sortValue(b, sortKey);
      return sortDir === "desc" ? -diff : diff;
    });
    return list.slice(0, 500);
  }, [tokens, chainFilter, query, ageFilter, minLiquidity, minVolume, minMarketCap, flowFilter, sortKey, sortDir, now]);

  // Shared batched sparkline fetch — one enrich call covers the top rows.
  const sparklineMap = useTokenSparklines(filtered);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 64,
    overscan: 12,
  });

  const lastEventLabel = lastEventAt ? `${Math.max(0, Math.round((now - lastEventAt) / 1000))}s ago` : "—";
  const birdeye = providers.find((p) => p.name === "Birdeye");
  const loading = snapshot.isLoading && tokens.size === 0;

  const SORTS: { key: SortKey; label: string }[] = [
    { key: "newest", label: "Newest" },
    { key: "volume", label: "Volume" },
    { key: "liquidity", label: "Liquidity" },
    { key: "marketCap", label: "Mkt cap" },
    { key: "change5m", label: "5m" },
    { key: "change15m", label: "15m" },
    { key: "change30m", label: "30m" },
    { key: "change1h", label: "1h" },
    { key: "change6h", label: "6h" },
    { key: "change24h", label: "24h" },
    { key: "txns", label: "Txns" },
    { key: "buys", label: "Buys" },
    { key: "holders", label: "Holders" },
  ];

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel">
      {/* Live status bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <div className="flex items-center gap-2 rounded-md border border-line bg-elevated px-2.5 py-1">
          <span className={cn("h-2 w-2 rounded-full", connected && !paused ? "live-dot bg-up" : "bg-ink-3")} />
          <span className="text-[11px] font-medium text-ink-2">
            {paused ? "Paused" : connected ? "Live" : "Reconnecting…"}
          </span>
          <span className="text-[10px] text-ink-3">{tokens.size} tracked</span>
        </div>
        <div className="text-[10px] text-ink-3">
          Latest detection <span className="num text-ink-2">{lastEventLabel}</span>
        </div>
        {birdeye ? (
          <div className="text-[10px] text-ink-3">
            Stream: <span className={birdeye.status === "open" ? "text-up" : "text-ink-2"}>{birdeye.status}</span>
          </div>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-[11px]"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {paused ? "Resume" : "Pause"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-[11px]"
            onClick={() => void snapshot.refetch()}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Symbol, name, address…"
            className="h-8 w-52 pl-7 text-[12px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            onClick={() => setChainFilter("all")}
            className={cn(
              "focus-ring h-7 rounded-md border px-2 text-[11px] transition-colors",
              chainFilter === "all" ? "border-brand/50 bg-brand-dim text-brand-bright" : "border-line text-ink-2 hover:text-ink",
            )}
          >
            All chains
          </button>
          {chains.map((c) => (
            <button
              key={c}
              onClick={() => setChainFilter(c)}
              className={cn(
                "focus-ring h-7 rounded-md border px-2 text-[11px] transition-colors",
                chainFilter === c ? "border-brand/50 bg-brand-dim text-brand-bright" : "border-line text-ink-2 hover:text-ink",
              )}
            >
              {getChain(c)?.shortName ?? c}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {AGE_FILTERS.map((a) => (
            <button
              key={a.id}
              onClick={() => setAgeFilter(a.id)}
              className={cn(
                "focus-ring h-7 rounded-md px-2 text-[11px] transition-colors",
                ageFilter === a.id ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
              )}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <select
            value={minLiquidity}
            onChange={(e) => setMinLiquidity(e.target.value)}
            className="focus-ring h-7 rounded-md border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
            aria-label="Minimum liquidity"
          >
            <option value="0">Any liquidity</option>
            <option value="10000">≥ $10K liq</option>
            <option value="50000">≥ $50K liq</option>
            <option value="250000">≥ $250K liq</option>
          </select>
          <select
            value={minVolume}
            onChange={(e) => setMinVolume(e.target.value)}
            className="focus-ring h-7 rounded-md border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
            aria-label="Minimum volume"
          >
            <option value="0">Any volume</option>
            <option value="1000">≥ $1K vol</option>
            <option value="10000">≥ $10K vol</option>
            <option value="100000">≥ $100K vol</option>
          </select>
          <select
            value={minMarketCap}
            onChange={(e) => setMinMarketCap(e.target.value)}
            className="focus-ring h-7 rounded-md border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
            aria-label="Minimum market cap"
          >
            <option value="0">Any MC</option>
            <option value="100000">≥ $100K MC</option>
            <option value="1000000">≥ $1M MC</option>
            <option value="10000000">≥ $10M MC</option>
          </select>
          <select
            value={flowFilter}
            onChange={(e) => setFlowFilter(e.target.value as typeof flowFilter)}
            className="focus-ring h-7 rounded-md border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
            aria-label="Buy/sell flow"
          >
            <option value="all">Any flow</option>
            <option value="buys">Buy-heavy</option>
            <option value="sells">Sell-heavy</option>
          </select>
        </div>
      </div>

      {/* Sort bar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-1.5">
        <ArrowUpDown className="h-3 w-3 text-ink-3" />
        {SORTS.map((s) => (
          <button
            key={s.key}
            onClick={() => {
              if (sortKey === s.key) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
              else { setSortKey(s.key); setSortDir("desc"); }
            }}
            className={cn(
              "focus-ring inline-flex h-6 items-center gap-0.5 rounded px-1.5 text-[11px] transition-colors",
              sortKey === s.key ? "font-medium text-ink" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {s.label}
            {sortKey === s.key ? (sortDir === "desc" ? <ArrowDown className="h-2.5 w-2.5" /> : <ArrowUp className="h-2.5 w-2.5" />) : null}
          </button>
        ))}
        <span className="ml-auto hidden items-center gap-1 text-[10px] text-ink-3 sm:flex">
          <TrendingUp className="h-3 w-3" /> Sorted feed updates live — newest detections float to the top
        </span>
      </div>

      {/* Feed */}
      <div ref={scrollRef} className="h-[calc(100dvh-320px)] min-h-[420px] overflow-y-auto">
        {loading ? (
          <div className="space-y-1 p-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                <div className="h-9 w-9 animate-pulse rounded-full bg-elevated" />
                <div className="h-4 w-40 animate-pulse rounded bg-elevated" />
                <div className="ml-auto h-4 w-20 animate-pulse rounded bg-elevated" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-2 px-6 text-center">
            <Radio className="h-6 w-6 text-ink-3" />
            <p className="text-[13px] font-medium text-ink">No tokens match these filters</p>
            <p className="max-w-sm text-[12px] text-ink-3">
              Newly detected pairs appear here automatically. Loosen the chain, age, or liquidity filters to widen the feed.
            </p>
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const token = filtered[item.index];
              return (
                <div
                  key={`${token.chain}:${token.tokenAddress}`}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  <FeedRow token={token} rank={item.index + 1} now={now} fresh={freshKeys.has(`${token.chain}:${token.tokenAddress}`)} sparkline={sparklinePoints(token, sparklineMap)} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-[11px] text-ink-3">
        <span>
          {filtered.length} tokens · {chainFilter === "all" ? "all chains" : getChain(chainFilter)?.name ?? chainFilter}
          {paused ? " · feed paused" : ""}
        </span>
        <span className="num" suppressHydrationWarning>
          Updated {now > 0 ? new Date(snapshot.dataUpdatedAt || now).toLocaleTimeString("en-US", { hour12: false }) : "…"}
        </span>
      </div>
    </div>
  );
}
