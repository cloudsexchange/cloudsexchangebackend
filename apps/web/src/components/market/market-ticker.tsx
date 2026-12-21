"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";
import { subscribeLiveBatched } from "@/lib/client/live-stream";
import type { LiveToken } from "@/lib/market/live";
import { displayMarketCap } from "@/lib/market/plausible";
import { TokenAvatar, Price, Change } from "@/components/common/format";

interface LiveSnapshot {
  tokens: LiveToken[];
}

const TICKER_SIZE = 14;

/**
 * Compact bottom market ticker inspired by FOMO. Seeds from the shared
 * trending snapshot and patches prices/changes from the tab's SSE stream.
 */
export function MarketTicker() {
  const [live, setLive] = useState<Map<string, LiveToken>>(new Map());
  const snapshot = useQuery({
    queryKey: ["market-ticker"],
    queryFn: () => api<LiveSnapshot>(`/api/v1/market/live?view=trending&limit=${TICKER_SIZE}`),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!snapshot.data?.tokens?.length) return;
    setLive(new Map(snapshot.data.tokens.slice(0, TICKER_SIZE).map((t) => [`${t.chain}:${t.tokenAddress}`, t])));
  }, [snapshot.data]);

  useEffect(() => {
    return subscribeLiveBatched((frames) => {
      setLive((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const frame of frames) {
          if (frame.type !== "upsert" || !frame.token) continue;
          const key = `${frame.token.chain}:${frame.token.tokenAddress}`;
          if (!next.has(key)) continue;
          next.set(key, frame.token);
          changed = true;
        }
        return changed ? next : prev;
      });
    });
  }, []);

  const items = useMemo(() => {
    const list = [...live.values()];
    // Rank by display valuation (market cap first, labelled FDV fallback).
    list.sort(
      (a, b) =>
        (displayMarketCap(b.marketCapUsd, b.fdvUsd)?.value ?? 0) -
        (displayMarketCap(a.marketCapUsd, a.fdvUsd)?.value ?? 0),
    );
    return list.slice(0, TICKER_SIZE);
  }, [live]);

  if (items.length === 0) {
    const label = snapshot.isError && !snapshot.isFetching
      ? "Markets unavailable"
      : snapshot.isSuccess
        ? "No live markets"
        : "Markets syncing…";
    return (
      <div className="flex items-center gap-2 text-[11px] text-ink-3" role="status">
        <span>{label}</span>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((token) => {
        const key = `${token.chain}:${token.tokenAddress}`;
        return (
          <Link
            key={key}
            href={`/trade/${token.chain}/${token.tokenAddress}`}
            className="flex shrink-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] transition-colors hover:bg-hover/70"
          >
            <TokenAvatar
              symbol={token.symbol}
              imageUrl={token.imageUrl}
              address={token.tokenAddress}
              size={15}
            />
            <span className="font-medium text-ink">{token.symbol}</span>
            <span className="num text-ink-2">
              <Price value={token.priceUsd} />
            </span>
            <Change value={token.change.h24 ?? token.change.h1} digits={2} className="text-[10px]" />
          </Link>
        );
      })}
    </div>
  );
}
