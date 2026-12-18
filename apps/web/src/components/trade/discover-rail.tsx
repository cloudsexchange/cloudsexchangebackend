"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useLiveTokenMap } from "@/components/market/use-live-tokens";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { cn } from "@/lib/utils";

/**
 * Left discovery column of the token page. Fed by the shared SSE token map
 * (`useLiveTokenMap`), so it costs no extra API calls and updates in place as
 * prices move. Rows are ranked by 24h volume, then recency, and always exclude
 * the token already open in the centre column.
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
  const tokens = useLiveTokenMap();

  const rows = useMemo(() => {
    const current = address.toLowerCase();
    return [...tokens.values()]
      .filter(
        (token) =>
          token.chain === chain &&
          token.tokenAddress.toLowerCase() !== current &&
          token.priceUsd != null &&
          token.priceUsd > 0,
      )
      .sort((a, b) => {
        const volume = (b.volume.h24 ?? 0) - (a.volume.h24 ?? 0);
        if (volume !== 0) return volume;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .slice(0, 16);
  }, [tokens, chain, address]);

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
          <p className="px-3 py-6 text-center text-[11px] leading-relaxed text-ink-3">
            Waiting for live market data…
          </p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto overscroll-contain">
            {rows.map((token) => {
              const symbol = token.symbol && token.symbol !== "?" ? token.symbol : token.tokenAddress.slice(0, 4);
              return (
                <li key={`${token.chain}:${token.tokenAddress}`}>
                  <Link
                    href={`/trade/${token.chain}/${token.tokenAddress}`}
                    className="focus-ring flex items-center gap-2 px-2.5 py-2 transition-colors hover:bg-hover/60"
                    aria-label={`${symbol} — open token page`}
                  >
                    <TokenAvatar
                      symbol={token.symbol}
                      imageUrl={token.imageUrl}
                      address={token.tokenAddress}
                      size={26}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium leading-tight text-ink">
                        {symbol}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-ink-3">
                        <Price value={token.priceUsd} />
                      </span>
                    </span>
                    <Change value={token.change.h24} className="shrink-0 text-[11px]" />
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
