"use client";

import { useEffect, useRef, useCallback } from "react";
import type { LiveTrade } from "@/lib/market/live";
import { api } from "@/lib/client";

/**
 * Client-side PumpPortal WebSocket hook.
 *
 * Runs in the browser (Vercel serverless cannot maintain a long-lived WS
 * connection). Connects to wss://pumpportal.fun/api/data, subscribes to
 * new-token and migration discovery plus metered per-token trade watches.
 * Every trade is posted to /api/v1/market/pumpportal/trade so it gets
 * recorded server-side and broadcast to all clients via SSE.
 *
 * The API key is read from NEXT_PUBLIC_PUMPPORTAL_API_KEY (must be set in
 * Vercel environment variables).
 */
export function usePumpPortal(): { connected: boolean; status: string } {
  const statusRef = useRef<string>("idle");

  const setStatus = useCallback((next: string) => {
    statusRef.current = next;
  }, []);

  const apiKey =
    typeof process !== "undefined" && process.env.NEXT_PUBLIC_PUMPPORTAL_API_KEY
      ? process.env.NEXT_PUBLIC_PUMPPORTAL_API_KEY
      : null;

  useEffect(() => {

    if (!apiKey) {
      setStatus("no-api-key");
      return;
    }

    const endpoint = `wss://pumpportal.fun/api/data?api-key=${encodeURIComponent(apiKey)}`;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const watched = new Map<string, number>();
    const subscribed = new Set<string>();
    const seenSigs = new Set<string>();
    const seenMints = new Set<string>();
    const MAX_WATCH_MINTS = 300;
    const TRADE_WATCH_TTL_MS = 30 * 60_000;
    const SUBSCRIBE_CHUNK = 100;
    const MAX_SEEN = 50_000;
    let tradeWatchBlockedUntil = 0;

    const connect = (): void => {
      try {
        socket = new WebSocket(endpoint);
      } catch {
        setStatus("error");
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        setStatus("open");
        try {
          socket?.send(JSON.stringify({ method: "subscribeNewToken" }));
          socket?.send(JSON.stringify({ method: "subscribeMigration" }));
          reconcileWatches();
        } catch {
          // close handler reschedules
        }
      };

      socket.onmessage = (event: MessageEvent): void => {
        try {
          handleFrame(JSON.parse(event.data));
        } catch {
          // ignore malformed frames
        }
      };

      socket.onerror = (): void => {
        setStatus("error");
      };

      socket.onclose = (): void => {
        setStatus("closed");
        socket = null;
        scheduleReconnect();
      };
    };

    const scheduleReconnect = (): void => {
      if (reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, 5000);
    };

    const pruneWatched = (): void => {
      const now = Date.now();
      for (const [mint, expiry] of watched) {
        if (expiry <= now) watched.delete(mint);
      }
      if (watched.size > MAX_WATCH_MINTS) {
        const byExpiry = [...watched.entries()].sort((a, b) => a[1] - b[1]);
        for (const [mint] of byExpiry.slice(0, watched.size - MAX_WATCH_MINTS)) {
          watched.delete(mint);
        }
      }
    };

    const reconcileWatches = (): void => {
      if (Date.now() < tradeWatchBlockedUntil) return;
      pruneWatched();
      const desired = new Set(watched.keys());
      const added = [...desired].filter((m) => !subscribed.has(m));
      const removed = [...subscribed].filter((m) => !desired.has(m));
      for (let i = 0; i < added.length; i += SUBSCRIBE_CHUNK) {
        socket?.send(JSON.stringify({ method: "subscribeTokenTrade", keys: added.slice(i, i + SUBSCRIBE_CHUNK) }));
      }
      for (let i = 0; i < removed.length; i += SUBSCRIBE_CHUNK) {
        socket?.send(JSON.stringify({ method: "unsubscribeTokenTrade", keys: removed.slice(i, i + SUBSCRIBE_CHUNK) }));
      }
      for (const m of added) subscribed.add(m);
      for (const m of removed) subscribed.delete(m);
    };

    const watchMint = (mint: string): void => {
      if (!mint) return;
      watched.set(mint, Date.now() + TRADE_WATCH_TTL_MS);
      setTimeout(() => reconcileWatches(), 250).unref?.();
    };

    const postTrade = async (trade: LiveTrade): Promise<void> => {
      try {
        await api("/api/v1/market/pumpportal/trade", {
          method: "POST",
          body: JSON.stringify(trade),
        });
      } catch {
        // server may be temporarily unavailable — trade is lost, acceptable
      }
    };

    const postDiscovery = async (event: {
      chain: string;
      tokenAddress: string;
      poolAddress: string | null;
      type: string;
      at: number | null;
    }): Promise<void> => {
      try {
        await api("/api/v1/market/pumpportal/discovery", {
          method: "POST",
          body: JSON.stringify(event),
        });
      } catch {
        // ignore
      }
    };

    const handleFrame = (raw: unknown): void => {
      if (!raw || typeof raw !== "object") return;
      const frame = raw as Record<string, unknown>;

      const notice = frame["message"];
      if (typeof notice === "string") {
        setStatus("notice");
        if (notice.includes("funded with at least")) {
          tradeWatchBlockedUntil = Date.now() + 5 * 60_000;
        }
        return;
      }

      const mint = (frame["mint"] ?? frame["tokenMint"]) as string | undefined;
      if (!mint || typeof mint !== "string") return;

      const signature = typeof frame["signature"] === "string" ? (frame["signature"] as string) : null;
      const blockTime = typeof frame["blockTime"] === "number" ? (frame["blockTime"] as number) : null;

      // Trade prints
      if (frame["txType"] === "buy" || frame["txType"] === "sell") {
        if (!signature || seenSigs.has(signature)) return;
        seenSigs.add(signature);
        if (seenSigs.size > MAX_SEEN) {
          const first = seenSigs.values().next().value;
          if (first != null) seenSigs.delete(first);
        }

        const solAmount = Number(frame["solAmount"]);
        const tokenAmount = Number(frame["tokenAmount"]);
        if (!Number.isFinite(solAmount) || !Number.isFinite(tokenAmount) || tokenAmount <= 0) return;

        const trade: LiveTrade = {
          chain: "solana",
          tokenAddress: mint,
          poolAddress: (typeof frame["pool"] === "string" ? frame["pool"] : typeof frame["bondingCurveKey"] === "string" ? frame["bondingCurveKey"] : null) ?? null,
          txHash: signature,
          side: frame["txType"] as "buy" | "sell",
          priceUsd: null,
          volumeUsd: null,
          baseAmount: tokenAmount,
          quoteAmount: solAmount,
          wallet: typeof frame["traderPublicKey"] === "string" ? (frame["traderPublicKey"] as string) : null,
          timestamp: new Date().toISOString(),
          ingestedAt: new Date().toISOString(),
        };
        void postTrade(trade);
        return;
      }

      // Discovery: new mint or migration — join metered trade watch
      watchMint(mint);

      const isMigration = frame["txType"] === "migrate" || frame["txType"] === "migration" || Boolean(frame["pool"]);
      const dedupeKey = isMigration ? (signature ?? mint) : mint;
      const seenSet = isMigration ? seenSigs : seenMints;
      if (seenSet.has(dedupeKey)) return;
      seenSet.add(dedupeKey);
      if (seenSet.size > MAX_SEEN) {
        const first = seenSet.values().next().value;
        if (first != null) seenSet.delete(first);
      }

      void postDiscovery({
        chain: "solana",
        tokenAddress: mint,
        poolAddress: (typeof frame["pool"] === "string" ? frame["pool"] : typeof frame["bondingCurveKey"] === "string" ? frame["bondingCurveKey"] : null) ?? null,
        type: isMigration ? "NEW_POOL" : "NEW_TOKEN",
        at: blockTime != null ? blockTime * 1_000 : null,
      });
    };

    connect();

    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { socket?.close(1000, "shutdown"); } catch { /* ignore */ }
      socket = null;
      watched.clear();
      subscribed.clear();
      seenSigs.clear();
      seenMints.clear();
    };
  }, [apiKey, setStatus]);

  return {
    connected: statusRef.current === "open",
    status: statusRef.current,
  };
}
