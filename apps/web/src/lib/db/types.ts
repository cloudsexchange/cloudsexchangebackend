import type { CalloutDirection } from "@clouds/core";

export interface ProfileRecord {
  id: string;
  email: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  role: "user" | "admin" | "moderator";
  authMode: "supabase" | "local";
  publicProfile: boolean;
  publicWallets: boolean;
  publicActivity: boolean;
  settings: Record<string, unknown>;
  notificationPreferences: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type Verification = "verified" | "reported" | "idea";

export interface CalloutRecord {
  id: string;
  userId: string;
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
  verification: Verification;
  visibility: "public" | "followers";
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  closedPriceUsd: number | null;
  edited: boolean;
}

export interface CommentRecord {
  id: string;
  calloutId: string;
  userId: string;
  parentId: string | null;
  body: string;
  createdAt: string;
}

export interface FollowRecord {
  followerId: string;
  followingId: string;
  createdAt: string;
}

export interface LikeRecord {
  userId: string;
  calloutId: string;
  createdAt: string;
}

export interface BookmarkRecord {
  userId: string;
  calloutId: string;
  createdAt: string;
}

export interface WatchRecord {
  id: string;
  userId: string;
  chain: string;
  tokenAddress: string;
  symbol: string | null;
  name: string | null;
  note: string | null;
  /** Market price (USD) captured when the token was added; null if unknown. */
  addedPriceUsd: number | null;
  createdAt: string;
}

export interface WalletRecord {
  id: string;
  userId: string;
  chain: string;
  address: string;
  label: string | null;
  provider: "external" | "embedded";
  isPrimary: boolean;
  createdAt: string;
}

export interface OrderRecord {
  id: string;
  userId: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  side: "buy" | "sell";
  type: string;
  triggerPriceUsd: number;
  amount: string;
  amountKind: "usd" | "token" | "percent";
  status: string;
  slippageBps: number;
  walletAddress: string;
  expiresAt: string | null;
  trailingBps: number | null;
  dcaIntervalSeconds: number | null;
  peakPriceUsd: number | null;
  failureReason: string | null;
  txHash: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CopyStrategyRecord {
  id: string;
  userId: string;
  name: string;
  trackedWallet: string;
  chain: string;
  walletAddress: string;
  status: "active" | "paused" | "stopped";
  rules: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  lastEventAt: string | null;
}

export interface CopyEventRecord {
  id: string;
  strategyId: string;
  userId: string;
  sourceTxHash: string;
  side: "buy" | "sell";
  tokenAddress: string;
  decision: "mirrored" | "skipped" | "failed";
  reason: string;
  notionalUsd: number | null;
  txHash: string | null;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
  read: boolean;
  createdAt: string;
}

export interface ReferralCodeRecord {
  code: string;
  userId: string;
  active: boolean;
  createdAt: string;
}

export interface ReferralAttributionRecord {
  id: string;
  code: string;
  referrerId: string;
  referredUserId: string;
  status: "pending" | "qualified" | "rejected";
  createdAt: string;
}

export interface ReferralRewardRecord {
  id: string;
  referrerId: string;
  attributionId: string;
  feeId: string;
  rewardCents: string;
  status: "pending" | "approved" | "paid" | "void";
  createdAt: string;
}

export interface TradeRecord {
  id: string;
  userId: string;
  walletAddress: string;
  chain: string;
  txHash: string;
  side: "buy" | "sell";
  tokenAddress: string;
  tokenSymbol: string | null;
  inputMint: string;
  outputMint: string;
  inputAmount: string;
  outputAmount: string | null;
  notionalUsd: number | null;
  feeUsdCents: string | null;
  feeBps: number;
  status: "pending" | "confirmed" | "failed";
  error: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

export interface FeeRecord {
  id: string;
  userId: string;
  tradeId: string;
  chain: string;
  txHash: string;
  grossNotionalUsdCents: string;
  feeUsdCents: string;
  feeAsset: string;
  feeBps: number;
  basis: string;
  status: "accrued" | "collected" | "waived" | "failed";
  createdAt: string;
}

export interface TreasuryWalletRecord {
  id: string;
  chainId: string;
  chainName: string | null;
  address: string;
  asset: string;
  status: "active" | "disabled";
  createdAt: string;
}

export interface FeeRateRecord {
  id: string;
  feeType: string;
  feeRateBps: number;
  enabled: boolean;
  effectiveFrom: string;
  createdAt: string;
}

export interface TradeExecutionRecord {
  id: string;
  userId: string;
  chainId: string;
  transactionHash: string;
  tradeType: "buy" | "sell";
  inputToken: string;
  outputToken: string;
  inputAmount: string;
  grossOutputAmount: string | null;
  netOutputAmount: string | null;
  executionStatus: "pending" | "confirmed" | "failed";
  createdAt: string;
}

export interface TradingFeeRecord {
  id: string;
  tradeId: string | null;
  executionId: string | null;
  userId: string;
  chainId: string;
  transactionHash: string;
  tradeType: "buy" | "sell";
  feeRateBps: number;
  feeTokenAddress: string;
  feeTokenSymbol: string | null;
  feeAmountBaseUnits: string;
  feeUsdValue: number | null;
  treasuryAddress: string;
  status: "pending" | "confirmed" | "failed" | "void";
  confirmedAt: string | null;
  createdAt: string;
}

export interface TreasuryTransferRecord {
  id: string;
  chainId: string;
  tokenAddress: string;
  amount: string;
  destinationAddress: string;
  transactionHash: string | null;
  status: "pending" | "submitted" | "confirmed" | "failed" | "cancelled";
  initiatedBy: string | null;
  createdAt: string;
}

export interface ReportRecord {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  detail: string | null;
  status: "open" | "reviewed" | "actioned" | "dismissed";
  createdAt: string;
}

export interface AuditRecord {
  id: string;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ReferralProgram {
  rewardBps: number;
  durationDays: number;
  minFeeUsdCents: string;
  payoutThresholdCents: string;
  updatedAt: string;
}

export interface StoreShape {
  version: 1;
  profiles: ProfileRecord[];
  callouts: CalloutRecord[];
  comments: CommentRecord[];
  follows: FollowRecord[];
  likes: LikeRecord[];
  bookmarks: BookmarkRecord[];
  watches: WatchRecord[];
  wallets: WalletRecord[];
  orders: OrderRecord[];
  copyStrategies: CopyStrategyRecord[];
  copyEvents: CopyEventRecord[];
  notifications: NotificationRecord[];
  referralCodes: ReferralCodeRecord[];
  referralAttributions: ReferralAttributionRecord[];
  referralRewards: ReferralRewardRecord[];
  referralProgram: ReferralProgram;
  trades: TradeRecord[];
  fees: FeeRecord[];
  treasuryWallets: TreasuryWalletRecord[];
  feeRates: FeeRateRecord[];
  tradeExecutions: TradeExecutionRecord[];
  tradingFees: TradingFeeRecord[];
  treasuryTransfers: TreasuryTransferRecord[];
  reports: ReportRecord[];
  audit: AuditRecord[];
}

export interface CloudStore {
  mode: "local" | "supabase";
  getProfileById(id: string): Promise<ProfileRecord | null>;
  getProfileByUsername(username: string): Promise<ProfileRecord | null>;
  getProfileByEmail(email: string): Promise<ProfileRecord | null>;
  createProfile(input: {
    /** Optional fixed id (used by non-Supabase auth bridges like Privy). */
    id?: string;
    username: string;
    displayName: string;
    email?: string | null;
    avatarUrl?: string | null;
    authMode: "supabase" | "local";
    role?: "user" | "admin" | "moderator";
    settings?: Record<string, unknown>;
  }): Promise<ProfileRecord>;
  updateProfile(id: string, patch: Partial<ProfileRecord>): Promise<ProfileRecord>;
  /**
   * Permanently deletes the account and every record owned by it. For
   * Supabase-backed stores this invokes the delete_own_account() RPC, which
   * removes the auth user and cascades through all user tables.
   */
  deleteAccount(userId: string): Promise<void>;
  listPublicProfiles(limit: number): Promise<ProfileRecord[]>;
  listProfiles(limit: number): Promise<ProfileRecord[]>;
  counts(): Promise<{
    profiles: number;
    callouts: number;
    trades: number;
    fees: number;
    orders: number;
    strategies: number;
    reports: number;
  }>;

