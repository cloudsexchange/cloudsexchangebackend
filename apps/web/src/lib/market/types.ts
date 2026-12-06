import type { IntervalStats } from "./intervals";

export interface MarketTokenRef {
  address: string;
  name: string;
  symbol: string;
}

export interface MarketPool {
  chain: string;
  poolAddress: string;
  name: string;
  dex: string;
  baseToken: MarketTokenRef;
  quoteToken: MarketTokenRef;
  priceUsd: number | null;
  priceQuote: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  createdAt: string | null;
  volume: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  change: { m5: number | null; m15: number | null; m30: number | null; h1: number | null; h6: number | null; h24: number | null };
  txns: {
    m5: { buys: number; sells: number };
    h1: { buys: number; sells: number };
    h24: { buys: number; sells: number };
  };
  source: "geckoterminal" | "dexscreener";
  imageUrl?: string | null;
  /** Paid promotion detected on DexScreener. */
  boosted?: boolean;
  /** Live-trade-derived stats for intervals providers do not supply. */
  intervals?: IntervalStats;
  socials?: { type: string; url: string }[];
  websites?: { url: string; label?: string }[];
  description?: string | null;
}

export interface MarketToken {
  chain: string;
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  imageUrl: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  totalSupply: string | null;
  coingeckoId: string | null;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketTrade {
  txHash: string;
  side: "buy" | "sell";
  volumeUsd: number | null;
  priceUsd: number | null;
  baseAmount: number | null;
  quoteAmount: number | null;
  wallet: string | null;
  timestamp: string;
  block: number | null;
}

export interface TokenDetail {
  token: MarketToken;
  pools: MarketPool[];
  primaryPool: MarketPool | null;
  pairs: MarketPool[];
  socials: { type: string; url: string }[];
  websites: { url: string; label?: string }[];
  description: string | null;
  source: string;
}

export type PoolFeed = "trending" | "new" | "volume" | "marketcap" | "gainers" | "losers" | "liquidity" | "activity";
export type Timeframe =
  | "1s" | "5s" | "15s" | "30s"
  | "1m" | "3m" | "5m" | "15m" | "30m"
  | "1h" | "4h" | "1d" | "1w";

export const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: "1s", label: "1s" },
  { id: "5s", label: "5s" },
  { id: "15s", label: "15s" },
  { id: "30s", label: "30s" },
  { id: "1m", label: "1m" },
  { id: "3m", label: "3m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "30m", label: "30m" },
  { id: "1h", label: "1h" },
  { id: "4h", label: "4h" },
  { id: "1d", label: "1d" },
  { id: "1w", label: "1w" },
];

/** Timeframes below one minute are aggregated from individual trades. */
export const SECOND_TIMEFRAMES = new Set<Timeframe>(["1s", "5s", "15s", "30s"]);
export const MINUTE_TIMEFRAMES = new Set<Timeframe>(["3m", "30m"]);
export const WEEK_TIMEFRAME = "1w";

/** Interval in seconds for every supported timeframe (null if unknown). */
export function timeframeSeconds(timeframe: Timeframe): number | null {
  switch (timeframe) {
    case "1s": return 1;
    case "5s": return 5;
    case "15s": return 15;
    case "30s": return 30;
    case "1m": return 60;
    case "3m": return 180;
    case "5m": return 300;
    case "15m": return 900;
    case "30m": return 1800;
    case "1h": return 3600;
    case "4h": return 14_400;
    case "1d": return 86_400;
    case "1w": return 604_800;
    default: return null;
  }
}
