"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import { useLiveTokenMap } from "@/components/market/use-live-tokens";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { cn } from "@/lib/utils";

interface PoolsResponse {
  pools: MarketPool[];
}

/**
 * Left discovery column of the token page.
 *
 * Ranking comes from the provider pool feed (one cached request, shared with
 * the Discover tables through the same query family), while prices and 24h
 * change are overlaid from the shared SSE token map so the column moves in
 * place without polling. Rows always exclude the token open in the centre.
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
  const query = useQuery({
    queryKey: ["pools", "rail", chain],
    queryFn: () =>
      api<PoolsResponse>(
        `/api/v1/market/pools?feed=volume&chains=${encodeURIComponent(chain)}&limit=24`,
      ),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const rows = useMemo(() => {
    const current = address.toLowerCase();
    const pools = query.data?.pools ?? [];
    const seen = new Set<string>();
    const out: {
      key: string;
      chain: string;
      address: string;
      symbol: string | null;
      imageUrl: string | null;
      priceUsd: number | null;
      changeH24: number | null;
    }[] = [];
    for (const pool of pools) {
      const tokenAddress = pool.baseToken?.address;
      if (!tokenAddress) continue;
      const key = `${pool.chain}:${tokenAddress.toLowerCase()}`;
      if (tokenAddress.toLowerCase() === current || seen.has(key)) continue;
      seen.add(key);
      const fresh = live.get(key);
      out.push({
        key,
        chain: pool.chain,
        address: tokenAddress,
        symbol: pool.baseToken?.symbol ?? fresh?.symbol ?? null,
        imageUrl: fresh?.imageUrl ?? pool.imageUrl ?? null,
        priceUsd: fresh?.priceUsd ?? pool.priceUsd ?? null,
        changeH24: fresh?.change.h24 ?? pool.change.h24 ?? null,
      });
      if (out.length >= 16) break;
    }
    return out;
  }, [query.data, live, address]);

  return (
    <aside className={cn("hidden min-w-0 xl:block", className)} aria-label="Discover other tokens">
      <div className="panel sticky top-[68px] flex max-h-[calc(100dvh-84px)] flex-col overflow-hidden">
        <header className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
          <h2 className="text-[12px] font-medium tracking-wide text-ink-2">Discover</h2>
          <Link
            href="/discover"
            className="focus-ring inline-flex items-center gap-0.5 rounded text-[11px] text-ink-3 transition-colors hover:text-ink"
          >
            All
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </header>

        {rows.length === 0 ? (
          <div className="space-y-2 p-2" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-9 animate-pulse rounded-md bg-elevated/60" />
            ))}
          </div>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto overscroll-contain">
            {rows.map((row) => {
              const symbol =
                row.symbol && row.symbol !== "?" ? row.symbol : row.address.slice(0, 4);
              return (
                <li key={row.key}>
                  <Link
                    href={`/trade/${row.chain}/${row.address}`}
                    className="focus-ring flex items-center gap-2 px-2.5 py-2 transition-colors hover:bg-hover/60"
                    aria-label={`${symbol} — open token page`}
                  >
                    <TokenAvatar
                      symbol={row.symbol}
                      imageUrl={row.imageUrl}
                      address={row.address}
                      size={26}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium leading-tight text-ink">
                        {symbol}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-ink-3">
                        <Price value={row.priceUsd} />
                      </span>
                    </span>
                    <Change value={row.changeH24} className="shrink-0 text-[11px]" />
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