  createCallout(input: Omit<CalloutRecord, "id" | "createdAt" | "updatedAt" | "edited">): Promise<CalloutRecord>;
  getCallout(id: string): Promise<CalloutRecord | null>;
  listCallouts(opts: {
    userId?: string;
    followingOf?: string;
    chain?: string;
    tokenAddress?: string;
    username?: string;
    limit: number;
    offset?: number;
    direction?: CalloutDirection;
  }): Promise<CalloutRecord[]>;
  countCallouts(userId: string): Promise<number>;
  updateCallout(id: string, patch: Partial<CalloutRecord>): Promise<CalloutRecord | null>;

  toggleLike(userId: string, calloutId: string): Promise<boolean>;
  listLikedByUser(userId: string, calloutIds: string[]): Promise<string[]>;
  countLikes(calloutIds: string[]): Promise<Record<string, number>>;

  addComment(input: Omit<CommentRecord, "id" | "createdAt">): Promise<CommentRecord>;
  listComments(calloutId: string, limit: number): Promise<CommentRecord[]>;

  toggleFollow(followerId: string, followingId: string): Promise<boolean>;
  isFollowing(followerId: string, followingId: string): Promise<boolean>;
  listFollowing(followerId: string): Promise<string[]>;
  listFollowers(userId: string): Promise<string[]>;
  followCounts(userId: string): Promise<{ followers: number; following: number }>;

  toggleBookmark(userId: string, calloutId: string): Promise<boolean>;
  listBookmarks(userId: string): Promise<string[]>;

  listWatches(userId: string): Promise<WatchRecord[]>;
  addWatch(input: Omit<WatchRecord, "id" | "createdAt">): Promise<WatchRecord>;
  removeWatch(userId: string, id: string): Promise<void>;

