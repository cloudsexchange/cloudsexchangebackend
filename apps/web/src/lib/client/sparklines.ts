"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";
import type { LiveToken } from "@/lib/market/live";

/**
 * Shared mini-chart pipeline for token lists.
 *
 * One batched call to /api/v1/market/enrich covers up to `limit` tokens —
 * the same cached endpoint the market table already uses, so repeated mounts
 * across Trenches/Discovery/watchlists share one upstream fetch per minute.
 * Returns a map keyed `chain:address` -> closing-price series. Components
 * should prefer a token's live `priceHistory` when it has enough points and
 * fall back to this map; an empty/missing entry renders the honest empty
 * state, never a fabricated trend.
 */
export function useTokenSparklines(tokens: LiveToken[], limit = 40): Map<string, number[]> {
  const items = useMemo(
    () => tokens.slice(0, limit).map((t) => `${t.chain}:${t.tokenAddress}`).join(","),
    [tokens, limit],
  );
  const query = useQuery({
    queryKey: ["market-sparklines", items],
    queryFn: () =>
      api<{ items: Record<string, { sparkline?: number[] }> }>(
        `/api/v1/market/enrich?items=${encodeURIComponent(items)}`,
      ),
    enabled: items.length > 0,
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  return useMemo(() => {
    const map = new Map<string, number[]>();
    for (const [key, item] of Object.entries(query.data?.items ?? {})) {
      if (Array.isArray(item.sparkline) && item.sparkline.length > 0) {
        map.set(key, item.sparkline);
      }
    }
    return map;
  }, [query.data]);
}

/** Best available sparkline points for a token: live ticks first, then the shared batch. */
export function sparklinePoints(token: LiveToken, shared: Map<string, number[]>): number[] {
  if (token.priceHistory && token.priceHistory.length >= 2) return token.priceHistory;
  return shared.get(`${token.chain}:${token.tokenAddress}`) ?? [];
}
