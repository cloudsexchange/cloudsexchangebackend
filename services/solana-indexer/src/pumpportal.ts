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

const SUBSCRIPTIONS = ["subscribeNewToken", "subscribeMigration", "subscribeTokenTrade"] as const;
const MAX_SEEN_MINTS = 50_000;
const MAX_SEEN_SIGS = 50_000;

export class PumpPortalFeed {
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private seenMints = new Set<string>();
  private seenSigs = new Set<string>();

  constructor(
    private readonly config: PumpPortalConfig,
    private readonly handlers: PumpPortalHandlers,
  ) {}

  start(): void {
    if (!this.config.enabled || this.stopped) return;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      this.socket?.close(1000, "shutdown");
    } catch {
      // ignore
    }
    this.socket = null;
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
