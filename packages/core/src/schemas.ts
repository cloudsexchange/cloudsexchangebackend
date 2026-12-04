import { z } from "zod";
import { CHAIN_IDS } from "./chains";
import { isAddressForChain, isEvmAddress, isSolanaAddress } from "./identity";

const chainId = z.enum(CHAIN_IDS as [string, ...string[]]);
const address = z.string().trim().min(20).max(100);
const decimal = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "Enter a positive decimal amount")
  .max(60);
const optionalDecimal = decimal.optional().or(z.literal("").transform(() => undefined));
const bps = z.number().int().min(1).max(5000);
const txHash = z.string().trim().min(40).max(120).optional();

export const tokenParamSchema = z
  .object({ chain: chainId, address })
  .refine((v) => isAddressForChain(v.chain, v.address), {
    message: "Address does not look valid for the selected chain",
    path: ["address"],
  });

export const calloutSchema = z
  .object({
    chain: chainId,
    tokenAddress: address,
    tokenSymbol: z.string().trim().min(1).max(20).optional(),
    tokenName: z.string().trim().min(1).max(80).optional(),
    direction: z.enum(["bullish", "bearish", "informational"]),
    entryPrice: optionalDecimal,
    marketCapUsd: optionalDecimal,
    targetPrice: optionalDecimal,
    stopPrice: optionalDecimal,
    horizon: z.enum(["intraday", "days", "weeks", "months"]).optional(),
    thesis: z.string().trim().min(20).max(2000),
    tags: z.array(z.string().trim().min(1).max(24)).max(6).optional(),
    txHash,
    walletAddress: address.optional(),
    visibility: z.enum(["public", "followers"]).default("public"),
  })
  .refine((v) => isAddressForChain(v.chain, v.tokenAddress), {
    message: "Token address does not look valid for the selected chain",
    path: ["tokenAddress"],
  })
  .refine((v) => !v.txHash || v.txHash.length > 0, { message: "Invalid transaction hash", path: ["txHash"] });

export const commentSchema = z.object({
  body: z.string().trim().min(1).max(1000),
  parentId: z.string().uuid().nullable().optional(),
});

export const reportSchema = z.object({
  targetType: z.enum(["callout", "comment", "profile", "wallet"]),
  targetId: z.string().min(1).max(100),
  reason: z.enum(["spam", "harassment", "misleading", "impersonation", "scam", "other"]),
  detail: z.string().trim().max(1000).optional(),
});

export const profileUpdateSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,24}$/, "Use 3–24 lowercase letters, numbers, or underscores"),
  displayName: z.string().trim().min(1).max(50),
  bio: z.string().trim().max(280).optional(),
  avatarUrl: z.string().url().max(500).optional().or(z.literal("")),
  publicProfile: z.boolean().optional(),
  publicWallets: z.boolean().optional(),
  publicActivity: z.boolean().optional(),
});

export const tradeQuoteSchema = z
  .object({
    chain: chainId,
    inputMint: address,
    outputMint: address,
    amount: decimal,
    side: z.enum(["buy", "sell"]),
    slippageBps: bps.default(75),
    walletAddress: address.optional(),
  })
  .refine((v) => v.inputMint !== v.outputMint, { message: "Input and output tokens must differ", path: ["outputMint"] })
  .refine((v) => isAddressForChain(v.chain, v.inputMint) && isAddressForChain(v.chain, v.outputMint), {
    message: "Token address is invalid for this chain",
    path: ["inputMint"],
  });

export const executorRequestSchema = z.object({
  chain: chainId,
  quoteId: z.string().trim().min(1).max(200).optional(),
  inputMint: address,
  outputMint: address,
  amount: decimal,
  slippageBps: bps,
  walletAddress: address,
  idempotencyKey: z.string().uuid(),
});

