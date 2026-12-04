"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Copy, Star, TrendingDown, TrendingUp, Zap } from "lucide-react";
import { getChain } from "@clouds/core";
import type { MarketPool } from "@/lib/market/types";
import { Change, Price, TokenAvatar } from "@/components/common/format";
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

const age = (iso: string | null) => {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
};

const buyShare = (pool: MarketPool) => {
  const { buys, sells } = pool.txns.h24;
  const total = buys + sells;
  return total > 0 ? Math.round((buys / total) * 100) : null;
};

type SortKey = "volume" | "liquidity" | "marketCap" | "change5m" | "change1h" | "change24h" | "txns" | "age";
type SortDir = "asc" | "desc";

function sortValue(pool: MarketPool, key: SortKey): number {
  switch (key) {
    case "volume":
      return pool.volume.h24 ?? -Infinity;
    case "liquidity":
      return pool.liquidityUsd ?? -Infinity;
    case "marketCap":
      return pool.marketCapUsd ?? -Infinity;
    case "change5m":
      return pool.change.m5 ?? -Infinity;
    case "change1h":
      return pool.change.h1 ?? -Infinity;
    case "change24h":
      return pool.change.h24 ?? -Infinity;
    case "txns":
      return pool.txns.h24.buys + pool.txns.h24.sells;
    case "age":
      return pool.createdAt ? new Date(pool.createdAt).getTime() : -Infinity;
  }
}

