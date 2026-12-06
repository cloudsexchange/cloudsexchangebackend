import { parseHeliusSwap, SOLANA_DEX_PROGRAMS } from "@clouds/core/solana";
import type { LiveTrade } from "@/lib/market/live";

/**
 * Solana chain-level indexer backed by the Helius enhanced WebSocket API.
 *
 * Subscribes `transactionSubscribe` (jsonParsed, confirmed, non-failed) for
 * the major DEX / aggregator program ids, decodes swap flow from
 * pre/post token-balance deltas owned by the fee payer, and emits normalized
 * LiveTrade events plus new-token hints.
 *
 * Requires HELIUS_API_KEY. Without it the indexer stays off and the market
 * feed degrades to the REST providers.
 *
 * The pure decoding logic lives in `@clouds/core/solana` so the standalone
 * Railway worker (`services/solana-indexer`) interprets transactions exactly
 * the same way. Set `SOLANA_INDEXER_MODE=external` to disable this in-process
 * connection and consume the worker's events from Redis instead.
 */

export { parseHeliusSwap, QUOTE_MINTS, SOLANA_DEX_PROGRAMS } from "@clouds/core/solana";
export type { ParsedSwap } from "@clouds/core/solana";

export interface IndexerHandlers {
  onTrade: (trade: LiveTrade) => void;
  onToken: (chain: string, address: string, source: string) => void;
  onError?: () => void;
  onStatus?: (status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
}

const WS_URL = "wss://mainnet.helius-rpc.com/?api-key=";
const RECONNECT_MS = 5_000;
const MAX_SEEN = 20_000;

export function startSolanaIndexer(
  handlers: IndexerHandlers,
  getSolPriceUsd?: () => Promise<number | null>,
): { stop: () => void } {
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  if (!apiKey || typeof WebSocket === "undefined") {
    handlers.onStatus?.("closed", "HELIUS_API_KEY not configured");
    return { stop: () => undefined };
  }

  const seen = new Set<string>();
  let ws: WebSocket | null = null;
  let stopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reqId = 0;

  const remember = (sig: string) => {
    seen.add(sig);
    if (seen.size > MAX_SEEN) {
      const first = seen.values().next().value;
      if (first) seen.delete(first);
    }
  };

  const connect = () => {
    if (stopped) return;
    handlers.onStatus?.("connecting");
    try {
      ws = new WebSocket(`${WS_URL}${encodeURIComponent(apiKey)}`);
    } catch {
      handlers.onStatus?.("error", "WebSocket constructor failed");
      handlers.onError?.();
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      handlers.onStatus?.("open");
      for (const program of SOLANA_DEX_PROGRAMS) {
        reqId += 1;
        try {
          ws?.send(JSON.stringify({
            jsonrpc: "2.0",
            id: reqId,
            method: "transactionSubscribe",
            params: [{
              accountInclude: [program.id],
              failed: false,
              transactionDetails: "full",
              commitment: "confirmed",
              encoding: "jsonParsed",
            }],
          }));
        } catch {
          handlers.onError?.();
        }
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          method?: string;
          params?: { result?: { signature?: string; transaction?: unknown; meta?: unknown; blockTime?: number } };
        };
        if (msg.method !== "transactionNotification") return;
        const result = msg.params?.result;
        const signature = result?.signature;
        const tx = result?.transaction;
        if (!signature || !tx || seen.has(signature)) return;
        remember(signature);

        void (async () => {
          const solPrice = getSolPriceUsd ? await getSolPriceUsd().catch(() => null) : null;
          const swap = parseHeliusSwap({ signature, blockTime: result?.blockTime, transaction: (tx as { transaction?: unknown }).transaction ?? tx, meta: (tx as { meta?: unknown }).meta }, solPrice);
          if (!swap) return;
          const mint = swap.tokenMint;
          const blockTime = result?.blockTime;
          const timestamp = blockTime ? new Date(blockTime * 1000).toISOString() : new Date().toISOString();
          const trade: LiveTrade = {
            chain: "solana",
            tokenAddress: mint,
            poolAddress: null,
            txHash: signature,
            side: swap.side,
            priceUsd: swap.tokenUi > 0 ? swap.quoteUi / swap.tokenUi : null,
            volumeUsd: swap.quoteUi,
            baseAmount: swap.tokenUi,
            quoteAmount: swap.quoteUi,
            wallet: swap.wallet,
            timestamp,
            ingestedAt: new Date().toISOString(),
          };
          handlers.onTrade(trade);
          handlers.onToken("solana", mint, "helius");
        })();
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
      try { ws?.close(); } catch { /* ignore */ }
      ws = null;
    },
  };
}
