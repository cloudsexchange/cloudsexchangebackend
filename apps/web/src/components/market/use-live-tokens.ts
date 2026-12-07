"use client";

import { useEffect, useRef, useState } from "react";
import { subscribeLiveBatched } from "@/lib/client/live-stream";
import type { LiveToken } from "@/lib/market/live";

/**
 * Shared subscription to the live market SSE stream. Returns a map of
 * chain:address -> latest LiveToken so provider-fed tables can overlay live
 * prices, market caps and sparklines without waiting for the next poll.
 * Only tokens the ingestion engine is actively tracking appear here.
 */
export function useLiveTokenMap(): Map<string, LiveToken> {
  const [tokens, setTokens] = useState<Map<string, LiveToken>>(new Map());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    // Frames arrive one per event — batch them so a busy flush costs one
    // Map rebuild per ~200ms instead of one per event.
    const pending = new Map<string, LiveToken>();
    const unsubscribe = subscribeLiveBatched((frames) => {
      for (const event of frames) {
        if (event.type !== "upsert" || !event.token) continue;
        const token = event.token;
        pending.set(`${token.chain}:${token.tokenAddress.toLowerCase()}`, token);
      }
      if (pending.size === 0) return;
      const batch = new Map(pending);
      pending.clear();
      setTokens((prev) => {
        const next = new Map(prev);
        for (const [key, token] of batch) next.set(key, token);
        if (next.size > 3000) {
          const entries = [...next.entries()].sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
          for (const [key] of entries.slice(0, next.size - 3000)) next.delete(key);
        }
        return next;
      });
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  return tokens;
}

/** Live overlay freshness window — older records fall back to provider data. */
export function liveIsFresh(token: LiveToken | undefined, maxAgeMs = 90_000): token is LiveToken {
  if (!token) return false;
  const age = Date.now() - new Date(token.updatedAt).getTime();
  return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}
