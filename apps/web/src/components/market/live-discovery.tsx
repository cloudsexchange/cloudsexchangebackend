"use client";

import { memo, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Radio, Zap } from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import { api } from "@/lib/client";
import { subscribeLiveBatched } from "@/lib/client/live-stream";
import { sparklinePoints, useTokenSparklines } from "@/lib/client/sparklines";
import type { LiveToken } from "@/lib/market/live";
import type { EnrichItem } from "@/app/api/v1/market/enrich/route";
import {
  liveChange,
  liveTxns,
  liveVolume,
  type DiscoveryInterval,
} from "@/lib/market/intervals";
import { Change, MarketCapValue, Price, TokenAvatar } from "@/components/common/format";
import { Sparkline } from "@/components/common/sparkline";
import { displayMarketCap } from "@/lib/market/plausible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IntervalPicker, useDiscoveryInterval } from "@/components/market/discovery-interval";
import {
  FilterPopover,
  livePassesFilters,
  useDiscoveryFilters,
  useWatchlistKeys,
} from "@/components/market/discovery-filters";
import { cn } from "@/lib/utils";

export type LiveView = "new-pairs" | "new-pools" | "new-tokens" | "trenches" | "trending" | "callouts" | "all";

interface LiveSnapshot {
  view: LiveView;
  tokens: LiveToken[];
  providers: { name: string; configured: boolean; status: string; lastEventAt: string | null; detail?: string }[];
  fetchedAt: string;
}

type SortKey = "newest" | "volume" | "liquidity" | "marketCap" | "change" | "txns" | "buyers";

const compact = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