  listWallets(userId: string): Promise<WalletRecord[]>;
  upsertWallet(input: Omit<WalletRecord, "id" | "createdAt">): Promise<WalletRecord>;
  removeWallet(userId: string, id: string): Promise<void>;

  listOrders(userId: string): Promise<OrderRecord[]>;
  listActiveOrders(limit: number): Promise<OrderRecord[]>;
  createOrder(input: Omit<OrderRecord, "id" | "createdAt" | "updatedAt">): Promise<OrderRecord>;
  updateOrder(userId: string, id: string, patch: Partial<OrderRecord>): Promise<OrderRecord | null>;
  getOrder(id: string): Promise<OrderRecord | null>;

  listStrategies(userId: string): Promise<CopyStrategyRecord[]>;
  listActiveStrategies(limit: number): Promise<CopyStrategyRecord[]>;
  createStrategy(input: Omit<CopyStrategyRecord, "id" | "createdAt" | "updatedAt" | "lastEventAt">): Promise<CopyStrategyRecord>;
  updateStrategy(userId: string, id: string, patch: Partial<CopyStrategyRecord>): Promise<CopyStrategyRecord | null>;
  listCopyEvents(userId: string, limit: number): Promise<CopyEventRecord[]>;
  createCopyEvent(input: Omit<CopyEventRecord, "id" | "createdAt">): Promise<CopyEventRecord>;

  listNotifications(userId: string, limit: number): Promise<NotificationRecord[]>;
  createNotification(input: Omit<NotificationRecord, "id" | "createdAt" | "read">): Promise<NotificationRecord>;
  markNotificationsRead(userId: string): Promise<void>;

  getOrCreateReferralCode(userId: string, preferred?: string): Promise<ReferralCodeRecord>;
  getReferralByCode(code: string): Promise<ReferralCodeRecord | null>;
  createAttribution(input: Omit<ReferralAttributionRecord, "id" | "createdAt">): Promise<ReferralAttributionRecord>;
  listAttributions(referrerId: string): Promise<ReferralAttributionRecord[]>;
  getAttributionByReferredUser(userId: string): Promise<ReferralAttributionRecord | null>;
  updateAttribution(id: string, patch: Partial<ReferralAttributionRecord>): Promise<ReferralAttributionRecord | null>;
  getReferralProgram(): Promise<ReferralProgram>;
  updateReferralProgram(patch: Partial<ReferralProgram>): Promise<ReferralProgram>;
  listReferralRewards(referrerId: string): Promise<ReferralRewardRecord[]>;
  listReferralRewardsForFee(feeId: string): Promise<ReferralRewardRecord[]>;
  createReferralReward(input: Omit<ReferralRewardRecord, "id" | "createdAt">): Promise<ReferralRewardRecord>;

  createTrade(input: Omit<TradeRecord, "id" | "createdAt" | "confirmedAt">): Promise<TradeRecord>;
  updateTrade(id: string, patch: Partial<TradeRecord>): Promise<TradeRecord | null>;
  getTradeByTx(userId: string, txHash: string): Promise<TradeRecord | null>;
  listTrades(userId: string, limit: number): Promise<TradeRecord[]>;
  recordFee(input: Omit<FeeRecord, "id" | "createdAt">): Promise<FeeRecord>;
  listFees(userId: string, limit: number): Promise<FeeRecord[]>;
  listAllFees(limit: number): Promise<FeeRecord[]>;
  listPendingTrades(limit: number): Promise<TradeRecord[]>;

  listTreasuryWallets(): Promise<TreasuryWalletRecord[]>;
  upsertTreasuryWallet(input: Omit<TreasuryWalletRecord, "id" | "createdAt"> & { id?: string }): Promise<TreasuryWalletRecord>;
  getFeeRate(feeType: string): Promise<FeeRateRecord | null>;
  setFeeRate(input: Omit<FeeRateRecord, "id" | "createdAt">): Promise<FeeRateRecord>;
  recordTradeExecution(input: Omit<TradeExecutionRecord, "id" | "createdAt">): Promise<TradeExecutionRecord>;
  listTradeExecutions(limit: number): Promise<TradeExecutionRecord[]>;
  recordTradingFee(input: Omit<TradingFeeRecord, "id" | "createdAt" | "confirmedAt">): Promise<TradingFeeRecord>;
  listTradingFees(limit: number, chainId?: string): Promise<TradingFeeRecord[]>;
  listUserTradingFees(userId: string, limit: number): Promise<TradingFeeRecord[]>;
  recordTreasuryTransfer(input: Omit<TreasuryTransferRecord, "id" | "createdAt">): Promise<TreasuryTransferRecord>;
  listTreasuryTransfers(limit: number): Promise<TreasuryTransferRecord[]>;

  createReport(input: Omit<ReportRecord, "id" | "createdAt" | "status">): Promise<ReportRecord>;
  listReports(status?: string): Promise<ReportRecord[]>;
  updateReport(id: string, patch: Partial<ReportRecord>): Promise<void>;
  appendAudit(input: Omit<AuditRecord, "id" | "createdAt">): Promise<void>;
  listAudit(limit: number): Promise<AuditRecord[]>;
}
