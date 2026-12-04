import type { MarketPool, TokenDetail } from "@/lib/market/types";
import type { RiskAssessment } from "@clouds/core";
import type { CalloutDirection } from "@clouds/core";

export type { MarketPool, TokenDetail };

export interface HolderView {
  address: string;
  percentBps: number;
  tag: string | null;
  isContract: boolean | null;
  isLocked: boolean | null;
}

export interface SecurityView {
  available: boolean;
  provider: "GoPlus" | "RugCheck" | null;
  reason: string | null;
  risk: RiskAssessment | null;
  holders: HolderView[];
  holderCount: number | null;
  lpLockedBps: number | null;
  creatorAddress: string | null;
  creatorPercentBps: number | null;
  mintAuthority: boolean | null;
  freezeAuthority: boolean | null;
  honeypot: boolean | null;
  buyTaxBps: number | null;
  sellTaxBps: number | null;
  openSource: boolean | null;
  proxy: boolean | null;
  blacklist: boolean | null;
  pausable: boolean | null;
  hiddenOwner: boolean | null;
  canTakeBackOwnership: boolean | null;
  slippageModifiable: boolean | null;
  antiWhale: boolean | null;
  fetchedAt: string;
  sources: string[];
}

export interface TokenDetailView extends TokenDetail {
  security: SecurityView;
  chain: {
    id: string;
    name: string;
    shortName: string;
    status: string;
    explorer: { name: string; tx: string; address: string } | null;
    family: "solana" | "evm" | "tron";
    native: { symbol: string; name: string; decimals: number; address: string };
    swapProvider: "jupiter" | "0x" | null;
  };
  fetchedAt: string;
}

export interface CalloutAuthorView {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: "user" | "admin" | "moderator";
}

export interface CalloutPerformanceView {
  outcome: string;
  returnBps: number | null;
  entryPriceUsd: number | null;
  currentPriceUsd: number | null;
  targetPriceUsd: number | null;
  stopPriceUsd: number | null;
  active: boolean;
  notes: string[];
}

export interface CalloutView {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  tokenName: string | null;
  direction: CalloutDirection;
  entryPriceUsd: number | null;
  marketCapUsdAtCallout: number | null;
  targetPriceUsd: number | null;
  stopPriceUsd: number | null;
  horizon: string | null;
  thesis: string;
  tags: string[];
  txHash: string | null;
  walletAddress: string | null;
  verification: "verified" | "reported" | "idea";
  visibility: "public" | "followers";
  createdAt: string;
  closedAt: string | null;
  closedPriceUsd: number | null;
  edited: boolean;
  author: CalloutAuthorView;
  likes: number;
  comments: number;
  liked: boolean;
  bookmarked: boolean;
  currentPriceUsd: number | null;
  currentMarketCapUsd: number | null;
  performance: CalloutPerformanceView;
  imageUrl: string | null;
}

export interface TraderStatsView {
  callouts: number;
  scored: number;
  wins: number;
  winRate: number | null;
  avgReturnBps: number | null;
  bestReturnBps: number | null;
  followers: number;
  following: number;
  outcomes: Record<string, number>;
}

export interface CommentView {
  id: string;
  calloutId: string;
  userId: string;
  parentId: string | null;
  body: string;
  createdAt: string;
  author: { username: string; displayName: string; avatarUrl: string | null } | null;
}

export interface QuoteView {
  id: string;
  provider: "jupiter" | "0x";
  chain: string;
  side: "buy" | "sell";
  inputMint: string;
  outputMint: string;
  inputAmount: string;
  outputAmount: string;
  minOutputAmount: string;
  inputDecimals: number;
  outputDecimals: number | null;
  inputHuman: string;
  outputHuman: string | null;
  inputSymbol: string | null;
  outputSymbol: string | null;
  notionalUsd: number | null;
  feeBps: number;
  feeAmount: string;
  feeUsd: number | null;
  fees?: {
    integratorFee?: { amount: string; token: string; type: string } | null;
  };
  integratorFeeMeta?: {
    decimals: number | null;
    symbol: string | null;
  } | null;
  priceImpactPct: number | null;
  slippageBps: number;
  route: { label: string; percent: number }[];
  networkFeeUsd: number | null;
  createdAt: string;
  expiresAt: string;
  executionEnabled: boolean;
  executionBlockReason: string | null;
  warnings: string[];
}

export interface PreparedSwap {
  kind: "solana" | "evm";
  quote: QuoteView;
  transactionBase64?: string;
  lastValidBlockHeight?: number | null;
  transaction?: { to: string; data: string; value: string; gas: string };
  approval?: { to: string; data: string; value: string; spender: string } | null;
}
