"use client";

import { useEffect, useRef, useState } from "react";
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
    const es = new EventSource("/api/v1/market/live/stream");
    es.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data) as { type: string; token?: LiveToken };
        if (event.type !== "upsert" || !event.token) return;
        const token = event.token;
        setTokens((prev) => {
          const next = new Map(prev);
          next.set(`${token.chain}:${token.tokenAddress.toLowerCase()}`, token);
          if (next.size > 3000) {
            const entries = [...next.entries()].sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
            for (const [key] of entries.slice(0, next.size - 3000)) next.delete(key);
          }
          return next;
        });
      } catch {
        // ignore malformed frames
      }
    };
    return () => {
      mounted.current = false;
      es.close();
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
