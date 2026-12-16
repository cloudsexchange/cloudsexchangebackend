import WebSocket from "ws";
import type { DecodedSolanaEvent } from "@clouds/core/solana";

/**
 * PumpPortal Data API — free pump.fun discovery feed.
 *
 * One shared WebSocket subscribes to `subscribeNewToken` and
 * `subscribeMigration`. Events are normalized into the same
 * DecodedSolanaEvent shape the Helius/public-RPC pipeline emits, so they
 * flow through the identical Redis -> Vercel path with no consumer changes.
 *
 * subscribeTokenTrade is free and emits every pump.fun / PumpSwap swap in
 * real time — it is the primary trade source while RPC WebSockets are down.
 * subscribeAccountTrade (per-wallet tracking) is metered and NOT used.
 */

export interface PumpPortalConfig {
  /** Full WS URL; api-key is appended when pumpportalApiKey is set. */
  url: string;
  apiKey: string | null;
  enabled: boolean;
  /** SOL/USD reference price for converting quote amounts to USD. */
  solPriceUsd?: () => number | null;
  /** Ceiling on metered per-token trade subscriptions (default 300). */
  maxWatchMints?: number;
}

export interface PumpPortalHandlers {
  /** Called for every normalized discovery event (already deduplicated). */
  onEvent: (event: DecodedSolanaEvent) => void;
  onStatus?: (status: "connecting" | "open" | "closed" | "error" | "notice", detail?: string) => void;
}

interface PumpPortalFrame {
  signature?: string;
  mint?: string;
  tokenMint?: string;
  traderPublicKey?: string;
  txType?: string;
  bondingCurveKey?: string;
  pool?: string;
  blockTime?: number;
  slot?: number;
  solAmount?: number | string;
  tokenAmount?: number | string;
}

const SUBSCRIPTIONS = ["subscribeNewToken", "subscribeMigration"] as const;
/**
 * subscribeTokenTrade is per-token and metered (0.01 SOL / 10k events), so
 * it cannot be a firehose. We watch mints discovered in the last
 * WATCH_TTL_MS — exactly the launch window Trenches/Discover surfaces —
 * capped at MAX_WATCH_MINTS, and unsubscribe as they age out.
 */
const TRADE_WATCH_TTL_MS = 30 * 60_000;
const MAX_WATCH_MINTS = 300;
const WATCH_RECONCILE_MS = 20_000;
const SUBSCRIBE_CHUNK = 100;
const MAX_SEEN_MINTS = 50_000;
const MAX_SEEN_SIGS = 50_000;

export class PumpPortalFeed {
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private seenMints = new Set<string>();
  private seenSigs = new Set<string>();
  /** mint -> expiry ms for the metered trade subscription. */
  private watched = new Map<string, number>();
  /** Mints currently covered by subscribeTokenTrade on the live socket. */
  private subscribed = new Set<string>();
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileQueued = false;
  /** PumpPortal rejects paid subscriptions until the linked wallet holds
   * >=0.02 SOL; while blocked we stop sending subscribes entirely so every
   * new mint doesn't earn another rejection notice. */
  private tradeWatchBlockedUntil = 0;

  constructor(
    private readonly config: PumpPortalConfig,
    private readonly handlers: PumpPortalHandlers,
  ) {}

  start(): void {
    if (!this.config.enabled || this.stopped) return;
    this.connect();
  }

  /** Watch-list ceiling; env-tunable so Redis cost scales with the plan. */
  private get maxWatchMints(): number {
    return this.config.maxWatchMints ?? MAX_WATCH_MINTS;
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    try {
      this.socket?.close(1000, "shutdown");
    } catch {
      // ignore
    }
    this.socket = null;
    this.subscribed.clear();
    if (!this.watchTimer) {
      this.watchTimer = setInterval(() => this.reconcileWatches(), WATCH_RECONCILE_MS);
    }
  }

