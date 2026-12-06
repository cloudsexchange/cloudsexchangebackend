import {
  decodeSolanaTransaction,
  SOLANA_SUBSCRIBE_PROGRAMS,
  type HeliusTransaction,
} from "@clouds/core/solana";
import type { LiveTrade } from "@/lib/market/live";

/**
 * In-process Solana indexer for local development and single-instance deploys.
 *
 * Uses the free-tier standard `logsSubscribe` + `getTransaction` pipeline — the
 * same decoding module as the Railway worker (`@clouds/core/solana`), so both
 * paths interpret a transaction identically. It never uses Helius'
 * `transactionSubscribe`, which requires a paid plan.
 *
 * In production the standalone Railway worker owns this socket. Set
 * `SOLANA_INDEXER_MODE=external` to disable this connection and consume the
 * worker's Redis feed instead.
 */

export {
  decodeSolanaTransaction,
  parseHeliusSwap,
  QUOTE_MINTS,
  SOLANA_DEX_PROGRAMS,
  SOLANA_LAUNCHPADS,
  SOLANA_WATCH_PROGRAMS,
} from "@clouds/core/solana";
export type { DecodedSolanaEvent, ParsedSwap } from "@clouds/core/solana";

export interface IndexerHandlers {
  onTrade: (trade: LiveTrade) => void;
  onToken: (chain: string, address: string, source: string) => void;
  onDiscovery?: (event: {
    chain: string;
    tokenAddress: string;
    poolAddress: string | null;
    type: string;
    at: number | null;
  }) => void;
  onError?: () => void;
  onStatus?: (status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
}

const RECONNECT_MS = 5_000;
const MAX_SEEN = 50_000;
const MAX_QUEUE = 500;
const CONCURRENCY = 4;
const TX_ATTEMPTS = 3;
const PRICE_CACHE_MS = 30_000;
/** Hard ceiling on getTransaction calls started per second (free-tier budget). */
const MAX_RPS = Math.max(1, Math.min(50, Number(process.env.SOLANA_INDEXER_MAX_RPS) || 5));

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function startSolanaIndexer(
  handlers: IndexerHandlers,
  getSolPriceUsd?: () => Promise<number | null>,
): { stop: () => void } {
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  if (!apiKey || typeof WebSocket === "undefined") {
    handlers.onStatus?.("closed", "HELIUS_API_KEY not configured");
    return { stop: () => undefined };
  }

  const wsUrl = process.env.HELIUS_WS_URL?.trim()
    || `wss://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
  const rpcUrl = process.env.HELIUS_RPC_URL?.trim()
    || `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;

  const seen = new Set<string>();
  const pending = new Set<string>();
  const queue: { signature: string; receivedAt: number }[] = [];
  /** Timestamps of getTransaction calls started in the last second. */
  const requestTimes: number[] = [];
  let rateRetryScheduled = false;
  let active = 0;
  let ws: WebSocket | null = null;
  let stopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reqId = 0;
  let priceCache: { value: number | null; at: number } = { value: null, at: 0 };

  const remember = (signature: string) => {
    seen.add(signature);
    if (seen.size <= MAX_SEEN) return;
    const oldest = seen.values().next().value;
    if (oldest) seen.delete(oldest);
  };

  async function solPrice(): Promise<number | null> {
    if (Date.now() - priceCache.at < PRICE_CACHE_MS) return priceCache.value;
    if (!getSolPriceUsd) return null;
    try {
      const value = await getSolPriceUsd();
      priceCache = { value, at: Date.now() };
      return value;
    } catch {
      return priceCache.value;
    }
  }

  async function fetchTransaction(signature: string): Promise<HeliusTransaction | null> {
    // Newer Solana transaction versions exist; the RPC rejects requests whose
    // maxSupportedTransactionVersion is too low with -32015 and tells us the
    // version it needs, so climb on demand instead of failing the fetch.
    let maxVersion = 0;
    for (let attempt = 1; attempt <= TX_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(rpcUrl, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTransaction",
            params: [signature, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: maxVersion }],
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (response.status === 429) throw new Error("rate_limited");
        if (!response.ok) throw new Error(`http_${response.status}`);
        const body = (await response.json()) as { result?: HeliusTransaction | null; error?: { code?: number; message?: string } };
        if (body.error) {
          const suggested = /maxSupportedTransactionVersion":\s*(\d+)/.exec(body.error.message ?? "");
          if (suggested && Number(suggested[1]) > maxVersion) {
            maxVersion = Number(suggested[1]);
            attempt -= 1;
            continue;
          }
          throw new Error(body.error.message ?? "rpc_error");
        }
        if (body.result) return body.result;
        throw new Error("not_found");
      } catch {
        if (attempt >= TX_ATTEMPTS) return null;
        await sleep(250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 200));
      }
    }
    return null;
  }

  async function processSignature(signature: string, receivedAt: number): Promise<void> {
    const tx = await fetchTransaction(signature);
    if (!tx) {
      handlers.onError?.();
      return;
    }
    const price = await solPrice();
    let events;
    try {
      events = decodeSolanaTransaction(
        { ...tx, signature },
        price,
        new Date(receivedAt).toISOString(),
      );
    } catch {
      handlers.onError?.();
      return;
    }

    for (const event of events) {
      if (event.category === "swap" && event.tokenMint && event.side) {
        const timestamp = typeof event.blockTime === "number"
          ? new Date(event.blockTime * 1_000).toISOString()
          : new Date(receivedAt).toISOString();
        const trade: LiveTrade = {
          chain: "solana",
          tokenAddress: event.tokenMint,
          poolAddress: event.poolAddress,
          txHash: event.signature,
          side: event.side,
          priceUsd: event.priceUsd,
          volumeUsd: event.quoteUi,
          baseAmount: event.tokenUi,
          quoteAmount: event.quoteUi,
          wallet: event.wallet,
          timestamp,
          ingestedAt: new Date().toISOString(),
        };
        handlers.onTrade(trade);
        handlers.onToken("solana", event.tokenMint, "helius");
        continue;
      }
      if (event.category === "discovery" && event.tokenMint) {
        handlers.onDiscovery?.({
          chain: "solana",
          tokenAddress: event.tokenMint,
          poolAddress: event.poolAddress,
          type: event.type,
          at: typeof event.blockTime === "number" ? event.blockTime * 1_000 : receivedAt,
        });
        handlers.onToken("solana", event.tokenMint, `helius:${event.type.toLowerCase()}`);
      }
    }
  }

  function pump(): void {
    if (stopped) return;
    while (active < CONCURRENCY && queue.length > 0) {
      const now = Date.now();
      while (requestTimes.length > 0 && now - requestTimes[0] > 1_000) requestTimes.shift();
      if (requestTimes.length >= MAX_RPS) {
        // Rate window is full — retry shortly so queued signatures are not
        // stranded when no new notifications arrive. One pending retry at a
        // time keeps a saturated window from stacking timers.
        if (!rateRetryScheduled) {
          rateRetryScheduled = true;
          setTimeout(() => {
            rateRetryScheduled = false;
            pump();
          }, 200);
        }
        return;
      }
      requestTimes.push(now);
      const job = queue.shift()!;
      active += 1;
      void processSignature(job.signature, job.receivedAt).finally(() => {
        pending.delete(job.signature);
        active -= 1;
        pump();
      });
    }
  }

  function enqueue(signature: string, receivedAt: number): void {
    if (stopped || pending.has(signature)) return;
    if (queue.length >= MAX_QUEUE) {
      const oldest = queue.shift();
      if (oldest) pending.delete(oldest.signature);
    }
    pending.add(signature);
    queue.push({ signature, receivedAt });
    pump();
  }

  const connect = () => {
    if (stopped) return;
    handlers.onStatus?.("connecting");
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      handlers.onStatus?.("error", "WebSocket constructor failed");
      handlers.onError?.();
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      handlers.onStatus?.("open");
      for (const program of SOLANA_SUBSCRIBE_PROGRAMS) {
        reqId += 1;
        try {
          ws?.send(JSON.stringify({
            jsonrpc: "2.0",
            id: reqId,
            method: "logsSubscribe",
            params: [{ mentions: [program.id] }, { commitment: "confirmed" }],
          }));
        } catch {
          handlers.onError?.();
        }
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          method?: string;
          result?: unknown;
          error?: unknown;
          params?: {
            result?: {
              context?: { slot?: number };
              value?: { signature?: string; err?: unknown; logs?: string[] };
            };
          };
        };
        if (msg.method === undefined && typeof msg.id === "number") {
          if (msg.error) handlers.onError?.();
          return;
        }
        if (msg.method !== "logsNotification") return;
        const value = msg.params?.result?.value;
        const signature = value?.signature;
        if (!signature || value?.err || seen.has(signature)) return;
        remember(signature);
        enqueue(signature, Date.now());
      } catch {
        handlers.onError?.();
      }
    };

    ws.onerror = () => {
      handlers.onStatus?.("error", "WebSocket error");
      handlers.onError?.();
    };
    ws.onclose = () => {
      ws = null;
      if (!stopped) {
        handlers.onStatus?.("closed", "reconnecting");
        scheduleReconnect();
      }
    };
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_MS);
  };

  connect();
  return {
    stop: () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      queue.length = 0;
      pending.clear();
      try { ws?.close(); } catch { /* ignore */ }
      ws = null;
    },
  };
}
