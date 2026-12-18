import type { WalletBalances } from "@/lib/balances";
import type { PnlCardConfig, PnlCardSnapshot } from "@/lib/pnl-card";

export interface PortfolioBalanceClient extends WalletBalances {
  walletId: string;
  label: string | null;
  error: string | null;
}

export interface PortfolioPositionPnl {
  chain: string;
  tokenAddress: string;
  avgEntryUsd: number | null;
  costBasisUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  firstBuyAt: string | null;
  matchedLots: boolean;
}

export interface PortfolioTradeRow {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  side: "buy" | "sell";
  status: string;
  createdAt: string;
  txHash: string;
  walletAddress: string;
  notionalUsd: number | null;
  feeUsd: number;
  amount: number | null;
  priceUsd: number | null;
  entryPriceUsd: number | null;
  exitPriceUsd: number | null;
  costBasisUsd: number | null;
  proceedsUsd: number | null;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  matched: boolean;
  note: string | null;
}

export interface PortfolioOpenLot {
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  remainingUnits: number;
  decimals: number | null;
  quantity: number | null;
  costBasisUsd: number;
  avgEntryUsd: number | null;
  firstBuyAt: string;
  lastTradeAt: string;
}

export interface PortfolioPnlMetrics {
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  allTimePnlUsd: number;
  todayPnlUsd: number;
  weekPnlUsd: number;
  monthPnlUsd: number;
  volumeUsd: number;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  totalFeesUsd: number;
  winRate: number | null;
  closedTrades: number;
  bestTrade: PortfolioTradeRow | null;
  worstTrade: PortfolioTradeRow | null;
  realizedPnlPct: number | null;
  unmatchedSells: number;
  trackedOpenCostBasisUsd: number;
}

export interface PortfolioResponse {
  wallets: { id: string; chain: string; address: string; label: string | null }[];
  balances: PortfolioBalanceClient[];
  totalUsd: number | null;
  pricedWallets: number;
  trades: {
    id: string;
    chain: string;
    txHash: string;
    side: "buy" | "sell";
    tokenAddress: string;
    tokenSymbol: string | null;
    notionalUsd: number | null;
    feeUsdCents: string | null;
    feeBps: number;
    status: string;
    createdAt: string;
    error: string | null;
  }[];
  fees: {
    id: string;
    chain: string;
    txHash: string;
    grossNotionalUsdCents: string;
    feeUsdCents: string;
    status: string;
    createdAt: string;
  }[];
  feeTotalCents: string;
  feeBps: number;
  pnl: PortfolioPnlMetrics;
  positions: Record<string, PortfolioPositionPnl>;
  tradeHistory: PortfolioTradeRow[];
  openLots: PortfolioOpenLot[];
  pnlPeriods: {
    today: { realizedPnlUsd: number; closedCostBasisUsd: number; realizedPnlPct: number | null; closedTrades: number };
    week: { realizedPnlUsd: number; closedCostBasisUsd: number; realizedPnlPct: number | null; closedTrades: number };
    month: { realizedPnlUsd: number; closedCostBasisUsd: number; realizedPnlPct: number | null; closedTrades: number };
    allTime: { realizedPnlUsd: number; closedCostBasisUsd: number; realizedPnlPct: number | null; closedTrades: number };
  };
  notes: string[];
}

export interface SavedPnlCard {
  id: string;
  slug: string;
  tokenChain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  config: PnlCardConfig;
  snapshot: PnlCardSnapshot;
  url: string;
  createdAt: string;
}