  private endpoint(): string {
    if (!this.config.apiKey) return this.config.url;
    const sep = this.config.url.includes("?") ? "&" : "?";
    return `${this.config.url}${sep}api-key=${encodeURIComponent(this.config.apiKey)}`;
  }

  private connect(): void {
    if (this.stopped) return;
    this.handlers.onStatus?.("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.endpoint(), { handshakeTimeout: 15_000 });
    } catch (error) {
      this.handlers.onStatus?.("error", error instanceof Error ? error.message : String(error));
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.on("open", () => {
      this.attempt = 0;
      this.handlers.onStatus?.("open");
      for (const method of SUBSCRIPTIONS) {
        try {
          socket.send(JSON.stringify({ method }));
        } catch {
          // close handler reschedules
        }
      }
      // Re-establish per-token trade watches on the fresh socket.
      this.reconcileWatches();
    });

    socket.on("message", (data) => {
      try {
        this.handleFrame(JSON.parse(data.toString()));
      } catch {
        // malformed frame — ignore, never crash the worker
      }
    });

    socket.on("error", (error) => {
      this.handlers.onStatus?.("error", error.message);
    });

    socket.on("close", (code, reason) => {
      this.handlers.onStatus?.("closed", `${code} ${reason.toString()}`.trim());
      this.socket = null;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.attempt += 1;
    const base = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempt - 1, 5));
    const delay = base + Math.floor(Math.random() * 500);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /**
   * Mark a mint for the metered per-token trade stream. Called for every
   * pump.fun discovery (internally) and can be called externally for mints
   * found through the RPC decode path.
   */
  watchMint(mint: string): void {
    if (!mint || typeof mint !== "string") return;
    this.watched.set(mint, Date.now() + TRADE_WATCH_TTL_MS);
    if (this.watched.size > this.maxWatchMints * 2) this.pruneWatched();
    this.reconcileQueued = true;
    // Reconcile soon so fresh launches get trade coverage immediately
    // instead of waiting for the next tick.
    setTimeout(() => this.reconcileWatches(), 250).unref?.();
  }

  private pruneWatched(): void {
    const now = Date.now();
    for (const [mint, expiry] of this.watched) {
      if (expiry <= now) this.watched.delete(mint);
    }
    if (this.watched.size <= this.maxWatchMints) return;
    const byExpiry = [...this.watched.entries()].sort((a, b) => a[1] - b[1]);
    for (const [mint] of byExpiry.slice(0, this.watched.size - this.maxWatchMints)) {
      this.watched.delete(mint);
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(payload));
    } catch {
      // close handler reschedules
    }
  }

  /** Diff watched vs subscribed and push subscribe/unsubscribe frames. */
  private reconcileWatches(): void {
    this.reconcileQueued = false;
    if (Date.now() < this.tradeWatchBlockedUntil) return;
    const now = Date.now();
    this.pruneWatched();
    const desired = new Set(this.watched.keys());
    const added = [...desired].filter((m) => !this.subscribed.has(m));
    const removed = [...this.subscribed].filter((m) => !desired.has(m));
    for (let i = 0; i < added.length; i += SUBSCRIBE_CHUNK) {
      this.send({ method: "subscribeTokenTrade", keys: added.slice(i, i + SUBSCRIBE_CHUNK) });
    }
    for (let i = 0; i < removed.length; i += SUBSCRIBE_CHUNK) {
      this.send({ method: "unsubscribeTokenTrade", keys: removed.slice(i, i + SUBSCRIBE_CHUNK) });
    }
    for (const m of added) this.subscribed.add(m);
    for (const m of removed) this.subscribed.delete(m);
    if (added.length || removed.length) {
      this.handlers.onStatus?.("notice", `trade-watch +${added.length} -${removed.length} (watched=${desired.size})`);
    }
  }

  private remember(set: Set<string>, value: string): boolean {
    if (set.has(value)) return false;
    set.add(value);
    if (set.size > MAX_SEEN_MINTS) {
      const first = set.values().next().value;
      if (first) set.delete(first);
    }
    return true;
  }

  private handleFrame(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const frame = raw as PumpPortalFrame;

    // Server-side notices (subscription acks, rejections like the funded-key
    // requirement on subscribeTokenTrade) arrive as {message} frames. They
    // carry no mint, so without this they would be silently dropped.
    const notice = (frame as { message?: unknown }).message;
    if (typeof notice === "string") {
      this.handlers.onStatus?.("notice", notice.slice(0, 160));
      if (notice.includes("funded with at least")) {
        this.tradeWatchBlockedUntil = Date.now() + 5 * 60_000;
      }
      return;
    }

    const mint = frame.mint ?? frame.tokenMint;
    if (!mint || typeof mint !== "string") return;

    const signature = typeof frame.signature === "string" ? frame.signature : null;
    const observedAt = new Date().toISOString();
    const blockTime = typeof frame.blockTime === "number" ? frame.blockTime : null;

    // Trade prints: txType is "buy"/"sell" on subscribeTokenTrade frames.
    // Dedupe by signature — the same mint trades continuously.
    if (frame.txType === "buy" || frame.txType === "sell") {
      if (!signature || !this.remember(this.seenSigs, signature)) return;
      const solAmount = Number(frame.solAmount);
      const tokenAmount = Number(frame.tokenAmount);
      if (!Number.isFinite(solAmount) || !Number.isFinite(tokenAmount) || tokenAmount <= 0) return;
      const solPrice = this.config.solPriceUsd?.() ?? null;
      const quoteUsd = solPrice != null && Number.isFinite(solPrice) ? solAmount * solPrice : null;
      const event: DecodedSolanaEvent = {
        type: frame.txType === "buy" ? "BUY" : "SELL",
        category: "swap",
        signature,
        slot: typeof frame.slot === "number" ? frame.slot : null,
        blockTime,
        program: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
        programLabel: "pumpfun",
        tokenMint: mint,
        poolAddress: typeof frame.pool === "string" ? frame.pool : typeof frame.bondingCurveKey === "string" ? frame.bondingCurveKey : null,
        side: frame.txType,
        wallet: typeof frame.traderPublicKey === "string" ? frame.traderPublicKey : null,
        tokenUi: tokenAmount,
        quoteUi: quoteUsd,
        priceUsd: quoteUsd != null ? quoteUsd / tokenAmount : null,
        observedAt,
      };
      this.handlers.onEvent(event);
      return;
    }

    // Every pump.fun mint we see — creation or migration — joins the
    // metered trade watch so launches get real-time swap coverage.
    this.watchMint(mint);

    // Dedupe: new-token events by mint, everything else by signature.
    const isMigration = frame.txType === "migrate" || frame.txType === "migration" || Boolean(frame.pool);
    const dedupeKey = isMigration ? (signature ?? mint) : mint;
    const seenSet = isMigration ? this.seenSigs : this.seenMints;
    if (!this.remember(seenSet, dedupeKey)) return;
    if (signature && !isMigration) this.remember(this.seenSigs, signature);

    const event: DecodedSolanaEvent = {
      type: isMigration ? "NEW_POOL" : "NEW_TOKEN",
      category: "discovery",
      signature: signature ?? `pumpportal:${mint}`,
      slot: typeof frame.slot === "number" ? frame.slot : null,
      blockTime,
      program: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
      programLabel: "pumpfun",
      tokenMint: mint,
      poolAddress: typeof frame.pool === "string" ? frame.pool : typeof frame.bondingCurveKey === "string" ? frame.bondingCurveKey : null,
      side: null,
      wallet: typeof frame.traderPublicKey === "string" ? frame.traderPublicKey : null,
      tokenUi: null,
      quoteUi: null,
      priceUsd: null,
      observedAt,
    };
    this.handlers.onEvent(event);
  }
}
