"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Copy, ShieldCheck, Star, TrendingDown, TrendingUp, Zap } from "lucide-react";
import { getChain, riskLevelLabel, type RiskLevel } from "@clouds/core";
import type { MarketPool } from "@/lib/market/types";
import type { LiveToken } from "@/lib/market/live";
import {
  poolChange,
  poolTxns,
  poolVolume,
  type DiscoveryInterval,
  type IntervalStats,
} from "@/lib/market/intervals";
import type { EnrichItem } from "@/app/api/v1/market/enrich/route";
import { api } from "@/lib/client";
import { displayMarketCap } from "@/lib/market/plausible";
import { Change, MarketCapValue, Price, TokenAvatar } from "@/components/common/format";
import { Sparkline } from "@/components/common/sparkline";
import { liveIsFresh, useLiveTokenMap } from "@/components/market/use-live-tokens";
import {
  poolPassesFilters,
  useWatchlistKeys,
  type DiscoveryFilters,
} from "@/components/market/discovery-filters";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSession } from "@/components/session-provider";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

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
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
};

const compactCount = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString("en-US");
};

const RISK_STYLES: Record<string, string> = {
  low: "border-up/40 bg-up/10 text-up",
  moderate: "border-warn/40 bg-warn/10 text-warn",
  elevated: "border-down/40 bg-down/10 text-down",
  high: "border-down/40 bg-down/10 text-down",
  critical: "border-down/60 bg-down/15 text-down",
};

type SortKey = "marketCap" | "liquidity" | "volume" | "txns" | "change" | "age";
type SortDir = "asc" | "desc";

interface RowMetrics {
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume: number | null;
  txns: number | null;
  change: number | null;
}

