import { keccak256, toBytes } from "viem";
import type { LiveToken, LiveTrade } from "@/lib/market/live";

/**
 * EVM chain-level indexer backed by Alchemy WebSockets.
 *
 * Two subscriptions per chain:
 *  - `eth_subscribe logs` on Uniswap V2 factory contracts for PairCreated —
 *    the earliest reliable signal of a new liquidity pool.
 *  - `eth_subscribe logs` on a capped set of watched pair contracts for the
 *    V2-style `Swap` event — decoded into normalized LiveTrade prints.
 *
 * Requires ALCHEMY_API_KEY. Pair coverage is capped per chain (newest pairs
 * win) to stay inside free-tier compute limits; REST providers remain the
 * fallback for pairs outside the watch set.
 */

export interface EvmIndexerHandlers {
  onToken: (chain: string, address: string, source: string, hint?: Partial<LiveToken>) => void;
  onTrade?: (trade: LiveTrade) => void;
  onError?: () => void;
  onStatus?: (chain: string, status: "connecting" | "open" | "error" | "closed", detail?: string) => void;
}

/** Alchemy network slug per Clouds chain (mirrors balances config). */
export const ALCHEMY_NETWORKS: Record<string, string> = {
  ethereum: "eth-mainnet",
  base: "base-mainnet",
  bsc: "bnb-mainnet",
  arbitrum: "arb-mainnet",
  polygon: "polygon-mainnet",
  optimism: "opt-mainnet",
  avalanche: "avax-mainnet",
};

/** Uniswap V2 factory deployments per chain. */
export const UNISWAP_V2_FACTORIES: Record<string, string> = {
  ethereum: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
  base: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
  bsc: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
  arbitrum: "0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9",
  polygon: "0x9e5A52f57b3038F1B8EeE45F28b3C1967e22799C",
  optimism: "0x0c3c1c532F1e39EdF36BE9Fe0bE1410313E074Bf",
  avalanche: "0x9e5A52f57b3038F1B8EeE45F28b3C1967e22799C",
};

const WS_BASE = "wss://";
const WS_HOST = ".g.alchemy.com/v2/";
const RECONNECT_MS = 8_000;
/** Max pair contracts watched per chain — bounds Alchemy compute usage. */
const MAX_WATCHED_PAIRS = 40;

/** Wrapped-native addresses used to skip the quote side of a new pair. */
export const WRAPPED_NATIVE: Record<string, string> = {
  ethereum: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  base: "0x4200000000000000000000000000000000000006",
  bsc: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  arbitrum: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
  polygon: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
  optimism: "0x4200000000000000000000000000000000000006",
  avalanche: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
};

/** Major stablecoins per chain — treated as ~$1 quote legs for pricing. */
const STABLECOINS: Record<string, string[]> = {
  ethereum: [
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
    "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT
  ],
  base: [
    "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // USDC
  ],
  bsc: [
    "0x55d398326f99059fF775485246999027B3197955", // USDT
    "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", // USDC
  ],
  arbitrum: [
    "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", // USDC
    "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", // USDT
  ],
  polygon: [
    "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", // USDC
    "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", // USDT
  ],
  optimism: [
    "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", // USDC
    "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", // USDT
  ],
  avalanche: [
    "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", // USDC
    "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7", // USDT
  ],
};

export const PAIR_CREATED_TOPIC = keccak256(
  toBytes("PairCreated(address,address,address,uint256)"),
);

/** Uniswap V2 / PancakeSwap V2 / SushiSwap Swap event signature. */
export const SWAP_TOPIC = keccak256(
  toBytes("Swap(address,uint256,uint256,uint256,uint256,address)"),
);

export interface PairCreatedLog {
  chain: string;
  token0: string;
  token1: string;
  pair: string;
  factory: string;
  txHash: string;
  blockNumber: string;
}

function topicAddress(topic: string | undefined): string | null {
  if (!topic || topic.length < 42) return null;
  return `0x${topic.slice(-40)}`;
}

