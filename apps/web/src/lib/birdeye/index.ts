import { cached } from "@/lib/cache";
import { fetchJson } from "@/lib/http";
import { requireChain } from "@clouds/core";

/**
 * Birdeye Data API adapter.
 *
 * REST: https://public-api.birdeye.so — authenticated with X-API-KEY.
 * WS:   wss://public-api.birdeye.so/socket/{chain}?x-api-key=...
 *
 * The API key stays server-side (BIRDEYE_API_KEY). Every function degrades to
 * an empty result when the key is missing or the provider fails — a missing
 * credential must never crash market pages.
 */

const REST = "https://public-api.birdeye.so";
const WS_BASE = process.env.BIRDEYE_WS_URL ?? "wss://public-api.birdeye.so/socket";

/** Clouds chain id -> Birdeye x-chain identifier. */
const CHAIN_MAP: Record<string, string> = {
  solana: "solana",
  ethereum: "eth",
  bsc: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  avalanche: "avalanche",
  linea: "linea",
  mantle: "mantle",
  scroll: "scroll",
};

export function birdeyeChain(chainId: string): string | null {
  return CHAIN_MAP[chainId] ?? null;
}

export function birdeyeConfigured(): boolean {
  return Boolean(process.env.BIRDEYE_API_KEY?.trim());
}

function apiKey(): string {
  const key = process.env.BIRDEYE_API_KEY?.trim();
  if (!key) throw new Error("Birdeye is not configured. Add BIRDEYE_API_KEY to the deployment environment.");
  return key;
}

type Json = Record<string, unknown>;

const rec = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

async function birdeyeGet<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) query.set(k, String(v));
  return fetchJson<T>(`${REST}${path}?${query}`, {
    timeoutMs: 12_000,
    retries: 1,
    headers: { "X-API-KEY": apiKey() },
  });
}

export interface BirdeyeTokenOverview {
  chain: string;
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  logo: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24h: number | null;
  holderCount: number | null;
  tradeCount24h: number | null;
  uniqueBuyers: number | null;
  uniqueSellers: number | null;
  launchpad: string | null;
  createdAt: string | null;
  websites: string[];
  socials: { type: string; url: string }[];
  supply: { total: number | null; circulating: number | null; holder: number | null };
  extensions: Json | null;
}

/** GET /defi/token_overview — full token snapshot. */
export async function birdeyeTokenOverview(chainId: string, address: string): Promise<BirdeyeTokenOverview | null> {
  if (!birdeyeConfigured()) return null;
  const chain = birdeyeChain(chainId);
  if (!chain) return null;
  try {
    const result = await cached(
      `birdeye:overview:${chainId}:${address}`,
      45,
      async () => {
        const raw = await birdeyeGet<Json>("/defi/token_overview", { address, "x-chain": chain });
        const d = rec(raw.data);
        const v24 = rec(d.v24hUSD ?? d.v24h);
        const t24 = rec(d.txn24h ?? d.txns24h);
        const links = rec(d.links ?? d.link);
        const supply = rec(d.supply ?? d.totalSupply);
        return {
          chain: chainId,
          address,
          name: str(d.name),
          symbol: str(d.symbol),
          decimals: num(d.decimals),
          logo: str(d.logoURI ?? d.logo ?? d.image ?? d.image_url),
          priceUsd: num(d.price ?? d.priceUsd),
          marketCapUsd: num(d.marketCap ?? d.market_cap ?? d.mcap),
          fdvUsd: num(d.fdv ?? d.fdvUsd),
          liquidityUsd: num(d.liquidity ?? d.liquidityUsd ?? d.totalReserveUsd),
          volume24hUsd: num(d.v24hUSD ?? d.volume24h ?? v24.h24),
          priceChange24h: num(d.priceChange24hPercent ?? d.priceChange24h ?? d.change24h),
          holderCount: num(d.holder ?? d.holderCount ?? d.holders),
          tradeCount24h: num(t24.b ?? t24.buys != null ? num(t24.buys) : null),
          uniqueBuyers: num(t24.u ?? t24.uniqueBuys ?? d.uniqueBuyers),
          uniqueSellers: num(d.uniqueSellers),
          launchpad: str(d.launchpad ?? d.launchPad ?? d.dexName),
          createdAt: str(d.creationDate ?? d.createdAt ?? rec(d.firstPool).createdAt),
          websites: Array.isArray(links.websites) ? links.websites.map(String) : [],
          socials: Object.entries(rec(links.socials ?? links)).flatMap(([type, url]) =>
            typeof url === "string" && url.startsWith("http") ? [{ type, url }] : [],
          ),
          supply: {
            total: num(supply.total ?? supply.totalSupply),
            circulating: num(supply.circulating ?? supply.circulatingSupply),
            holder: num(d.holder),
          },
          extensions: Object.keys(d).length ? d : null,
        } satisfies BirdeyeTokenOverview;
      },
      60 * 20,
    );
    return result.value;
  } catch {
    return null;
  }
}