export function MarketTable({
  pools,
  loading,
  quickBuyAmount,
  onWatch,
  interval,
  filters,
}: {
  pools: MarketPool[];
  loading?: boolean;
  quickBuyAmount?: string;
  onWatch?: (pool: MarketPool) => void;
  interval: DiscoveryInterval;
  filters?: DiscoveryFilters;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("volume");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const liveTokens = useLiveTokenMap();
  const watchlistKeys = useWatchlistKeys();

  // 30s ticker keeps age labels fresh; starts at 0 for SSR/hydration parity.
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Batch-enrich the top provider rows with holders, sparklines and a cached
  // security summary. Enrichment runs on the unfiltered top slice so the
  // holder/security filters have data to evaluate once it arrives.
  const enrichItems = useMemo(
    () => pools.slice(0, 40).map((pool) => `${pool.chain}:${pool.baseToken.address}`).join(","),
    [pools],
  );
  const enrichQuery = useQuery({
    queryKey: ["market-enrich", enrichItems],
    queryFn: () =>
      api<{ items: Record<string, EnrichItem> }>(
        `/api/v1/market/enrich?items=${encodeURIComponent(enrichItems)}&sec=1`,
      ),
    enabled: enrichItems.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
  const enrichFor = (pool: MarketPool): EnrichItem | null =>
    enrichQuery.data?.items[`${pool.chain}:${pool.baseToken.address}`] ?? null;

  const liveFor = (pool: MarketPool): LiveToken | undefined =>
    liveTokens.get(`${pool.chain}:${pool.baseToken.address.toLowerCase()}`);

  const baseRows = useMemo(() => {
    if (!filters) return pools;
    const items = enrichQuery.data?.items;
    return pools.filter((pool) =>
      poolPassesFilters(pool, filters, {
        interval,
        holders: (p) => items?.[`${p.chain}:${p.baseToken.address}`]?.holders ?? null,
        securityLevel: (p) => items?.[`${p.chain}:${p.baseToken.address}`]?.security?.level ?? null,
        securityScore: (p) => items?.[`${p.chain}:${p.baseToken.address}`]?.security?.score ?? null,
        txns: (p) => poolTxns(p, interval),
        watchlisted: watchlistKeys,
        now: now || undefined,
      }),
    );
  }, [pools, filters, interval, watchlistKeys, now, enrichQuery.data]);

  const metricsFor = (pool: MarketPool): RowMetrics => {
    const live = liveFor(pool);
    const fresh = liveIsFresh(live);
    const liveStats: IntervalStats | undefined = fresh ? live?.intervals : undefined;
    const txns = poolTxns(pool, interval, liveStats);
    return {
      priceUsd: (fresh ? live?.priceUsd : null) ?? pool.priceUsd,
      marketCapUsd: (fresh ? live?.marketCapUsd : null) ?? pool.marketCapUsd,
      liquidityUsd: (fresh ? live?.liquidityUsd : null) ?? pool.liquidityUsd,
      volume: poolVolume(pool, interval, liveStats),
      txns: txns ? txns.buys + txns.sells : null,
      change: poolChange(pool, interval, liveStats),
    };
  };

  const rows = useMemo(() => {
    const list = baseRows.map((pool) => ({ pool, m: metricsFor(pool) }));
    const sortValue = (entry: { pool: MarketPool; m: RowMetrics }): number => {
      switch (sortKey) {
        case "marketCap": return displayMarketCap(entry.m.marketCapUsd, entry.pool.fdvUsd)?.value ?? -Infinity;
        case "liquidity": return entry.m.liquidityUsd ?? -Infinity;
        case "volume": return entry.m.volume ?? -Infinity;
        case "txns": return entry.m.txns ?? -Infinity;
        case "change": return entry.m.change ?? -Infinity;
        case "age":
        default: return entry.pool.createdAt ? new Date(entry.pool.createdAt).getTime() : -Infinity;
      }
    };
    list.sort((a, b) => {
      const diff = sortValue(a) - sortValue(b);
      return sortDir === "desc" ? -diff : diff;
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseRows, sortKey, sortDir, interval, liveTokens]);

  const switchSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((dir) => (dir === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const watch = async (pool: MarketPool) => {
    if (onWatch) return onWatch(pool);
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/trade/${pool.chain}/${pool.baseToken.address}`)}`);
      return;
    }
    const key = `${pool.chain}:${pool.baseToken.address.toLowerCase()}`;
    const watched = watchlistKeys.has(key);
    try {
      const response = watched
        ? await fetch(
            `/api/v1/watchlist?chain=${encodeURIComponent(pool.chain)}&tokenAddress=${encodeURIComponent(pool.baseToken.address)}`,
            { method: "DELETE" },
          )
        : await fetch("/api/v1/watchlist", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              chain: pool.chain,
              tokenAddress: pool.baseToken.address,
              symbol: pool.baseToken.symbol,
              name: pool.baseToken.name,
            }),
          });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(payload?.error?.message ?? (watched ? "Could not remove from watchlist." : "Could not add to watchlist."));
      }
      void queryClient.invalidateQueries({ queryKey: ["watchlist-keys"] });
      void queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      toast.success(
        watched
          ? `${pool.baseToken.symbol} removed from watchlist`
          : `${pool.baseToken.symbol} added to watchlist`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Watchlist update failed.");
    }
  };

  const SortHeader = ({ label, k, className }: { label: string; k: SortKey; className?: string }) => (
    <th className={className} aria-sort={sortKey === k ? (sortDir === "desc" ? "descending" : "ascending") : "none"}>
      <button
        onClick={() => switchSort(k)}
        className="inline-flex items-center gap-1 hover:text-ink-2"
        aria-label={`Sort by ${label}`}
      >
        {label}
        {sortKey === k ? (
          sortDir === "desc" ? (
            <ArrowDown className="h-3 w-3" />
          ) : (
            <ArrowUp className="h-3 w-3" />
          )
        ) : null}
      </button>
    </th>
  );

  const intervalLabel = interval.toUpperCase();
  const colSpan = 7;

  return (
    <div className="relative w-full overflow-x-auto">
      <table className="dt min-w-[1080px]">
        <thead>
          <tr>
            <th>Token</th>
            <th className="w-[104px]">Chart</th>
            <SortHeader label="Mkt cap" k="marketCap" className="text-right" />
            <SortHeader label="Liquidity" k="liquidity" className="text-right" />
            <SortHeader label={`Volume ${intervalLabel}`} k="volume" className="text-right" />
            <SortHeader label={`Txns ${intervalLabel}`} k="txns" className="text-right" />
            <th className="pr-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: 8 }).map((_, index) => (
                <tr key={`skeleton-${index}`}>
                  <td colSpan={colSpan} className="px-3">
                    <div className="flex items-center gap-3 py-2">
                      <div className="h-9 w-9 animate-pulse rounded-full bg-elevated" />
                      <div className="h-4 w-48 animate-pulse rounded bg-elevated" />
                      <div className="ml-auto h-4 w-24 animate-pulse rounded bg-elevated" />
                    </div>
                  </td>
                </tr>
              ))
            : null}
          {!loading && rows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="px-4 py-12 text-center text-[13px] text-ink-3">
                No live pools matched these filters. Adjust the filters or interval.
              </td>
            </tr>
          ) : null}
          {rows.map(({ pool, m }, index) => {
            const chain = getChain(pool.chain);
            const enrich = enrichFor(pool);
            const txns = poolTxns(pool, interval, liveFor(pool)?.intervals);
            const watched = watchlistKeys.has(`${pool.chain}:${pool.baseToken.address.toLowerCase()}`);
            const nativeSymbol = chain?.native.symbol ?? "ETH";
            return (
              <tr key={`${pool.chain}:${pool.poolAddress}`} className="group">
                <td>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} address={pool.baseToken.address} chain={pool.chain} size={32} />
                    <div className="min-w-0">
                      <Link
                        href={`/trade/${pool.chain}/${pool.baseToken.address}`}
                        className="flex items-center gap-1.5 font-medium leading-tight text-ink hover:text-brand-bright"
                      >
                        <span className="max-w-[110px] truncate">{pool.baseToken.symbol}</span>
                        {pool.change.h24 != null && pool.change.h24 >= 50 ? (
                          <TrendingUp className="h-3 w-3 text-up" aria-label="Large 24h gain" />
                        ) : pool.change.h24 != null && pool.change.h24 <= -30 ? (
                          <TrendingDown className="h-3 w-3 text-down" aria-label="Large 24h loss" />
                        ) : null}
                      </Link>
                      <div className="flex items-center gap-1.5">
                        <span className="max-w-[130px] truncate text-[11px] text-ink-3">{pool.baseToken.name}</span>
                        <span className="rounded border border-line px-1 text-[9px] uppercase leading-4 text-ink-3">
                          {chain?.shortName ?? pool.chain}
                        </span>
                        {pool.dex ? (
                          <span className="max-w-[70px] truncate text-[9px] text-ink-3">{pool.dex}</span>
                        ) : null}
                        {enrich?.security ? (
                          <span
                            className={cn(
                              "inline-flex items-center gap-0.5 rounded border px-1 py-px text-[9px] font-medium",
                              RISK_STYLES[enrich.security.level] ?? RISK_STYLES.moderate,
                            )}
                            title={`Security score ${enrich.security.score}/100 — ${riskLevelLabel(enrich.security.level as RiskLevel)}`}
                          >
                            <ShieldCheck className="h-2.5 w-2.5" />
                            {riskLevelLabel(enrich.security.level as RiskLevel)}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-3">
                        <span suppressHydrationWarning>{age(pool.createdAt, now || Date.now())} old</span>
                        {enrich?.holders != null ? <span>· {compactCount(enrich.holders)} holders</span> : null}
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  <Sparkline
                    points={liveFor(pool)?.priceHistory && liveFor(pool)!.priceHistory!.length >= 2
                      ? liveFor(pool)!.priceHistory!
                      : enrich?.sparkline ?? []}
                    positive={m.change != null ? m.change >= 0 : pool.change.h24 != null ? pool.change.h24 >= 0 : null}
                    className="h-7 w-[92px]"
                  />
                </td>
                <td className="text-right">
                  <div className="num text-[15px] font-semibold leading-tight text-ink">
                    <MarketCapValue marketCapUsd={m.marketCapUsd} fdvUsd={pool.fdvUsd} />
                  </div>
                  <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px] text-ink-3">
                    <Price value={m.priceUsd} className="text-[10px]" />
                    <Change value={m.change} digits={1} className="text-[10px]" />
                  </div>
                </td>
                <td className="num text-right text-[13px] text-ink-2">{compact(m.liquidityUsd)}</td>
                <td className="num text-right text-[13px] text-ink-2">{compact(m.volume)}</td>
                <td className="num text-right text-[13px] text-ink-2">
                  {txns ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="inline-flex flex-col items-end leading-tight">
                          <span className="text-[12px] text-ink">{(txns.buys + txns.sells).toLocaleString("en-US")}</span>
                          <span className="text-[10px]">
                            <span className="text-up">{txns.buys}</span>
                            <span className="text-ink-3"> / </span>
                            <span className="text-down">{txns.sells}</span>
                          </span>
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {txns.buys} buys · {txns.sells} sells in {intervalLabel}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="pr-3 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => void watch(pool)}
                      className={cn(
                        "focus-ring rounded p-1 transition-colors",
                        watched ? "text-brand-bright" : "text-ink-3 hover:bg-hover hover:text-brand-bright",
                      )}
                      aria-label={watched ? `${pool.baseToken.symbol} is watchlisted` : `Add ${pool.baseToken.symbol} to watchlist`}
                      title={watched ? "Watchlisted — click to remove" : "Add to watchlist"}
                    >
                      <Star className={cn("h-3.5 w-3.5", watched && "fill-current")} />
                    </button>
                    <Link
                      href={`/trade/${pool.chain}/${pool.baseToken.address}${
                        quickBuyAmount && Number(quickBuyAmount) > 0
                          ? `?amount=${encodeURIComponent(quickBuyAmount)}`
                          : ""
                      }`}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-brand-bright"
                    >
                      <Zap className="h-3 w-3" />
                      <span className="num">
                        {quickBuyAmount && Number(quickBuyAmount) > 0
                          ? `Buy ${quickBuyAmount} ${nativeSymbol}`
                          : "Trade"}
                      </span>
                    </Link>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PoolSummary({ pools }: { pools: MarketPool[] }) {
  const stats = useMemo(() => {
    const volume = pools.reduce((sum, pool) => sum + (pool.volume.h24 ?? 0), 0);
    const liquidity = pools.reduce((sum, pool) => sum + (pool.liquidityUsd ?? 0), 0);
    return {
      volume,
      liquidity,
      gainers: pools.filter((pool) => (pool.change.h24 ?? 0) > 0).length,
      losers: pools.filter((pool) => (pool.change.h24 ?? 0) < 0).length,
      txns: pools.reduce((sum, pool) => sum + pool.txns.h24.buys + pool.txns.h24.sells, 0),
    };
  }, [pools]);

  const items = [
    { label: "24h volume", value: compact(stats.volume) },
    { label: "Liquidity", value: compact(stats.liquidity) },
    { label: "24h transactions", value: stats.txns.toLocaleString("en-US") },
    { label: "Gainers / losers", value: `${stats.gainers} / ${stats.losers}`, tone: "split" as const },
  ];

  return (
    <div className="grid grid-cols-2 border-b border-line sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="border-r border-line px-3 py-2.5 last:border-r-0">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">{item.label}</div>
          <div className="num mt-0.5 text-[15px] font-medium text-ink">
            {item.tone === "split" ? (
              <>
                <span className="text-up">{stats.gainers}</span>
                <span className="text-ink-3"> / </span>
                <span className="text-down">{stats.losers}</span>
              </>
            ) : (
              item.value
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
