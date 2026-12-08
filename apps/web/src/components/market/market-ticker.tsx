"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";
import { subscribeLiveBatched } from "@/lib/client/live-stream";
import type { LiveToken } from "@/lib/market/live";
import { TokenAvatar, Price, Change } from "@/components/common/format";

interface LiveSnapshot {
  tokens: LiveToken[];
}

const TICKER_SIZE = 14;

/**
 * Global market ticker below the header. Seeds from the shared trending
 * snapshot, then patches prices/changes from the tab's single SSE stream —
 * no extra requests, no per-token polling.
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
    list.sort((a, b) => (b.marketCapUsd ?? b.fdvUsd ?? 0) - (a.marketCapUsd ?? a.fdvUsd ?? 0));
    return list.slice(0, TICKER_SIZE);
  }, [live]);

  if (items.length === 0) return null;

  return (
    <div className="flex h-9 shrink-0 items-center gap-4 overflow-x-auto border-b border-line bg-surface/60 px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((token) => {
        const key = `${token.chain}:${token.tokenAddress}`;
        return (
          <Link
            key={key}
            href={`/trade/${token.chain}/${token.tokenAddress}`}
            className="flex shrink-0 items-center gap-1.5 text-[11px] transition-opacity hover:opacity-80"
          >
            <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={16} />
            <span className="font-medium text-ink">{token.symbol}</span>
            <span className="num text-ink-2"><Price value={token.priceUsd} /></span>
            <Change value={token.change.h24 ?? token.change.h1} digits={1} className="text-[10px]" />
          </Link>
        );
      })}
    </div>
  );
}
