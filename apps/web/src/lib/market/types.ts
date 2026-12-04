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

export type PoolFeed = "trending" | "new" | "volume" | "gainers" | "losers" | "liquidity" | "activity";
export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "4h", label: "4h" },
  { id: "1d", label: "1d" },
];
