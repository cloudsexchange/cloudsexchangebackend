import type { LiveTrade } from "./live";

export interface PumpPortalHandlers {
  onTrade: (trade: LiveTrade) => void;
  onDiscovery: (event: {
    chain: string;
    tokenAddress: string;
    poolAddress: string | null;
    type: string;
    at: number | null;
  }) => void;
  onStatus?: (status: "connecting" | "open" | "error" | "closed" | "notice", detail?: string) => void;
}

const DEFAULT_URL = "wss://pumpportal.fun/api/data";
const RECONNECT_MS = 5_000;
const MAX_WATCH_MINTS = 300;
const TRADE_WATCH_TTL_MS = 30 * 60_000;
const SUBSCRIBE_CHUNK = 100;
const MAX_SEEN = 50_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Frontend PumpPortal WebSocket client for instant pump.fun real-time data.
 *
 * Subscribes to new-token and migration discovery feeds plus metered per-token
 * trade watches. Events are normalized into the same LiveTrade / discovery
 * shape the Helius indexer emits, so they flow through the identical store
 * and SSE path with no consumer changes.
 *
 * PumpPortal is the primary real-time trade source for Solana; GeckoTerminal
 * and DexScreener remain for PFPs, backup prices, OHLCV, and non-pump.fun
 * chains. Helius stays as a backup chain indexer.
 */
export function startPumpPortalFeed(
  handlers: PumpPortalHandlers,
  apiKey: string | null,
): { stop: () => void } {
  let socket: WebSocket | null = null;
  let stopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let watchTimer: ReturnType<typeof setInterval> | null = null;
  /** mint -> expiry ms for the metered trade subscription. */
  const watched = new Map<string, number>();
  /** Mints currently covered by subscribeTokenTrade on the live socket. */
  const subscribed = new Set<string>();
  const seenSigs = new Set<string>();
  const seenMints = new Set<string>();
  let tradeWatchBlockedUntil = 0;
  let reconcileQueued = false;

  const status = (next: "connecting" | "open" | "error" | "closed" | "notice", detail?: string) => {
    handlers.onStatus?.(next, detail);
  };

  const endpoint = (): string => {
    if (!apiKey) return DEFAULT_URL;
    const sep = DEFAULT_URL.includes("?") ? "&" : "?";
    return `${DEFAULT_URL}${sep}api-key=${encodeURIComponent(apiKey)}`;
  };

  const pruneWatched = (): void => {
    const now = Date.now();
    for (const [mint, expiry] of watched) {
      if (expiry <= now) watched.delete(mint);
    }
    if (watched.size <= MAX_WATCH_MINTS) return;
    const byExpiry = [...watched.entries()].sort((a, b) => a[1] - b[1]);
    for (const [mint] of byExpiry.slice(0, watched.size - MAX_WATCH_MINTS)) {
      watched.delete(mint);
    }
  };

  const reconcileWatches = (): void => {
    reconcileQueued = false;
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
    if (!mint || typeof mint !== "string") return;
    watched.set(mint, Date.now() + TRADE_WATCH_TTL_MS);
    if (watched.size > MAX_WATCH_MINTS * 2) pruneWatched();
    reconcileQueued = true;
    setTimeout(() => reconcileWatches(), 250).unref?.();
  };

  const scheduleReconnect = (): void => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_MS);
  };

  const connect = (): void => {
    if (stopped) return;
    status("connecting");
    try {
      socket = new WebSocket(endpoint());
    } catch (error) {
      status("error", error instanceof Error ? error.message : String(error));
      scheduleReconnect();
      return;
    }

    socket.onopen = () => {
      status("open");
      try {
        socket?.send(JSON.stringify({ method: "subscribeNewToken" }));
        socket?.send(JSON.stringify({ method: "subscribeMigration" }));
      } catch {
        // close handler reschedules
      }
      reconcileWatches();
    };

    socket.onmessage = (event: MessageEvent): void => {
      try {
        handleFrame(JSON.parse(event.data));
      } catch {
        // malformed frame — ignore, never crash the feed
      }
    };

    socket.onerror = (): void => {
      status("error", "WebSocket error");
    };

    socket.onclose = (): void => {
      status("closed");
      socket = null;
      if (!stopped) scheduleReconnect();
    };
  };

  const handleFrame = (raw: unknown): void => {
    if (!raw || typeof raw !== "object") return;
    const frame = raw as Record<string, unknown>;

    const notice = frame["message"];
    if (typeof notice === "string") {
      status("notice", notice.slice(0, 160));
      if (notice.includes("funded with at least")) {
        tradeWatchBlockedUntil = Date.now() + 5 * 60_000;
      }
      return;
    }

    const mint = (frame["mint"] ?? frame["tokenMint"]) as string | undefined;
    if (!mint || typeof mint !== "string") return;

    const signature = typeof frame["signature"] === "string" ? (frame["signature"] as string) : null;
    const blockTime = typeof frame["blockTime"] === "number" ? (frame["blockTime"] as number) : null;

    // Trade prints: txType is "buy"/"sell" on subscribeTokenTrade frames.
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
      handlers.onTrade(trade);
      return;
    }

    // Every pump.fun mint we see — creation or migration — joins the metered
    // trade watch so launches get real-time swap coverage.
    watchMint(mint);

    // Dedupe: new-token events by mint, everything else by signature.
    const isMigration = frame["txType"] === "migrate" || frame["txType"] === "migration" || Boolean(frame["pool"]);
    const dedupeKey = isMigration ? (signature ?? mint) : mint;
    const seenSet = isMigration ? seenSigs : seenMints;
    if (seenSet.has(dedupeKey)) return;
    seenSet.add(dedupeKey);
    if (seenSet.size > MAX_SEEN) {
      const first = seenSet.values().next().value;
      if (first != null) seenSet.delete(first);
    }

    handlers.onDiscovery({
      chain: "solana",
      tokenAddress: mint,
      poolAddress: (typeof frame["pool"] === "string" ? frame["pool"] : typeof frame["bondingCurveKey"] === "string" ? frame["bondingCurveKey"] : null) ?? null,
      type: isMigration ? "NEW_POOL" : "NEW_TOKEN",
      at: blockTime != null ? blockTime * 1_000 : null,
    });
  };

  connect();

  const stop = (): void => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (watchTimer) clearInterval(watchTimer);
    try {
      socket?.close(1000, "shutdown");
    } catch {
      // ignore
    }
    socket = null;
    watched.clear();
    subscribed.clear();
    seenSigs.clear();
    seenMints.clear();
  };

  return { stop };
}
