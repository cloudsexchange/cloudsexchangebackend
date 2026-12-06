"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Zap } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import { Button } from "@/components/ui/button";
import { MarketTable } from "@/components/market/market-table";
import { IntervalPicker, useDiscoveryInterval } from "@/components/market/discovery-interval";
import {
  FilterPopover,
  useDiscoveryFilters,
  useWatchlistKeys,
} from "@/components/market/discovery-filters";
import { cn } from "@/lib/utils";

interface PoolsResponse {
  pools: MarketPool[];
  stats: { totalPools: number; totalVolume24h: number; totalLiquidity: number; gainers: number; losers: number };
  failures: { chain: string; name: string }[];
  partial: boolean;
  feed: string;
  fetchedAt: string;
  source: string;
}

const MARKET_CHAINS = CHAINS.filter((chain) => chain.marketNetwork !== null && chain.status !== "coming_soon");
const CHAIN_PARAM = MARKET_CHAINS.map((c) => c.id).join(",");

/**
 * Provider-pool browser for the Discover "Top" tab — market-cap-first table
 * over GeckoTerminal/DexScreener pools with live price overlay, interval
 * metrics and the shared filter popover.
 */
export function PoolsBrowser() {
  const [interval, setInterval] = useDiscoveryInterval();
  const [filters, setFilters] = useDiscoveryFilters();
  const watchlistKeys = useWatchlistKeys();
  const [quickBuy, setQuickBuy] = useState("0.25");

  const query = useQuery({
    queryKey: ["pools", "top"],
    queryFn: () =>
      api<PoolsResponse>(
        `/api/v1/market/pools?feed=volume&chains=${encodeURIComponent(CHAIN_PARAM)}&limit=150`,
      ),
    refetchInterval: 30_000,
  });

  const dexOptions = useMemo(() => {
    const set = new Set<string>();
    for (const pool of query.data?.pools ?? []) {
      if (pool.dex) set.add(pool.dex.toLowerCase());
    }
    return [...set].sort();
  }, [query.data]);

  const updatedLabel = useMemo(() => {
    if (!query.dataUpdatedAt) return null;
    const seconds = Math.max(0, Math.round((Date.now() - query.dataUpdatedAt) / 1000));
    return seconds < 5 ? "just now" : `${seconds}s ago`;
  }, [query.dataUpdatedAt]);

  const error = query.error ? errorMessage(query.error) : null;

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
        <IntervalPicker value={interval} onChange={setInterval} />
        <FilterPopover
          filters={filters}
          onChange={setFilters}
          chainOptions={MARKET_CHAINS.map((c) => ({ id: c.id, label: c.shortName }))}
          dexOptions={dexOptions}
          watchlistCount={watchlistKeys.size}
        />
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex h-7 items-center rounded-md border border-line bg-elevated px-1.5 text-[11px]">
            <span className="mr-1.5 text-ink-3">Amount</span>
            <input
              type="text"
              inputMode="decimal"
              value={quickBuy}
              onChange={(event) => setQuickBuy(event.target.value)}
              className="num w-12 bg-transparent text-right text-ink outline-none"
              aria-label="Quick buy amount"
            />
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void query.refetch()}
            aria-label="Refresh market data"
            title="Refresh"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-down/10 px-3 py-2 text-[12px] text-down">
          <span>{error}</span>
          <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}

      {query.data?.partial ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-warn/10 px-3 py-2 text-[11px] text-warn">
          <span>
            {query.data.failures.map((failure) => failure.name).join(", ")} did not respond — rows from other
            chains are shown.
          </span>
        </div>
      ) : null}

      <MarketTable
        pools={query.data?.pools ?? []}
        loading={query.isLoading}
        quickBuyAmount={quickBuy}
        interval={interval}
        filters={filters}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-[11px] text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <Zap className="h-3 w-3 text-brand-bright" />
          {query.data?.pools.length ?? 0} pools · prices overlay the live trade stream
        </span>
        <span suppressHydrationWarning>Updated {updatedLabel ?? "…"}</span>
      </div>
    </div>
  );
}
