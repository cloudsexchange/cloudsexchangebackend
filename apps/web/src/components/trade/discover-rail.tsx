"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Flame, Search } from "lucide-react";
import { api } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import type { LiveToken } from "@/lib/market/live";
import type { EnrichItem } from "@/app/api/v1/market/enrich/route";
import { useLiveTokenMap } from "@/components/market/use-live-tokens";
import {
  DiscoveryFiltersButton,
  livePassesFilters,
  poolPassesFilters,
  useDiscoveryFilters,
  useWatchlistKeys,
} from "@/components/market/discovery-filters";
import { Change, MarketCapValue, TokenAvatar } from "@/components/common/format";
import { MAX_ABS_CHANGE_PCT } from "@/lib/market/sanitize";
import { plausibleUsd } from "@/lib/market/plausible";
import { cn } from "@/lib/utils";

interface PoolsResponse {
  pools: MarketPool[];
}

interface LiveResponse {
  tokens: LiveToken[];
}

type TokenCategory =
  | "trending"
  | "new-pairs"
  | "graduated"
  | "trenches"
  | "all"
  | "watchlist";

const CATEGORIES: { id: TokenCategory; label: string }[] = [
  { id: "trending", label: "Trending" },
  { id: "trenches", label: "Trenches" },
  { id: "new-pairs", label: "New pairs" },
  { id: "graduated", label: "Graduated" },
  { id: "all", label: "All" },
  { id: "watchlist", label: "Watchlist" },
];

/** Pool payloads from legacy cache entries still pass through the same bounds. */
function safePct(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && Math.abs(value) <= MAX_ABS_CHANGE_PCT ? value : null;
}

/**
 * Left token discovery sidebar in Trade:
 * categories (Trending, Trenches, New Pairs, Graduated, All, Watchlist),
 * unified DiscoveryFiltersButton, inline search, and live token list.
 */