/** GET /defi/price — latest USD price for up to 100 addresses. */
export async function birdeyePrices(chainId: string, addresses: string[]): Promise<Record<string, number | null>> {
  if (!birdeyeConfigured() || addresses.length === 0) return {};
  const chain = birdeyeChain(chainId);
  if (!chain) return {};
  try {
    const result = await cached(
      `birdeye:price:${chainId}:${[...addresses].sort().join(",")}`,
      10,
      async () => {
        const raw = await birdeyeGet<Json>("/defi/price", { addresses: addresses.join(","), "x-chain": chain });
        const out: Record<string, number | null> = {};
        const data = rec(raw.data);
        for (const [key, value] of Object.entries(data)) {
          const entry = rec(value);
          out[key] = num(entry.value ?? value);
        }
        return out;
      },
      30,
    );
    return result.value;
  } catch {
    return {};
  }
}

export interface BirdeyeCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const BIRDEYE_TF: Record<string, string> = {
  "1s": "1s", "5s": "5s", "15s": "15s", "30s": "30s",
  "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
  "1h": "1H", "4h": "4H", "1d": "1D", "1w": "1W",
};

/** Freshness window for OHLCV cache entries — sub-minute candles poll tightly. */
function ohlcvTtl(timeframe: string): number {
  if (["1s", "5s", "15s", "30s"].includes(timeframe)) return 4;
  if (timeframe === "1m") return 10;
  return 30;
}

/** GET /defi/ohlcv — historical candles for a token address. */
export async function birdeyeOhlcv(chainId: string, address: string, timeframe: string, limit = 300): Promise<BirdeyeCandle[]> {
  if (!birdeyeConfigured()) return [];
  const chain = birdeyeChain(chainId);
  if (!chain) return [];
  const tfType = BIRDEYE_TF[timeframe];
  if (!tfType) return [];
  try {
    const result = await cached(
      `birdeye:ohlcv:${chainId}:${address}:${timeframe}:${limit}`,
      ohlcvTtl(timeframe),
      async () => {
        const raw = await birdeyeGet<Json>("/defi/ohlcv", {
          address,
          type: chain,
          birdeye_type: tfType,
          currency: "usd",
          limit,
        });
        const list = rec(raw.data).items ?? raw.data;
        const rows = Array.isArray(list) ? list : [];
        return rows.flatMap((row): BirdeyeCandle[] => {
          const r = rec(row);
          const unix = num(r.unixTime ?? r.time ?? r.t);
          const o = num(r.o ?? r.open); const h = num(r.h ?? r.high);
          const l = num(r.l ?? r.low); const c = num(r.c ?? r.close); const v = num(r.v ?? r.volume);
          if (unix == null || o == null || h == null || l == null || c == null) return [];
          return [{ time: unix, open: o, high: h, low: l, close: c, volume: v ?? 0 }];
        }).sort((a, b) => a.time - b.time);
      },
      60 * 30,
    );
    return result.value;
  } catch {
    return [];
  }
}

