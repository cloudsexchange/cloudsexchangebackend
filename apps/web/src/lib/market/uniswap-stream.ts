import WebSocket from "ws";

/**
 * Uniswap Stream client — live `price.token.{chainId}.{address}` topics over
 * one authenticated WebSocket (wss://rpc.uniswap.org/stream, x-api-key header).
 *
 * Server-side only: the API key never reaches the browser. The feed supports
 * dynamic topic sets (subscribe diffs), automatic reconnect with backoff,
 * and honors the server's `reconnect` frame by rotating before the ~1h
 * connection lifetime expires. Max 500 topics per connection; we cap lower.
 */

const STREAM_URL = "wss://rpc.uniswap.org/stream";
/** Stream hard limit is 500 topics/connection; stay under it. */
export const UNISWAP_MAX_TOPICS = 450;
/** Server announces reconnect ~30s ahead; we rotate on the frame anyway. */
const PING_MS = 30_000;
const MAX_BACKOFF_MS = 60_000;

export interface UniswapPriceUpdate {
  chainId: number;
  tokenAddress: string;
  priceUsd: number;
  /** ISO timestamp Uniswap priced the token (payload `priceTime`). */
  priceTime: string;
}

export interface UniswapStreamHandlers {
  onPrice: (update: UniswapPriceUpdate) => void;
  onStatus?: (status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
}

export function uniswapTopic(chainId: number, tokenAddress: string): string {
  return `price.token.${chainId}.${tokenAddress.toLowerCase()}`;
}

/** Parse a `price.token.*` topic back into chain id + token address. */
export function parseUniswapTopic(topic: string): { chainId: number; tokenAddress: string } | null {
  const match = /^price\.token\.(\d+)\.(0x[0-9a-fA-F]{40})$/.exec(topic);
  if (!match) return null;
  return { chainId: Number(match[1]), tokenAddress: match[2].toLowerCase() };
}

export class UniswapStreamFeed {
  private ws: WebSocket | null = null;
  private apiKey: string;
  private handlers: UniswapStreamHandlers;
  private wanted = new Set<string>();
  private subscribed = new Set<string>();
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private nextId = 1;
  private lastError = "";

  constructor(apiKey: string, handlers: UniswapStreamHandlers) {
    this.apiKey = apiKey;
    this.handlers = handlers;
  }

  /** Replace the desired topic set; diffs are sent on the live connection. */
  setTopics(topics: Iterable<string>): void {
    this.wanted = new Set(topics);
    if (this.subscribed.size === 0 || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const toAdd = [...this.wanted].filter((t) => !this.subscribed.has(t));
    const toRemove = [...this.subscribed].filter((t) => !this.wanted.has(t));
    if (toAdd.length > 0) this.sendSubscribe(toAdd);
    if (toRemove.length > 0) this.sendUnsubscribe(toRemove);
  }

  start(): void {
    if (this.stopped) return;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    try {
      this.ws?.close();
    } catch {
      // already closed
    }
    this.ws = null;
  }

  private connect(): void {
    if (this.stopped) return;
    this.attempt += 1;
    this.handlers.onStatus?.("connecting", `attempt ${this.attempt}`);
    const ws = new WebSocket(STREAM_URL, { headers: { "x-api-key": this.apiKey } });
    this.ws = ws;

    ws.on("open", () => {
      this.attempt = 0;
      this.lastError = "";
      this.subscribed.clear();
      // "from":"last" delivers each topic's latest price immediately so a
      // fresh subscription doesn't wait ~30s for the next publish.
      const topics = [...this.wanted].slice(0, UNISWAP_MAX_TOPICS).map((t) => ({ t, from: "last" }));
      if (topics.length > 0) {
        ws.send(JSON.stringify({ op: "subscribe", id: this.nextId++, topics }));
      }
      this.pingTimer = setInterval(() => {
        try {
          if (ws.readyState === WebSocket.OPEN) ws.ping();
        } catch {
          // close handler schedules reconnect
        }
      }, PING_MS);
      this.handlers.onStatus?.("open", `${this.wanted.size} topics`);
    });

    ws.on("message", (data: WebSocket.RawData) => {
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(data.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (frame.op === "reconnect") {
        // Server rotates connections ~hourly; move to a fresh socket.
        this.recycle("server reconnect notice");
        return;
      }
      if (frame.op === "ack") {
        const ok = Array.isArray(frame.ok) ? (frame.ok as unknown[]) : [];
        const err = Array.isArray(frame.err) ? (frame.err as { t?: string }[]) : [];
        for (const entry of ok) {
          const t = typeof entry === "string" ? entry : (entry as { t?: string })?.t;
          if (typeof t === "string") this.subscribed.add(t);
        }
        for (const entry of err) {
          if (entry?.t) this.subscribed.delete(entry.t);
          const msg = (entry as { msg?: string })?.msg;
          if (msg) this.lastError = msg.slice(0, 120);
        }
        return;
      }
      // Data frame: { t: topic, d: { chainId, base:{address}, price, priceTime } }
      const topic = typeof frame.t === "string" ? frame.t : null;
      const payload = frame.d as Record<string, unknown> | undefined;
      if (!topic || !payload) return;
      const parsed = parseUniswapTopic(topic);
      if (!parsed) return;
      const price = Number(payload.price);
      const priceTime = typeof payload.priceTime === "string" ? payload.priceTime : null;
      if (!Number.isFinite(price) || price <= 0 || !priceTime) return;
      this.handlers.onPrice({
        chainId: parsed.chainId,
        tokenAddress: parsed.tokenAddress,
        priceUsd: price,
        priceTime,
      });
    });

    ws.on("error", (error) => {
      this.lastError = error.message.slice(0, 160);
      this.handlers.onStatus?.("error", this.lastError);
    });

    ws.on("close", () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.subscribed.clear();
      if (this.stopped) {
        this.handlers.onStatus?.("closed");
        return;
      }
      this.handlers.onStatus?.("closed", "reconnecting");
      this.scheduleReconnect();
    });
  }

  private sendSubscribe(topics: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ op: "subscribe", id: this.nextId++, topics }));
  }

  private sendUnsubscribe(topics: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ op: "unsubscribe", id: this.nextId++, topics }));
  }

  /** Graceful rotation: close current socket; the close handler reschedules. */
  private recycle(reason: string): void {
    try {
      this.ws?.close();
    } catch {
      // ignore — close event drives reconnect
    }
    void reason;
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(this.attempt, 6));
    const delay = base + Math.floor(Math.random() * 500);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