export function DiscoverRail({
  chain,
  address,
  className,
}: {
  chain: string;
  address: string;
  className?: string;
}) {
  const live = useLiveTokenMap();
  const [category, setCategory] = useState<TokenCategory>("trending");
  const [filterText, setFilterText] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [filters, setFilters] = useDiscoveryFilters();
  const watchlisted = useWatchlistKeys();

  const liveView =
    category === "new-pairs"
      ? "new-pairs"
      : category === "graduated" || category === "trenches"
        ? "new-tokens"
        : category === "all" || category === "watchlist"
          ? "all"
          : "trending";

  const liveQuery = useQuery({
    queryKey: ["sidebar-live", liveView, chain],
    queryFn: () => api<LiveResponse>(`/api/v1/market/live?view=${liveView}&limit=60`),
    staleTime: 25_000,
    refetchInterval: 45_000,
  });

  const poolFeed = category === "trenches" || category === "new-pairs" ? "new" : "volume";
  const poolsQuery = useQuery({
    queryKey: ["pools", "rail", poolFeed, chain],
    queryFn: () =>
      api<PoolsResponse>(
        `/api/v1/market/pools?feed=${poolFeed}&chains=${encodeURIComponent(chain)}&limit=40`,
      ),
    staleTime: 45_000,
    refetchInterval: 90_000,
  });

  // Security/holders enrichment is only fetched when a filter that needs it
  // is active, so the sidebar stays cheap by default.
  const needsEnrich =
    filters.minHolders.trim() !== "" ||
    filters.minRiskScore.trim() !== "" ||
    filters.maxRiskScore.trim() !== "" ||
    filters.hideRisky;
  const enrichItems = useMemo(() => {
    if (!needsEnrich) return "";
    const items: string[] = [];
    const seenItems = new Set<string>();
    for (const pool of poolsQuery.data?.pools ?? []) {
      const item = `${pool.chain}:${pool.baseToken.address}`;
      if (seenItems.has(item)) continue;
      seenItems.add(item);
      items.push(item);
      if (items.length >= 24) break;
    }
    for (const token of liveQuery.data?.tokens ?? []) {
      if (items.length >= 32) break;
      const item = `${token.chain}:${token.tokenAddress}`;
      if (seenItems.has(item)) continue;
      seenItems.add(item);
      items.push(item);
    }
    return items.join(",");
  }, [needsEnrich, poolsQuery.data, liveQuery.data]);
  const enrichQuery = useQuery({
    queryKey: ["rail-enrich", enrichItems],
    queryFn: () =>
      api<{ items: Record<string, EnrichItem> }>(
        `/api/v1/market/enrich?items=${encodeURIComponent(enrichItems)}&sec=1`,
      ),
    enabled: enrichItems.length > 0,
    staleTime: 180_000,
    retry: 1,
  });

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const out: {
      key: string;
      chain: string;
      address: string;
      name: string;
      symbol: string;
      imageUrl: string | null;
      priceUsd: number | null;
      marketCapUsd: number | null;
      fdvUsd: number | null;
      changeH24: number | null;
      isNew: boolean;
    }[] = [];

    const now = Date.now();
    const enriched = enrichQuery.data?.items;
    const filterCtx = {
      interval: "24h" as const,
      watchlisted,
      now,
      holders: (pool: MarketPool) =>
        enriched?.[`${pool.chain}:${pool.baseToken.address}`]?.holders ?? null,
      securityLevel: (pool: MarketPool) =>
        enriched?.[`${pool.chain}:${pool.baseToken.address}`]?.security?.level ?? null,
      securityScore: (pool: MarketPool) =>
        enriched?.[`${pool.chain}:${pool.baseToken.address}`]?.security?.score ?? null,
    };
    const liveFilterCtx = {
      interval: "24h" as const,
      watchlisted,
      now,
      securityScore: (token: LiveToken) =>
        enriched?.[`${token.chain}:${token.tokenAddress}`]?.security?.score ?? null,
    };

    for (const token of liveQuery.data?.tokens ?? []) {
      const key = `${token.chain}:${token.tokenAddress.toLowerCase()}`;
      if (seen.has(key)) continue;
      if (category === "watchlist" && !watchlisted.has(key)) continue;
      if (!livePassesFilters(token, filters, liveFilterCtx)) continue;
      seen.add(key);
      const fresh = live.get(key);
      const sym = token.symbol && token.symbol !== "?" ? token.symbol : token.tokenAddress.slice(0, 5);
      const createdMs = token.createdAt ? new Date(token.createdAt).getTime() : 0;
      out.push({
        key,
        chain: token.chain,
        address: token.tokenAddress,
        name: token.name || sym,
        symbol: sym,
        imageUrl: fresh?.imageUrl ?? token.imageUrl ?? null,
        priceUsd: fresh?.priceUsd ?? token.priceUsd ?? null,
        // Never silently substitute FDV for market cap: carry both and let
        // <MarketCapValue> label an FDV-only estimate explicitly.
        marketCapUsd: fresh?.marketCapUsd ?? token.marketCapUsd ?? null,
        fdvUsd: fresh?.fdvUsd ?? token.fdvUsd ?? null,
        changeH24: safePct(fresh?.change.h24 ?? token.change.h24 ?? fresh?.change.h1 ?? token.change.h1),
        isNew: createdMs > 0 && now - createdMs < 24 * 3_600_000,
      });
    }

    for (const pool of poolsQuery.data?.pools ?? []) {
      const tokenAddress = pool.baseToken?.address;
      if (!tokenAddress) continue;
      const key = `${pool.chain}:${tokenAddress.toLowerCase()}`;
      if (seen.has(key)) continue;
      if (category === "watchlist" && !watchlisted.has(key)) continue;
      if (!poolPassesFilters(pool, filters, filterCtx)) continue;
      seen.add(key);
      const fresh = live.get(key);
      const sym = pool.baseToken?.symbol && pool.baseToken.symbol !== "?" ? pool.baseToken.symbol : tokenAddress.slice(0, 5);
      const createdMs = pool.createdAt ? new Date(pool.createdAt).getTime() : 0;
      out.push({
        key,
        chain: pool.chain,
        address: tokenAddress,
        name: pool.baseToken?.name || sym,
        symbol: sym,
        imageUrl: fresh?.imageUrl ?? pool.imageUrl ?? null,
        priceUsd: fresh?.priceUsd ?? pool.priceUsd ?? null,
        marketCapUsd: fresh?.marketCapUsd ?? plausibleUsd(pool.marketCapUsd) ?? null,
        fdvUsd: fresh?.fdvUsd ?? plausibleUsd(pool.fdvUsd) ?? null,
        changeH24: safePct(fresh?.change.h24 ?? pool.change.h24),
        isNew: createdMs > 0 && now - createdMs < 24 * 3_600_000,
      });
    }

    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? out.filter(
          (r) =>
            r.symbol.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.address.toLowerCase().includes(q),
        )
      : out;

    return filtered.slice(0, 60);
  }, [liveQuery.data, poolsQuery.data, live, category, filters, watchlisted, filterText, enrichQuery.data]);

  if (collapsed) {
    return (
      <aside className={cn("hidden shrink-0 xl:flex", className)} aria-label="Token list collapsed">
        <div className="flex h-[calc(100dvh-108px)] w-10 flex-col items-center rounded-xl border border-white/[0.06] bg-[#0e0e15] py-2">
          <button
            onClick={() => setCollapsed(false)}
            className="focus-ring grid h-7 w-7 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-white/[0.06] hover:text-ink"
            aria-label="Expand token sidebar"
            title="Expand token sidebar"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      className={cn("hidden min-w-0 shrink-0 lg:block lg:w-[290px] xl:w-[310px]", className)}
      aria-label="Token discovery sidebar"
    >
      <div className="sticky top-[68px] flex h-[calc(100dvh-108px)] flex-col overflow-hidden rounded-xl border border-line bg-panel">
        {/* Header: Title + live count + Unified Filter Button + Collapse */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-line px-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {category === "trenches" ? <Flame className="h-3.5 w-3.5 shrink-0 text-warn" /> : null}
            <span className="truncate text-[12.5px] font-semibold text-ink">
              {category === "trenches" ? "Trenches" : "Markets"}
            </span>
            <span className="num shrink-0 rounded bg-white/[0.06] px-1 py-px text-[9.5px] font-medium text-ink-3">
              {rows.length}
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <DiscoveryFiltersButton filters={filters} onChange={setFilters} />
            <button
              onClick={() => setCollapsed(true)}
              className="focus-ring grid h-7 w-7 place-items-center rounded-md text-ink-3 transition-colors hover:bg-white/[0.06] hover:text-ink"
              aria-label="Collapse token sidebar"
              title="Collapse sidebar"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Categories: segmented pill strip */}
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {CATEGORIES.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setCategory(tab.id)}
              className={cn(
                "focus-ring shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                category === tab.id
                  ? "bg-white/[0.1] text-ink"
                  : "text-ink-3 hover:bg-white/[0.04] hover:text-ink-2",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Inline search */}
        <div className="shrink-0 border-b border-white/[0.05] px-2.5 py-1.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-ink-3" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter tokens…"
              className="h-7 w-full rounded-lg border border-white/[0.06] bg-[#14141f] pl-7 pr-2 text-[11.5px] text-ink placeholder:text-ink-3 focus:border-brand/50 focus:outline-none"
            />
          </div>
        </div>

        {/* Continuous scrollable token list — dense FOMO-style rows */}
        {liveQuery.isLoading && poolsQuery.isLoading && rows.length === 0 ? (
          <div className="space-y-1 p-2" aria-hidden="true">
            {Array.from({ length: 12 }).map((_, index) => (
              <div key={index} className="h-9 animate-pulse rounded-md bg-white/[0.04]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center p-4 text-center">
            <p className="text-[12px] font-medium text-ink-2">No matching tokens</p>
            <p className="mt-1 text-[11px] text-ink-3">
              {category === "watchlist"
                ? "Star tokens in Trade to track them here."
                : "Try adjusting your filters or search query."}
            </p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
            {rows.map((row) => {
              const isSelected =
                row.chain === chain &&
                row.address.toLowerCase() === address.toLowerCase();
              return (
                <li key={row.key}>
                  <Link
                    href={`/trade/${row.chain}/${row.address}`}
                    className={cn(
                      "group focus-ring mx-1 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors",
                      isSelected
                        ? "bg-brand-dim ring-1 ring-brand/40"
                        : "hover:bg-white/[0.045]",
                    )}
                    aria-label={`${row.symbol} — open token page`}
                  >
                    <TokenAvatar
                      symbol={row.symbol}
                      imageUrl={row.imageUrl}
                      address={row.address}
                      chain={row.chain}
                      size={28}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-semibold leading-tight text-ink">
                          {row.symbol}
                        </span>
                        {row.isNew ? (
                          <span className="shrink-0 rounded-sm bg-up/15 px-1 py-px text-[8.5px] font-semibold leading-none text-up">
                            NEW
                          </span>
                        ) : null}
                      </span>
                      <span className="num mt-0.5 block truncate text-[10.5px] leading-tight text-ink-3">
                        {row.name}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[12px] font-medium leading-tight text-ink">
                        <MarketCapValue marketCapUsd={row.marketCapUsd} fdvUsd={row.fdvUsd} />
                      </span>
                      <span className="num mt-0.5 block text-[10.5px] leading-tight">
                        <Change value={row.changeH24} digits={2} />
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