export interface BirdeyeTrade {
  txHash: string | null;
  side: "buy" | "sell" | null;
  volumeUsd: number | null;
  priceUsd: number | null;
  wallet: string | null;
  timestamp: string | null;
}

/** GET /defi/txs/token — recent swaps for a token. */
export async function birdeyeTrades(chainId: string, address: string, limit = 50): Promise<BirdeyeTrade[]> {
  if (!birdeyeConfigured()) return [];
  const chain = birdeyeChain(chainId);
  if (!chain) return [];
  try {
    const result = await cached(
      `birdeye:trades:${chainId}:${address}:${limit}`,
      4,
      async () => {
        const raw = await birdeyeGet<Json>("/defi/txs/token", {
          address,
          tx_type: "swap",
          type: chain,
          sort_type: "desc",
          offset: 0,
          limit,
        });
        const rows = Array.isArray(rec(raw.data).items) ? (rec(raw.data).items as unknown[]) : Array.isArray(raw.data) ? raw.data : [];
        return rows.flatMap((row): BirdeyeTrade[] => {
          const r = rec(row);
          const sideRaw = str(r.side ?? r.txType ?? r.type);
          const side = sideRaw === "buy" || sideRaw === "sell" ? sideRaw : null;
          const unix = num(r.unixTime ?? r.blockUnixTime ?? r.timestamp);
          return [{
            txHash: str(r.txHash ?? r.tx_hash ?? r.signature),
            side,
            volumeUsd: num(r.volume ?? r.volumeUSD ?? r.volume_usd ?? r.amountUSD),
            priceUsd: num(r.price ?? r.priceUSD ?? r.price_usd),
            wallet: str(r.owner ?? r.wallet ?? r.from ?? r.trader),
            timestamp: unix != null ? new Date(unix * 1000).toISOString() : str(r.blockTime ?? r.block_time),
          }];
        });
      },
      60 * 10,
    );
    return result.value;
  } catch {
    return [];
  }
}

export interface BirdeyeTrendingToken {
  chain: string;
  address: string;
  symbol: string | null;
  name: string | null;
  logo: string | null;
  priceUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  priceChange24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
}

/** GET /defi/v2/tokens/trending — multi-chain trending tokens. */
export async function birdeyeTrending(limit = 100): Promise<BirdeyeTrendingToken[]> {
  if (!birdeyeConfigured()) return [];
  try {
    const result = await cached(
      `birdeye:trending:${limit}`,
      30,
      async () => {
        const raw = await birdeyeGet<Json>("/defi/v2/tokens/trending", {
          sort_by: "rank", sort_type: "desc", offset: 0, limit,
        });
        const rows = Array.isArray(rec(raw.data).tokens) ? (rec(raw.data).tokens as unknown[]) : Array.isArray(raw.data) ? raw.data : [];
        return rows.flatMap((row): BirdeyeTrendingToken[] => {
          const r = rec(row);
          const chainRaw = str(r.chain ?? r.network ?? r.xChain) ?? "solana";
          const chain = chainRaw === "eth" ? "ethereum" : chainRaw;
          if (!birdeyeChain(chain)) return [];
          const v24 = rec(r.v24hUSD ?? r.v24h);
          const t24 = rec(r.txn24h ?? r.txns24h);
          return [{
            chain,
            address: str(r.address ?? r.contractAddress ?? r.mint) ?? "",
            symbol: str(r.symbol), name: str(r.name),
            logo: str(r.logoURI ?? r.logo ?? r.image),
            priceUsd: num(r.price ?? r.priceUsd),
            volume24hUsd: num(r.v24hUSD ?? r.volume24h ?? v24.h24),
            liquidityUsd: num(r.liquidity ?? r.liquidityUsd ?? r.totalReserveUsd),
            marketCapUsd: num(r.marketCap ?? r.market_cap ?? r.mcap),
            fdvUsd: num(r.fdv ?? r.fdvUsd),
            priceChange24h: num(r.priceChange24hPercent ?? r.priceChange24h),
            buys24h: num(t24.b ?? t24.buys),
            sells24h: num(t24.s ?? t24.sells),
          }].filter((t) => t.address);
        });
      },
      60 * 10,
    );
    return result.value;
  } catch {
    return [];
  }
}