export function MarketTable({
  pools,
  loading,
  compactColumns = false,
  quickBuyAmount,
  onWatch,
}: {
  pools: MarketPool[];
  loading?: boolean;
  compactColumns?: boolean;
  quickBuyAmount?: string;
  onWatch?: (pool: MarketPool) => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("volume");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const router = useRouter();
  const { user } = useSession();

  const rows = useMemo(() => {
    const list = [...pools];
    list.sort((a, b) => {
      const diff = sortValue(a, sortKey) - sortValue(b, sortKey);
      return sortDir === "desc" ? -diff : diff;
    });
    return list;
  }, [pools, sortKey, sortDir]);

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
    try {
      await fetch("/api/v1/watchlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chain: pool.chain,
          tokenAddress: pool.baseToken.address,
          symbol: pool.baseToken.symbol,
          name: pool.baseToken.name,
        }),
      }).then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(payload?.error?.message ?? "Could not add to watchlist.");
        }
      });
      toast.success(`${pool.baseToken.symbol} added to watchlist`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add to watchlist.");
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

  return (
    <div className="relative w-full overflow-x-auto">
      <table className="dt min-w-[1040px]">
        <thead>
          <tr>
            <th className="w-8 pl-3">#</th>
            <th>Token</th>
            <th className="text-right">Price</th>
            <th className="text-right">5m</th>
            <th className="text-right">1h</th>
            <SortHeader label="24h" k="change24h" className="text-right" />
            <SortHeader label="Volume" k="volume" className="text-right" />
            <SortHeader label="Liquidity" k="liquidity" className="text-right" />
            <SortHeader label="Mkt cap" k="marketCap" className="text-right" />
            {compactColumns ? null : <SortHeader label="Txns" k="txns" className="text-right" />}
            {compactColumns ? null : <th className="text-right">Buy ratio</th>}
            <SortHeader label="Age" k="age" className="text-right" />
            <th className="w-10" />
            <th className="pr-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: 12 }).map((_, index) => (
                <tr key={`skeleton-${index}`}>
                  <td colSpan={compactColumns ? 13 : 15} className="px-3">
                    <div className="h-5 w-full animate-pulse rounded bg-elevated" />
                  </td>
                </tr>
              ))
            : null}
          {!loading && rows.length === 0 ? (
            <tr>
              <td colSpan={compactColumns ? 13 : 15} className="px-4 py-12 text-center text-[13px] text-ink-3">
                No live pools matched these filters. Adjust the chain or liquidity filter.
              </td>
            </tr>
          ) : null}
          {rows.map((pool, index) => {
            const chain = getChain(pool.chain);
            const ratio = buyShare(pool);
            return (
              <tr key={`${pool.chain}:${pool.poolAddress}`}>
                <td className="num pl-3 text-[12px] text-ink-3">{index + 1}</td>
                <td>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} chain={pool.chain} size={26} />
                    <div className="min-w-0">
                      <Link
                        href={`/trade/${pool.chain}/${pool.baseToken.address}`}
                        className="flex items-center gap-1.5 font-medium text-ink hover:text-brand-bright"
                      >
                        <span className="max-w-[120px] truncate">{pool.baseToken.symbol}</span>
                        {pool.change.h24 != null && pool.change.h24 >= 50 ? (
                          <TrendingUp className="h-3 w-3 text-up" aria-label="Large 24h gain" />
                        ) : pool.change.h24 != null && pool.change.h24 <= -30 ? (
                          <TrendingDown className="h-3 w-3 text-down" aria-label="Large 24h loss" />
                        ) : null}
                      </Link>
                      <div className="flex items-center gap-1.5">
                        <span className="max-w-[140px] truncate text-[11px] text-ink-3">{pool.baseToken.name}</span>
                        <span className="rounded border border-line px-1 text-[9px] uppercase leading-4 text-ink-3">
                          {chain?.shortName ?? pool.chain}
                        </span>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void navigator.clipboard.writeText(pool.baseToken.address).then(() => {
                              const key = `${pool.chain}:${pool.baseToken.address}`;
                              setCopiedKey(key);
                              toast.success("Contract copied");
                              window.setTimeout(() => setCopiedKey(null), 1_200);
                            });
                          }}
                          className="rounded p-0.5 text-ink-3 transition-colors hover:text-ink"
                          aria-label={`Copy ${pool.baseToken.symbol} contract address`}
                          title="Copy contract address"
                        >
                          {copiedKey === `${pool.chain}:${pool.baseToken.address}` ? (
                            <Check className="h-2.5 w-2.5 text-up" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </td>
                <td className="text-right font-medium">
                  <Price value={pool.priceUsd} />
                </td>
                <td className="text-right"><Change value={pool.change.m5} /></td>
                <td className="text-right"><Change value={pool.change.h1} /></td>
                <td className="text-right"><Change value={pool.change.h24} /></td>
                <td className="num text-right text-ink-2">{compact(pool.volume.h24)}</td>
                <td className="num text-right text-ink-2">{compact(pool.liquidityUsd)}</td>
                <td className="num text-right text-ink-2">{compact(pool.marketCapUsd)}</td>
                {compactColumns ? null : (
                  <td className="num text-right text-ink-2">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="inline-flex flex-col items-end leading-tight">
                          <span className="text-[12px] text-ink">
                            {(pool.txns.h24.buys + pool.txns.h24.sells).toLocaleString("en-US")}
                          </span>
                          <span className="text-[10px]">
                            <span className="text-up">{pool.txns.h24.buys}</span>
                            <span className="text-ink-3"> / </span>
                            <span className="text-down">{pool.txns.h24.sells}</span>
                          </span>
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {pool.txns.h24.buys} buys · {pool.txns.h24.sells} sells in 24h
                      </TooltipContent>
                    </Tooltip>
                  </td>
                )}
                {compactColumns ? null : (
                  <td className="text-right">
                    {ratio == null ? (
                      <span className="num text-ink-3">—</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="num text-[12px] text-ink-2">{ratio}%</span>
                        <span className="flex h-1 w-10 overflow-hidden rounded-full bg-down/30" aria-hidden>
                          <span className="h-full bg-up" style={{ width: `${ratio}%` }} />
                        </span>
                      </span>
                    )}
                  </td>
                )}
                <td className="num text-right text-[12px] text-ink-3">{age(pool.createdAt)}</td>
                <td className="text-right">
                  <button
                    onClick={() => void watch(pool)}
                    className="focus-ring rounded p-1 text-ink-3 transition-colors hover:bg-hover hover:text-brand-bright"
                    aria-label={`Add ${pool.baseToken.symbol} to watchlist`}
                    title="Add to watchlist"
                  >
                    <Star className="h-3.5 w-3.5" />
                  </button>
                </td>
                <td className="pr-3 text-right">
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
                        ? `Buy ${quickBuyAmount}`
                        : "Trade"}
                    </span>
                  </Link>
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
          <div
            className={cn(
              "num mt-0.5 text-[15px] font-medium",
              item.tone === "split" ? "text-ink" : "text-ink",
            )}
          >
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