export const orderSchema = z
  .object({
    chain: chainId,
    tokenAddress: address,
    side: z.enum(["buy", "sell"]),
    type: z.enum(["limit_buy", "limit_sell", "stop_loss", "take_profit", "trailing_stop", "dca"]),
    triggerPriceUsd: z.number().positive().finite(),
    amount: decimal,
    amountKind: z.enum(["usd", "token", "percent"]).default("usd"),
    slippageBps: bps.default(100),
    expiresAt: z.string().datetime().optional(),
    walletAddress: address,
    trailingBps: z.number().int().min(50).max(5000).optional(),
    dcaIntervalSeconds: z.number().int().min(60).max(86400 * 30).optional(),
  })
  .refine((v) => isAddressForChain(v.chain, v.tokenAddress), { message: "Invalid token address", path: ["tokenAddress"] })
  .refine((v) => v.type !== "dca" || v.dcaIntervalSeconds != null, {
    message: "DCA orders need an interval",
    path: ["dcaIntervalSeconds"],
  });

export const copyStrategySchema = z.object({
  name: z.string().trim().min(2).max(60),
  trackedWallet: z.string().trim().min(20).max(100),
  chain: z.enum(["solana", "ethereum", "base", "bsc", "arbitrum", "polygon", "optimism", "avalanche"]),
  buyMirroring: z.boolean(),
  sellMirroring: z.boolean(),
  fixedBuyUsd: z.number().positive().max(100_000).nullable(),
  sizePercent: z.number().positive().max(100).nullable(),
  maxTradeUsd: z.number().positive().max(100_000),
  maxPositionUsd: z.number().positive().max(1_000_000),
  maxDailySpendUsd: z.number().positive().max(1_000_000),
  maxExposureUsd: z.number().positive().max(10_000_000),
  maxSlippageBps: bps,
  minLiquidityUsd: z.number().min(0).max(1_000_000_000),
  minMarketCapUsd: z.number().min(0).nullable(),
  maxMarketCapUsd: z.number().min(0).nullable(),
  minTokenAgeSeconds: z.number().int().min(0).max(86400 * 365),
  minSecurityScore: z.number().int().min(0).max(100).nullable(),
  allowlist: z.array(address).max(50),
  blocklist: z.array(address).max(50),
  walletAddress: address,
});

export const watchlistSchema = z.object({
  chain: chainId,
  tokenAddress: address,
  symbol: z.string().max(20).optional(),
  name: z.string().max(80).optional(),
  note: z.string().max(280).optional(),
});

export const walletLinkSchema = z.object({
  chain: chainId,
  address,
  label: z.string().trim().max(40).optional(),
  provider: z.enum(["external", "embedded"]).default("external"),
  makePrimary: z.boolean().default(false),
});

export const notificationPreferencesSchema = z.object({
  inApp: z.boolean(),
  email: z.boolean(),
  browser: z.boolean(),
  trades: z.boolean(),
  orders: z.boolean(),
  copyTrading: z.boolean(),
  social: z.boolean(),
  priceAlerts: z.boolean(),
  security: z.boolean(),
  quietHoursStart: z.number().int().min(0).max(23).nullable(),
  quietHoursEnd: z.number().int().min(0).max(23).nullable(),
});

export const settingsSchema = z.object({
  defaultChain: chainId,
  defaultSlippageBps: bps,
  priorityFee: z.enum(["low", "medium", "high", "turbo"]),
  mevProtection: z.boolean(),
  confirmations: z.enum(["fast", "balanced", "safe"]),
  tableDensity: z.enum(["compact", "comfortable"]),
  currency: z.literal("USD"),
  timezone: z.string().max(64),
  defaultTimeframe: z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]),
});

export const referralCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4,16}$/, "Referral codes are 4–16 letters or numbers");

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const feedQuerySchema = z.object({
  tab: z.enum(["latest", "following", "trending", "tokens"]).default("latest"),
  chain: chainId.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type CalloutInput = z.infer<typeof calloutSchema>;
export type TradeQuoteInput = z.infer<typeof tradeQuoteSchema>;
export type OrderInput = z.infer<typeof orderSchema>;
export type CopyStrategyInput = z.infer<typeof copyStrategySchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

/** Relaxed validators used by non-EVM callout wallets. */
export const walletAddressSchema = z
  .string()
  .trim()
  .refine((v) => isEvmAddress(v) || isSolanaAddress(v), "Invalid wallet address");