export type BirdeyeWsEvent =
  | { kind: "new_pair"; chain: string; raw: Json }
  | { kind: "new_listing"; chain: string; raw: Json }
  | { kind: "price"; chain: string; raw: Json }
  | { kind: "txs"; chain: string; raw: Json }
  | { kind: "unknown"; chain: string; raw: Json };

export interface BirdeyeWsHandle {
  close: () => void;
  ready: Promise<void>;
}

/**
 * Persistent Birdeye WebSocket connection for one chain.
 * Subscribes to NEW_PAIR, TOKEN_NEW_LISTING and PRICE feeds. Reconnects with
 * backoff; callers should treat the feed as best-effort and keep REST
 * snapshots as the source of truth.
 */
export function connectBirdeyeWs(
  chainId: string,
  onEvent: (event: BirdeyeWsEvent) => void,
  onStatus?: (status: "connecting" | "open" | "closed" | "error", detail?: string) => void,
): BirdeyeWsHandle | null {
  const key = process.env.BIRDEYE_API_KEY?.trim();
  const chain = birdeyeChain(chainId);
  if (!key || !chain || typeof WebSocket === "undefined") return null;

  let ws: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const readyResolvers: (() => void)[] = [];

  const open = () => {
    if (closed) return;
    onStatus?.("connecting");
    try {
      ws = new WebSocket(`${WS_BASE}/${chain}?x-api-key=${encodeURIComponent(key)}`);
    } catch {
      onStatus?.("error", "WebSocket constructor failed");
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      attempt = 0;
      onStatus?.("open");
      for (const resolve of readyResolvers.splice(0)) resolve();
      const subs = [
        { type: "SUBSCRIBE_NEW_PAIR" },
        { type: "SUBSCRIBE_TOKEN_NEW_LISTING" },
      ];
      for (const sub of subs) {
        try { ws?.send(JSON.stringify(sub)); } catch { /* socket may have closed */ }
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = rec(JSON.parse(String(event.data)));
        const type = str(msg.type)?.toUpperCase() ?? "";
        const data = rec(msg.data ?? msg);
        if (type.includes("NEW_PAIR") || type.includes("PAIR")) onEvent({ kind: "new_pair", chain: chainId, raw: data });
        else if (type.includes("NEW_LISTING") || type.includes("LISTING")) onEvent({ kind: "new_listing", chain: chainId, raw: data });
        else if (type.includes("PRICE")) onEvent({ kind: "price", chain: chainId, raw: data });
        else if (type.includes("TX") || type.includes("TRADE") || type.includes("SWAP")) onEvent({ kind: "txs", chain: chainId, raw: data });
        else onEvent({ kind: "unknown", chain: chainId, raw: data });
      } catch {
        // malformed frame — ignore
      }
    };

    ws.onerror = () => onStatus?.("error", "WebSocket error");
    ws.onclose = () => {
      onStatus?.("closed");
      ws = null;
      if (!closed) scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    attempt = Math.min(attempt + 1, 6);
    const delay = Math.min(30_000, 1_000 * 2 ** attempt);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      open();
    }, delay);
  };

  open();

  return {
    ready: new Promise<void>((resolve) => readyResolvers.push(resolve)),
    close: () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { ws?.close(); } catch { /* ignore */ }
      ws = null;
    },
  };
}

/** Validate a chain id is usable for Birdeye. */
export function birdeyeSupportedChains(): string[] {
  return Object.keys(CHAIN_MAP);
}

/** Re-exported for callers that need the canonical chain definition. */
export { requireChain };