/** Decode a PairCreated log entry. Returns null for unrelated logs. */
export function decodePairCreated(chain: string, log: unknown): PairCreatedLog | null {
  if (!log || typeof log !== "object") return null;
  const l = log as {
    address?: string;
    topics?: string[];
    data?: string;
    transactionHash?: string;
    blockNumber?: string;
  };
  if (!l.topics || l.topics.length < 3) return null;
  if (l.topics[0]?.toLowerCase() !== PAIR_CREATED_TOPIC.toLowerCase()) return null;
  const token0 = topicAddress(l.topics[1]);
  const token1 = topicAddress(l.topics[2]);
  if (!token0 || !token1 || !l.transactionHash) return null;
  const pair = l.data && l.data.length >= 66 ? `0x${l.data.slice(26, 66)}` : "";
  return {
    chain,
    token0,
    token1,
    pair,
    factory: l.address ?? "",
    txHash: l.transactionHash,
    blockNumber: l.blockNumber ?? "0",
  };
}

export interface SwapLog {
  chain: string;
  pair: string;
  sender: string;
  to: string;
  amount0In: bigint;
  amount1In: bigint;
  amount0Out: bigint;
  amount1Out: bigint;
  txHash: string;
  blockNumber: string;
  logIndex: string | null;
}

/** Decode a V2-style Swap log. Returns null for unrelated logs. */
export function decodeSwapLog(chain: string, log: unknown): SwapLog | null {
  if (!log || typeof log !== "object") return null;
  const l = log as {
    address?: string;
    topics?: string[];
    data?: string;
    transactionHash?: string;
    blockNumber?: string;
    logIndex?: string;
    transactionLogIndex?: string;
  };
  if (!l.topics || l.topics.length < 3) return null;
  if (l.topics[0]?.toLowerCase() !== SWAP_TOPIC.toLowerCase()) return null;
  if (!l.data || l.data.length < 2 + 64 * 4) return null;
  const word = (i: number) => BigInt(`0x${l.data!.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
  return {
    chain,
    pair: (l.address ?? "").toLowerCase(),
    sender: topicAddress(l.topics[1]) ?? "",
    to: topicAddress(l.topics[2]) ?? "",
    amount0In: word(0),
    amount1In: word(1),
    amount0Out: word(2),
    amount1Out: word(3),
    txHash: l.transactionHash ?? "",
    blockNumber: l.blockNumber ?? "0",
    logIndex: l.logIndex ?? l.transactionLogIndex ?? null,
  };
}

export interface DecodedEvmTrade {
  tokenAddress: string;
  quoteAddress: string;
  side: "buy" | "sell";
  baseAmount: number | null;
  quoteAmount: number | null;
  priceUsd: number | null;
  volumeUsd: number | null;
  quoteIsStable: boolean;
}

/**
 * Turn a decoded Swap log + pair token mapping into a trade print.
 * Base token = the side that is not wrapped-native or a known stablecoin.
 * USD values are only produced when the quote leg is a stablecoin — never
 * fabricated for native-quoted pairs.
 */
export function decodeEvmTrade(
  swap: SwapLog,
  token0: string,
  token1: string,
  baseDecimals: number | null,
  quoteDecimals: number | null,
  /** USD price of the chain's wrapped-native asset; enables USD pricing for
   * WETH/WBNB-quoted pairs instead of only stablecoin-quoted ones. */
  nativePriceUsd: number | null = null,
): DecodedEvmTrade | null {
  const norm = (a: string) => a.toLowerCase();
  const q0 = isQuoteToken(swap.chain, token0);
  const q1 = isQuoteToken(swap.chain, token1);
  // Exactly one side must be a recognizable quote asset.
  if (q0 === q1) return null;
  const baseIsToken0 = !q0;
  const base = baseIsToken0 ? token0 : token1;
  const quote = baseIsToken0 ? token1 : token0;
  const baseIn = baseIsToken0 ? swap.amount0In : swap.amount1In;
  const baseOut = baseIsToken0 ? swap.amount0Out : swap.amount1Out;
  const quoteIn = baseIsToken0 ? swap.amount1In : swap.amount0In;
  const quoteOut = baseIsToken0 ? swap.amount1Out : swap.amount0Out;

  // Base leaving the pool (Out) = trader bought; base entering (In) = sold.
  const side: "buy" | "sell" = baseOut > 0n ? "buy" : baseIn > 0n ? "sell" : "buy";
  if (baseIn === 0n && baseOut === 0n) return null;

  const toUi = (raw: bigint, decimals: number | null) =>
    decimals == null ? null : Number(raw) / 10 ** decimals;

  const baseAmount = toUi(baseIn + baseOut, baseDecimals);
  const quoteAmount = toUi(quoteIn + quoteOut, quoteDecimals);
  const quoteIsStable = isStablecoin(swap.chain, quote);
  const quoteIsNative = norm(quote) === WRAPPED_NATIVE[swap.chain]?.toLowerCase();
  // USD notional: stablecoins are ~$1; wrapped-native legs convert through the
  // chain's native reference price when one is available.
  const quoteUsd = quoteIsStable
    ? quoteAmount
    : quoteIsNative && nativePriceUsd != null && Number.isFinite(nativePriceUsd) && nativePriceUsd > 0
      ? quoteAmount != null ? quoteAmount * nativePriceUsd : null
      : null;
  const priceUsd =
    quoteUsd != null && baseAmount != null && baseAmount > 0 ? quoteUsd / baseAmount : null;

  return {
    tokenAddress: norm(base),
    quoteAddress: norm(quote),
    side,
    baseAmount,
    quoteAmount,
    priceUsd,
    volumeUsd: quoteUsd,
    quoteIsStable,
  };
}

function isQuoteToken(chain: string, address: string): boolean {
  const a = address.toLowerCase();
  return a === WRAPPED_NATIVE[chain]?.toLowerCase() || isStablecoin(chain, address);
}

function isStablecoin(chain: string, address: string): boolean {
  const a = address.toLowerCase();
  return (STABLECOINS[chain] ?? []).some((s) => s.toLowerCase() === a);
}

interface ChainState {
  ws: WebSocket | null;
  reqId: number;
  swapSubId: string | null;
  factorySubId: string | null;
  /** pair address (lowercase) -> token0/token1 */
  pairTokens: Map<string, { token0: string; token1: string }>;
  /** watched pair addresses, insertion-ordered for LRU eviction */
  watched: string[];
  watchedSet: Set<string>;
  resubTimer: ReturnType<typeof setTimeout> | null;
  /** `${chain}:${token}` -> decimals */
  decimals: Map<string, number>;
  decimalsPending: Map<string, Promise<number | null>>;
  /** `${chain}:${blockNumber}` -> ISO timestamp */
  blockTimes: Map<string, string>;
  blockTimesPending: Map<string, Promise<string | null>>;
  seenSwaps: Set<string>;
  /** Pairs whose token0/token1 lookup failed — skip re-calling per swap log. */
  failedPairs: Set<string>;
}

const MAX_SEEN_SWAPS = 30_000;
const DECIMALS_SELECTOR = "0x313ce567"; // decimals()
const TOKEN0_SELECTOR = "0x0dfe1681"; // token0()
const TOKEN1_SELECTOR = "0xd21220a7"; // token1()

export function startEvmIndexer(
  handlers: EvmIndexerHandlers,
  seedPairs?: () => { chain: string; pair: string }[],
  /** USD price of each chain's wrapped-native asset, refreshed by the caller.
   * Enables price/volume on WETH/WBNB-quoted pairs, not just stablecoin ones. */
  nativePriceUsd?: (chain: string) => number | null,
): { stop: () => void } {
  const apiKey = process.env.ALCHEMY_API_KEY?.trim();
  if (!apiKey || typeof WebSocket === "undefined") {
    return { stop: () => undefined };
  }

  const states = new Map<string, ChainState>();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;

  const chains = Object.keys(ALCHEMY_NETWORKS).filter((c) => UNISWAP_V2_FACTORIES[c]);

  const stateFor = (chain: string): ChainState => {
    let s = states.get(chain);
    if (!s) {
      s = {
        ws: null,
        reqId: 0,
        swapSubId: null,
        factorySubId: null,
        pairTokens: new Map(),
        watched: [],
        watchedSet: new Set(),
        resubTimer: null,
        decimals: new Map(),
        decimalsPending: new Map(),
        blockTimes: new Map(),
        blockTimesPending: new Map(),
        seenSwaps: new Set(),
        failedPairs: new Set(),
      };
      states.set(chain, s);
    }
    return s;
  };

  /** Minimal JSON-RPC request/response correlation over the chain socket. */
  const pendingRpc = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  // Ids must be unique across ALL chains — pendingRpc is shared, and each
  // ChainState.reqId starts at 0, so per-chain counters collided and silently
  // overwrote each other's pending calls.
  let globalReqId = 1_000_000;
  const nextRpcId = () => ++globalReqId;
  const rpc = (ws: WebSocket, s: ChainState, method: string, params: unknown[]): Promise<unknown> => {
    const id = nextRpcId();
    return new Promise((resolve, reject) => {
      pendingRpc.set(id, { resolve, reject });
      try {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      } catch (e) {
        pendingRpc.delete(id);
        reject(e);
      }
      setTimeout(() => {
        if (pendingRpc.delete(id)) reject(new Error("rpc timeout"));
      }, 8_000);
    });
  };

  const callHex = async (chain: string, to: string, data: string): Promise<string | null> => {
    const network = ALCHEMY_NETWORKS[chain];
    const s = stateFor(chain);
    if (!s.ws) return null;
    try {
      const res = (await rpc(s.ws, s, "eth_call", [{ to, data }, "latest"])) as { result?: string };
      return typeof res?.result === "string" ? res.result : null;
    } catch {
      return null;
    }
  };

  const addressFromCall = (hex: string | null): string | null => {
    if (!hex || hex.length < 66) return null;
    return `0x${hex.slice(-40)}`;
  };

  const fetchPairTokens = async (chain: string, pair: string): Promise<{ token0: string; token1: string } | null> => {
    const [t0, t1] = await Promise.all([
      callHex(chain, pair, TOKEN0_SELECTOR),
      callHex(chain, pair, TOKEN1_SELECTOR),
    ]);
    const token0 = addressFromCall(t0);
    const token1 = addressFromCall(t1);
    if (!token0 || !token1) return null;
    return { token0, token1 };
  };

  const decimalsFor = async (chain: string, token: string): Promise<number | null> => {
    const s = stateFor(chain);
    const key = `${chain}:${token.toLowerCase()}`;
    const cached = s.decimals.get(key);
    if (cached != null) return cached;
    let pending = s.decimalsPending.get(key);
    if (!pending) {
      pending = (async () => {
        const hex = await callHex(chain, token, DECIMALS_SELECTOR);
        const n = hex && hex.length >= 66 ? Number(BigInt(hex)) : NaN;
        const value = Number.isFinite(n) && n >= 0 && n <= 36 ? n : null;
        if (value != null) s.decimals.set(key, value);
        return value;
      })();
      s.decimalsPending.set(key, pending);
      void pending.finally(() => s.decimalsPending.delete(key));
    }
    return pending;
  };

  const blockTimeFor = async (chain: string, blockNumber: string): Promise<string | null> => {
    const s = stateFor(chain);
    const key = `${chain}:${blockNumber}`;
    const cached = s.blockTimes.get(key);
    if (cached) return cached;
    let pending = s.blockTimesPending.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const res = (await rpc(s.ws as WebSocket, s, "eth_getBlockByNumber", [blockNumber, false])) as {
            result?: { timestamp?: string };
          };
          const ts = res?.result?.timestamp;
          if (!ts) return null;
          const iso = new Date(parseInt(ts, 16) * 1000).toISOString();
          if (s.blockTimes.size > 2000) s.blockTimes.clear();
          s.blockTimes.set(key, iso);
          return iso;
        } catch {
          return null;
        }
      })();
      s.blockTimesPending.set(key, pending);
      void pending.finally(() => s.blockTimesPending.delete(key));
    }
    return pending;
  };

  /** Add a pair to the watch set (LRU, capped) and schedule a resubscribe. */
  const watchPair = (chain: string, pair: string, token0?: string, token1?: string) => {
    const s = stateFor(chain);
    const p = pair.toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(p)) return;
    if (token0 && token1) s.pairTokens.set(p, { token0, token1 });
    if (s.watchedSet.has(p)) {
      // refresh recency
      s.watched = s.watched.filter((w) => w !== p);
      s.watched.push(p);
    } else {
      s.watched.push(p);
      s.watchedSet.add(p);
      while (s.watched.length > MAX_WATCHED_PAIRS) {
        const evicted = s.watched.shift();
        if (evicted) {
          s.watchedSet.delete(evicted);
          s.pairTokens.delete(evicted);
        }
      }
    }
    if (!s.resubTimer) {
      s.resubTimer = setTimeout(() => {
        s.resubTimer = null;
        void resubscribeSwaps(chain);
      }, 1_500);
      timers.push(s.resubTimer);
    }
  };

  const subscribeLogs = (chain: string, filter: Record<string, unknown>): Promise<string | null> => {
    const s = stateFor(chain);
    const ws = s.ws;
    if (!ws) return Promise.resolve(null);
    const id = nextRpcId();
    return new Promise((resolve) => {
      pendingRpc.set(id, {
        resolve: (v) => resolve(((v as { result?: string })?.result) ?? null),
        reject: () => resolve(null),
      });
      try {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "eth_subscribe", params: ["logs", filter] }));
      } catch {
        pendingRpc.delete(id);
        resolve(null);
      }
      setTimeout(() => {
        if (pendingRpc.delete(id)) resolve(null);
      }, 8_000);
    });
  };

  const unsubscribe = (chain: string, subId: string | null) => {
    const s = stateFor(chain);
    if (!subId || !s.ws) return;
    try {
      s.ws.send(JSON.stringify({ jsonrpc: "2.0", id: nextRpcId(), method: "eth_unsubscribe", params: [subId] }));
    } catch { /* ignore */ }
  };

  const resubscribeSwaps = async (chain: string) => {
    const s = stateFor(chain);
    if (!s.ws || s.watched.length === 0) {
      unsubscribe(chain, s.swapSubId);
      s.swapSubId = null;
      return;
    }
    unsubscribe(chain, s.swapSubId);
    s.swapSubId = null;
    const subId = await subscribeLogs(chain, { address: [...s.watched], topics: [SWAP_TOPIC] });
    if (subId) s.swapSubId = subId;
  };

  const emitSwap = async (chain: string, rawLog: unknown) => {
    const s = stateFor(chain);
    const swap = decodeSwapLog(chain, rawLog);
    if (!swap || !swap.txHash) return;
    const dedupe = `${chain}:${swap.txHash}:${swap.logIndex ?? swap.pair}`;
    if (s.seenSwaps.has(dedupe)) return;
    s.seenSwaps.add(dedupe);
    if (s.seenSwaps.size > MAX_SEEN_SWAPS) {
      const first = s.seenSwaps.values().next().value;
      if (first) s.seenSwaps.delete(first);
    }

    const tokens = s.pairTokens.get(swap.pair);
    if (!tokens) {
      // Pair discovered before this process saw its PairCreated log — resolve
      // token0/token1 once via eth_call, then decode. Failed lookups are
      // remembered so a busy unknown pair cannot spam eth_call per log.
      if (s.failedPairs.has(swap.pair)) return;
      const resolved = await fetchPairTokens(chain, swap.pair);
      if (resolved) s.pairTokens.set(swap.pair, resolved);
      else {
        s.failedPairs.add(swap.pair);
        if (s.failedPairs.size > MAX_SEEN_SWAPS) {
          const first = s.failedPairs.values().next().value;
          if (first) s.failedPairs.delete(first);
        }
        return;
      }
    }
    const known = s.pairTokens.get(swap.pair);
    if (!known) return;

    // Resolve decimals for both pair tokens, then hand them to the decoder in
    // base/quote order (base = the non-quote side).
    const [d0, d1] = await Promise.all([
      decimalsFor(chain, known.token0),
      decimalsFor(chain, known.token1),
    ]);
    const baseIsToken0 = !isQuoteToken(chain, known.token0) && isQuoteToken(chain, known.token1);
    if (isQuoteToken(chain, known.token0) === isQuoteToken(chain, known.token1)) return;
    const decoded = decodeEvmTrade(
      swap,
      known.token0,
      known.token1,
      baseIsToken0 ? d0 : d1,
      baseIsToken0 ? d1 : d0,
      nativePriceUsd?.(chain) ?? null,
    );
    if (!decoded) return;

    const timestamp = (await blockTimeFor(chain, swap.blockNumber)) ?? new Date().toISOString();
    const trade: LiveTrade = {
      chain,
      tokenAddress: decoded.tokenAddress,
      poolAddress: swap.pair,
      txHash: swap.txHash,
      side: decoded.side,
      priceUsd: decoded.priceUsd,
      volumeUsd: decoded.volumeUsd,
      baseAmount: decoded.baseAmount,
      quoteAmount: decoded.quoteAmount,
      wallet: swap.to || swap.sender || null,
      timestamp,
      ingestedAt: new Date().toISOString(),
    };
    handlers.onTrade?.(trade);
    // Ensure the token enters enrichment even if only swaps were seen.
    handlers.onToken(chain, decoded.tokenAddress, "alchemy-swap", {
      poolAddress: swap.pair,
      dex: "uniswap-v2",
    });
  };

  for (const chain of chains) {
    const network = ALCHEMY_NETWORKS[chain];
    const factory = UNISWAP_V2_FACTORIES[chain];
    const s = stateFor(chain);
    let ws: WebSocket | null = null;

    const connect = () => {
      if (stopped) return;
      handlers.onStatus?.(chain, "connecting");
      try {
        ws = new WebSocket(`${WS_BASE}${network}${WS_HOST}${encodeURIComponent(apiKey)}`);
      } catch {
        handlers.onStatus?.(chain, "error", "WebSocket constructor failed");
        handlers.onError?.();
        scheduleReconnect();
        return;
      }
      s.ws = ws;

      ws.onopen = () => {
        handlers.onStatus?.(chain, "open");
        // Factory subscription for new pairs.
        const fid = nextRpcId();
        pendingRpc.set(fid, {
          resolve: (v) => { s.factorySubId = ((v as { result?: string })?.result) ?? null; },
          reject: () => undefined,
        });
        try {
          ws?.send(JSON.stringify({
            jsonrpc: "2.0",
            id: fid,
            method: "eth_subscribe",
            params: ["logs", { address: factory, topics: [PAIR_CREATED_TOPIC] }],
          }));
        } catch {
          pendingRpc.delete(fid);
          handlers.onError?.();
        }
        // Re-establish the swap subscription for already-watched pairs.
        if (s.watched.length > 0) void resubscribeSwaps(chain);
        // Seed watch set from currently-known pools (token0/1 resolved lazily
        // on first swap via eth_call).
        try {
          for (const seed of seedPairs?.() ?? []) {
            if (seed.chain === chain) watchPair(chain, seed.pair);
          }
        } catch { /* seed failure is non-fatal */ }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            id?: number;
            result?: unknown;
            error?: unknown;
            method?: string;
            params?: { result?: unknown; subscription?: string };
          };
          if (msg.id != null && pendingRpc.has(msg.id)) {
            const p = pendingRpc.get(msg.id)!;
            pendingRpc.delete(msg.id);
            if (msg.error) p.reject(new Error("rpc error"));
            else p.resolve(msg.result);
            return;
          }
          if (msg.method !== "eth_subscription" || !msg.params?.result) return;
          const subId = msg.params.subscription;
          const log = msg.params.result;

          if (subId === s.factorySubId) {
            const pair = decodePairCreated(chain, log);
            if (pair && pair.pair) {
              watchPair(chain, pair.pair, pair.token0, pair.token1);
              const wrapped = WRAPPED_NATIVE[chain]?.toLowerCase();
              const candidates = [pair.token0, pair.token1].filter(
                (t) => t.toLowerCase() !== wrapped && /^0x[0-9a-fA-F]{40}$/.test(t),
              );
              for (const token of candidates) {
                handlers.onToken(chain, token, "alchemy", { poolAddress: pair.pair, dex: "uniswap-v2" });
              }
            }
            return;
          }
          if (subId === s.swapSubId || s.watchedSet.size > 0) {
            // Alchemy delivers each log under its own subscription id; accept
            // logs whose pair is in the watch set regardless of sub id drift.
            const decoded = decodeSwapLog(chain, log);
            if (decoded && s.watchedSet.has(decoded.pair)) {
              void emitSwap(chain, log);
            }
          }
        } catch {
          handlers.onError?.();
        }
      };

      ws.onerror = () => {
        handlers.onStatus?.(chain, "error", "WebSocket error");
        handlers.onError?.();
      };
      ws.onclose = () => {
        s.ws = null;
        handlers.onStatus?.(chain, "closed", "reconnecting");
        if (!stopped) scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      const timer = setTimeout(connect, RECONNECT_MS + Math.random() * 2_000);
      timers.push(timer);
    };

    connect();
  }

  return {
    stop: () => {
      stopped = true;
      for (const t of timers) clearTimeout(t);
      for (const [, s] of states) {
        if (s.resubTimer) clearTimeout(s.resubTimer);
        try { s.ws?.close(); } catch { /* ignore */ }
      }
      states.clear();
      pendingRpc.clear();
    },
  };
}