const age = (iso: string | null, now: number) => {
  if (!iso) return "—";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 60_000) return `${Math.max(1, Math.floor(ms / 1000))}s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
};

function sortValue(t: LiveToken, key: SortKey, interval: DiscoveryInterval): number {
  switch (key) {
    case "volume": return liveVolume(t, interval) ?? -Infinity;
    case "liquidity": return t.liquidityUsd ?? -Infinity;
    case "marketCap": return displayMarketCap(t.marketCapUsd, t.fdvUsd)?.value ?? -Infinity;
    case "change": return liveChange(t, interval) ?? -Infinity;
    case "txns": {
      const txns = liveTxns(t, interval);
      return txns ? txns.buys + txns.sells : -Infinity;
    }
    case "buyers": return t.txns.h24.buys;
    case "newest":
    default: return new Date(t.discoveredAt || t.createdAt || 0).getTime();
  }
}

/** Stub tokens discovered on-chain carry no metadata yet — never render "?". */
function tokenLabel(token: LiveToken): { symbol: string; name: string } {
  const raw = token.symbol.trim();
  const symbol = !raw || raw === "?" ? shortAddress(token.tokenAddress, 4, 4) : raw;
  const name = token.name.trim();
  const looksLikeAddress = name.length <= 12 && /^[a-zA-Z0-9]+$/.test(name) && name === token.tokenAddress.slice(0, name.length);
  return { symbol, name: !name || name === "?" || looksLikeAddress ? "Unnamed token" : name };
}

function trendDirection(points: number[] | undefined): boolean | null {
  if (!points || points.length < 2) return null;
  return points[points.length - 1] >= points[0];
}

function TokenRowInner({ token, index, now, interval, sparkline }: { token: LiveToken; index: number; now: number; interval: DiscoveryInterval; sparkline: number[] }) {
  const chain = getChain(token.chain);
  const { symbol, name } = tokenLabel(token);
  const isNew = now > 0 && token.discoveredAt != null && now - new Date(token.discoveredAt).getTime() < 20_000;
  const txns = liveTxns(token, interval);
  return (
    <tr className={cn("group", isNew && "feed-enter")}>
      <td className="num pl-3 text-[12px] text-ink-3">{index + 1}</td>
      <td>
        <div className="flex min-w-0 items-center gap-2.5">
          <TokenAvatar symbol={symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={32} />
          <div className="min-w-0">
            <Link href={`/trade/${token.chain}/${token.tokenAddress}`} className="flex items-center gap-1.5 font-medium text-ink hover:text-brand-bright">
              <span className="max-w-[110px] truncate">{symbol}</span>
              {token.boosted ? <span className="rounded bg-brand/15 px-1 text-[9px] font-medium uppercase text-brand-bright">boost</span> : null}
            </Link>
            <div className="flex items-center gap-1.5">
              <span className="max-w-[130px] truncate text-[11px] text-ink-3">{name}</span>
              <span className="rounded border border-line px-1 text-[9px] uppercase leading-4 text-ink-3">{chain?.shortName ?? token.chain}</span>
              {token.dex ? <span className="max-w-[70px] truncate text-[9px] text-ink-3">{token.dex}</span> : null}
            </div>
          </div>
        </div>
      </td>
      <td className="text-right font-medium"><Price value={token.priceUsd} /></td>
      <td className="text-right"><Change value={liveChange(token, interval)} /></td>
      <td className="num text-right text-ink-2">{compact(liveVolume(token, interval))}</td>
      <td className="num text-right text-ink-2">{compact(token.liquidityUsd)}</td>
      <td className="num text-right text-ink-2">
        <MarketCapValue marketCapUsd={token.marketCapUsd} fdvUsd={token.fdvUsd} />
      </td>
      <td className="num text-right text-ink-2">
        {txns ? (
          <span className="inline-flex flex-col items-end leading-tight">
            <span className="text-[12px] text-ink">{(txns.buys + txns.sells).toLocaleString("en-US")}</span>
            <span className="text-[10px]">
              <span className="text-up">{txns.buys}</span>
              <span className="text-ink-3"> / </span>
              <span className="text-down">{txns.sells}</span>
            </span>
          </span>
        ) : "—"}
      </td>
      <td className="num text-right text-[12px] text-ink-3">{age(token.discoveredAt || token.createdAt, now)}</td>
      <td className="text-right">
        <Sparkline points={sparkline} positive={trendDirection(sparkline)} className="ml-auto h-5 w-16" />
      </td>
      <td className="pr-3 text-right">
        <Link href={`/trade/${token.chain}/${token.tokenAddress}`} className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-brand-bright">
          <Zap className="h-3 w-3" /> Trade
        </Link>
      </td>
    </tr>
  );
}

/**
 * Rows rerender on every 1s clock tick and every SSE batch. Skip the render
 * when nothing visible changed: the token object is referentially stable
 * unless the feed updated it, and the age label only needs a repaint when
 * its displayed bucket ("42s" → "43s", "5m" → "6m") actually changes.
 */
const TokenRow = memo(TokenRowInner, (prev, next) => {
  if (
    prev.token !== next.token ||
    prev.index !== next.index ||
    prev.interval !== next.interval ||
    prev.sparkline !== next.sparkline
  ) {
    return false;
  }
  const prevIso = prev.token.discoveredAt || prev.token.createdAt;
  const nextIso = next.token.discoveredAt || next.token.createdAt;
  if (age(prevIso, prev.now) !== age(nextIso, next.now)) return false;
  const prevNew = prev.now > 0 && prev.token.discoveredAt != null && prev.now - new Date(prev.token.discoveredAt).getTime() < 20_000;
  const nextNew = next.now > 0 && next.token.discoveredAt != null && next.now - new Date(next.token.discoveredAt).getTime() < 20_000;
  return prevNew === nextNew;
});

function LiveTable({ tokens, loading, now, interval }: { tokens: LiveToken[]; loading?: boolean; now: number; interval: DiscoveryInterval }) {
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const rows = useMemo(() => {
    const list = [...tokens];
    list.sort((a, b) => {
      const diff = sortValue(a, sortKey, interval) - sortValue(b, sortKey, interval);
      return sortDir === "desc" ? -diff : diff;
    });
    return list;
  }, [tokens, sortKey, sortDir, interval]);
  // Shared batched sparkline fetch — one enrich call covers the visible rows.
  const sparklineMap = useTokenSparklines(rows);

  const headers: { key: SortKey; label: string }[] = [
    { key: "change", label: `Chg ${interval.toUpperCase()}` },
    { key: "volume", label: `Vol ${interval.toUpperCase()}` },
    { key: "liquidity", label: "Liquidity" },
    { key: "marketCap", label: "Mkt cap" },
    { key: "txns", label: `Txns ${interval.toUpperCase()}` },
  ];

  return (
    <div className="relative w-full overflow-x-auto">
      <table className="dt min-w-[900px]">
        <thead>
          <tr>
            <th className="w-8 pl-3">#</th>
            <th>Token</th>
            <th className="text-right">Price</th>
            {headers.map((h) => (
              <th key={h.key} className="text-right">
                <button
                  onClick={() => {
                    if (h.key === sortKey) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
                    else { setSortKey(h.key); setSortDir("desc"); }
                  }}
                  className="inline-flex items-center gap-1 hover:text-ink-2"
                >
                  {h.label}
                  {sortKey === h.key ? (sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />) : null}
                </button>
              </th>
            ))}
            <th className="text-right">
              <button
                onClick={() => {
                  if (sortKey === "newest") setSortDir((d) => (d === "desc" ? "asc" : "desc"));
                  else { setSortKey("newest"); setSortDir("desc"); }
                }}
                className="inline-flex items-center gap-1 hover:text-ink-2"
              >
                Age
                {sortKey === "newest" ? (sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />) : null}
              </button>
            </th>
            <th className="text-right">Trend</th>
            <th className="pr-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: 10 }).map((_, i) => (
                <tr key={i}><td colSpan={11} className="px-3"><div className="h-5 animate-pulse rounded bg-elevated" /></td></tr>
              ))
            : null}
          {!loading && rows.length === 0 ? (
            <tr><td colSpan={11} className="px-4 py-12 text-center text-[13px] text-ink-3">
              No live tokens yet. The feed is warming up — new pairs appear here automatically.
            </td></tr>
          ) : null}
          {rows.map((token, index) => <TokenRow key={`${token.chain}:${token.tokenAddress}`} token={token} index={index} now={now} interval={interval} sparkline={sparklinePoints(token, sparklineMap)} />)}
        </tbody>
      </table>
    </div>
  );
}

export function LiveDiscovery({ view, limit = 200 }: { view: LiveView; limit?: number }) {
  const [tokens, setTokens] = useState<Map<string, LiveToken>>(new Map());
  const [providers, setProviders] = useState<LiveSnapshot["providers"]>([]);
  const [connected, setConnected] = useState(false);
  const [chainFilter, setChainFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [interval, setInterval] = useDiscoveryInterval();
  const [filters, setFilters] = useDiscoveryFilters();
  const watchlistKeys = useWatchlistKeys();
  const [now, setNow] = useState(0);
  const needsSecurity = filters.minRiskScore.trim() !== "" || filters.maxRiskScore.trim() !== "";
  const securityItems = useMemo(
    () =>
      needsSecurity
        ? [...tokens.values()]
            .slice(0, 24)
            .map((t) => `${t.chain}:${t.tokenAddress}`)
            .join(",")
        : "",
    [needsSecurity, tokens],
  );
  const securityQuery = useQuery({
    queryKey: ["live-security", securityItems],
    queryFn: () =>
      api<{ items: Record<string, EnrichItem> }>(
        `/api/v1/market/enrich?items=${encodeURIComponent(securityItems)}&sec=1`,
      ),
    enabled: securityItems.length > 0,
    staleTime: 180_000,
    retry: 1,
  });
  // 1s ticker keeps age labels and "fresh" windows live without refetching.
  // Starts at 0 so the server and hydration renders match exactly.
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const snapshot = useQuery({
    queryKey: ["market-live", view],
    queryFn: () => api<LiveSnapshot>(`/api/v1/market/live?view=${view}&limit=${limit}`),
    staleTime: 0,
    refetchOnWindowFocus: false,
    // SSE is the fast path; keep a slow poll as a safety net so rows keep
    // updating even if the stream drops, and a faster one while disconnected.
    refetchInterval: connected ? 60_000 : 10_000,
  });

  // Initial snapshot -> state.
  useEffect(() => {
    if (!snapshot.data) return;
    setTokens(new Map(snapshot.data.tokens.map((t) => [`${t.chain}:${t.tokenAddress}`, t])));
    setProviders(snapshot.data.providers);
  }, [snapshot.data]);

  // SSE live updates (one shared EventSource per tab). Frames arrive one per
  // event, so they are batched before touching state — a busy flush would
  // otherwise rebuild the token Map once per frame.
  useEffect(() => {
    const pending = new Map<string, LiveToken>();
    const unsubscribe = subscribeLiveBatched((frames) => {
      for (const event of frames) {
        if (event.type === "upsert" && event.token) {
          const token = event.token;
          pending.set(`${token.chain}:${token.tokenAddress}`, token);
        } else if (event.type === "stats" && event.stats) {
          const stats = event.stats;
          setProviders((prev) => prev.map((p) => ({ ...p, status: stats.providers[p.name.toLowerCase()]?.split(":")[0] ?? p.status })));
        }
      }
      if (pending.size === 0) return;
      const batch = new Map(pending);
      pending.clear();
      setTokens((prev) => {
        const next = new Map(prev);
        for (const [key, token] of batch) next.set(key, token);
        // Bound client memory.
        if (next.size > 3000) {
          const entries = [...next.entries()].sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
          for (const [key] of entries.slice(0, next.size - 3000)) next.delete(key);
        }
        return next;
      });
    }, setConnected);
    return unsubscribe;
  }, []);

  const chains = useMemo(() => {
    const set = new Set<string>();
    for (const t of tokens.values()) set.add(t.chain);
    return [...set].sort();
  }, [tokens]);

  const dexOptions = useMemo(() => {
    const set = new Set<string>();
    for (const t of tokens.values()) if (t.dex) set.add(t.dex.toLowerCase());
    return [...set].sort();
  }, [tokens]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const securityItemsMap = securityQuery.data?.items;
    const filterCtx = {
      interval,
      watchlisted: watchlistKeys,
      now: now || undefined,
      securityScore: (token: LiveToken) =>
        securityItemsMap?.[`${token.chain}:${token.tokenAddress}`]?.security?.score ?? null,
    };
    return [...tokens.values()].filter((t) => {
      if (!livePassesFilters(t, filters, filterCtx)) return false;
      if (chainFilter !== "all" && t.chain !== chainFilter) return false;
      if (!q) return true;
      return t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || t.tokenAddress.toLowerCase() === q || t.poolAddress?.toLowerCase() === q;
    });
  }, [tokens, chainFilter, query, filters, interval, watchlistKeys, now, securityQuery.data]);

  const birdeye = providers.find((p) => p.name === "Birdeye");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1.5">
          <Radio className={cn("h-3.5 w-3.5", connected ? "text-up" : "text-down")} />
          <span className="text-[11px] text-ink-2">{connected ? "Live" : "Reconnecting…"}</span>
          <span className="text-[10px] text-ink-3">{tokens.size} tokens</span>
        </div>
        {birdeye ? (
          <div className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-[10px] text-ink-3">
            Birdeye: <span className={birdeye.status === "open" || birdeye.status === "polling" ? "text-up" : "text-down"}>{birdeye.status}{birdeye.detail ? ` · ${birdeye.detail}` : ""}</span>
          </div>
        ) : null}
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search symbol, name or address…"
          className="h-8 w-56 text-[12px]"
        />
        <select
          value={chainFilter}
          onChange={(e) => setChainFilter(e.target.value)}
          className="h-8 rounded-md border border-line bg-panel px-2 text-[12px] text-ink"
        >
          <option value="all">All chains</option>
          {chains.map((c) => <option key={c} value={c}>{getChain(c)?.name ?? c}</option>)}
        </select>
        <IntervalPicker value={interval} onChange={setInterval} />
        <FilterPopover
          filters={filters}
          onChange={setFilters}
          chainOptions={chains.map((c) => ({ id: c, label: getChain(c)?.shortName ?? c }))}
          dexOptions={dexOptions}
          watchlistCount={watchlistKeys.size}
        />
      </div>

      {view === "trenches" ? (
        <TrenchesSections tokens={filtered} loading={snapshot.isLoading} now={now} interval={interval} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-panel">
          <LiveTable tokens={filtered.slice(0, limit)} loading={snapshot.isLoading && tokens.size === 0} now={now} interval={interval} />
        </div>
      )}
    </div>
  );
}

function TrenchesSections({ tokens, loading, now, interval }: { tokens: LiveToken[]; loading?: boolean; now: number; interval: DiscoveryInterval }) {
  const sections = useMemo(() => {
    const fresh = tokens.filter((t) => now - new Date(t.discoveredAt).getTime() < 2 * 3600_000);
    const hot = [...tokens].sort((a, b) => (b.volume.h1 ?? 0) - (a.volume.h1 ?? 0)).slice(0, 25);
    const gainers = tokens.filter((t) => (t.change.h1 ?? 0) > 0).sort((a, b) => (b.change.h1 ?? 0) - (a.change.h1 ?? 0)).slice(0, 25);
    const boosted = tokens.filter((t) => t.boosted).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 25);
    return [
      { title: "Fresh launches", hint: "Discovered in the last 2 hours", items: fresh.slice(0, 25) },
      { title: "High activity", hint: "Top 1h volume", items: hot },
      { title: "Top gainers", hint: "Best 1h price change", items: gainers },
      { title: "Boosted", hint: "Promoted on DexScreener", items: boosted },
    ];
  }, [tokens, now]);

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {sections.map((section) => (
        <div key={section.title} className="overflow-hidden rounded-lg border border-line bg-panel">
          <div className="flex items-baseline justify-between border-b border-line px-3 py-2">
            <h3 className="text-[13px] font-medium">{section.title}</h3>
            <span className="text-[10px] text-ink-3">{section.hint}</span>
          </div>
          <LiveTable tokens={section.items} loading={loading && tokens.length === 0} now={now} interval={interval} />
        </div>
      ))}
    </div>
  );
}
