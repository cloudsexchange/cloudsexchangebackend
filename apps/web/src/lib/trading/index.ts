import { randomUUID } from "node:crypto";
import {
  CLOUDS_FEE_BPS,
  formatUnits,
  parseUnits,
  platformFee,
  requireChain,
} from "@clouds/core";
import { cacheGet, cacheSet } from "@/lib/cache";
import { getPublicConfig, solanaRpcUrl } from "@/lib/env";
import { tokenPrices } from "@/lib/market/prices";
import { ApiError } from "@/lib/api";
import { tokenDecimals } from "./decimals";
import { encodeExactApproval, needsApproval, zeroExAvailable, zeroExQuote, type ZeroExQuote } from "./evm";
import { feeAccountMint, jupiterBuild, jupiterSwapTransaction, type JupiterBuildResponse } from "./jupiter";
import { evmFeeRecipient, solanaFeeAccount, tradingFeeBps, treasuryAddress } from "@/lib/treasury";

export interface RouteHop {
  label: string;
  percent: number;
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
  inputDecimals: number | null;
  outputDecimals: number | null;
  inputHuman: string | null;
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
  route: RouteHop[];
  networkFeeUsd: number | null;
  createdAt: string;
  expiresAt: string;
  executionEnabled: boolean;
  executionBlockReason: string | null;
  warnings: string[];
}

interface StoredQuote {
  view: QuoteView;
  raw: JupiterBuildResponse | ZeroExQuote;
  walletAddress: string | null;
}

const QUOTE_TTL_SECONDS = 45;

async function executionState(chain: string): Promise<{ enabled: boolean; reason: string | null }> {
  const config = getPublicConfig();
  if (chain === "solana") {
    const treasury = await treasuryAddress("solana");
    if (!treasury && !process.env.SOLANA_FEE_ACCOUNT) {
      return {
        enabled: false,
        reason:
          "Live Solana execution is disabled: no treasury wallet is configured (treasury_wallets table or SOLANA_TREASURY_ADDRESS), so the platform fee cannot be collected in the swap transaction.",
      };
    }
    void config;
    return { enabled: true, reason: null };
  }
  if (!config.trading.evm.zeroExConfigured) {
    return {
      enabled: false,
      reason: "Live EVM execution is disabled: ZEROEX_API_KEY is not configured on the server.",
    };
  }
  const recipient = await evmFeeRecipient(chain);
  if (!recipient) {
    return {
      enabled: false,
      reason: `Live ${chain} execution is disabled: no treasury wallet is configured for this chain, so the platform fee cannot be collected.`,
    };
  }
  return { enabled: true, reason: null };
}

export async function createQuote(input: {
  chain: string;
  inputMint: string;
  outputMint: string;
  amount: string;
  side: "buy" | "sell";
  slippageBps: number;
  walletAddress?: string | null;
}): Promise<QuoteView> {
  const chain = requireChain(input.chain);
  const { inputMint, outputMint } = input;
  if (chain.status === "coming_soon" || chain.status === "maintenance") {
    throw new ApiError(409, "chain_unavailable", `${chain.name} trading is ${chain.status.replace("_", " ")}.`);
  }

  const [inDecimals, outDecimals] = await Promise.all([
    tokenDecimals(input.chain, inputMint),
    tokenDecimals(input.chain, outputMint),
  ]);
  if (inDecimals == null) throw new ApiError(422, "unknown_decimals", "Could not read input token decimals.");

  let amountBase: bigint;
  try {
    amountBase = parseUnits(input.amount, inDecimals);
  } catch {
    throw new ApiError(422, "invalid_amount", "Enter a valid positive amount.");
  }
  if (amountBase <= 0n) throw new ApiError(422, "invalid_amount", "Amount must be greater than zero.");

  const state = await executionState(input.chain);
  const feeBps = await tradingFeeBps();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + QUOTE_TTL_SECONDS * 1000);

  if (input.chain === "solana") {
    if (!input.walletAddress) {
      throw new ApiError(422, "wallet_required", "Connect a Solana wallet before requesting a quote.");
    }
    const feeRoute = await solanaFeeAccount(outputMint);
    const feeAccount = feeRoute?.feeAccount ?? null;
    const configuredFeeMint = feeAccount ? await feeAccountMint(solanaRpcUrl(), feeAccount) : null;
    const feeAccountMatchesOutput = configuredFeeMint === outputMint;
    const solanaExecutionState = !feeAccount
      ? state
      : feeAccountMatchesOutput
        ? state
        : {
            enabled: false,
            reason: configuredFeeMint
              ? `Live Solana execution is disabled for this output token: the treasury fee account does not hold this mint (${outputMint.slice(0, 8)}…). Create the treasury ATA for this mint before enabling fee collection.`
              : "Live Solana execution is disabled: the treasury fee account could not be verified on Solana mainnet.",
          };
    const quote = await jupiterBuild(
      inputMint,
      outputMint,
      amountBase.toString(),
      input.slippageBps,
      input.walletAddress,
      feeAccountMatchesOutput ? feeAccount : null,
      feeBps,
    );
    const feeAmount = platformFee(BigInt(quote.outAmount), feeBps).toString();
    const route = (quote.routePlan ?? []).map((hop) => ({
      label: hop.swapInfo?.label ?? "AMM",
      percent: hop.percent ?? 0,
    }));
    const prices = await tokenPrices([inputMint, outputMint]);
    const outHuman = outDecimals != null ? Number(formatUnits(BigInt(quote.outAmount), outDecimals)) : null;
    const notionalUsd =
      (outHuman != null ? outHuman * (prices[outputMint]?.usd ?? 0) : 0) ||
      Number(formatUnits(amountBase, inDecimals)) * (prices[inputMint]?.usd ?? 0) ||
      null;
    const feeHuman = outDecimals != null ? Number(formatUnits(BigInt(feeAmount), outDecimals)) : null;
    const view: QuoteView = {
      id: `q_${randomUUID()}`,
      provider: "jupiter",
      chain: "solana",
      side: input.side,
      inputMint,
      outputMint,
      inputAmount: quote.inAmount,
      outputAmount: quote.outAmount,
      minOutputAmount: quote.otherAmountThreshold,
      inputDecimals: inDecimals,
      outputDecimals: outDecimals,
      inputHuman: formatUnits(amountBase, inDecimals),
      outputHuman: outHuman != null ? formatUnits(BigInt(quote.outAmount), outDecimals!) : null,
      inputSymbol: prices[inputMint]?.symbol ?? null,
      outputSymbol: prices[outputMint]?.symbol ?? null,
      notionalUsd: notionalUsd && Number.isFinite(notionalUsd) ? notionalUsd : null,
      feeBps: Number(feeBps),
      feeAmount,
      feeUsd: feeHuman != null && prices[outputMint]?.usd != null ? feeHuman * prices[outputMint]!.usd! : null,
      priceImpactPct: Math.abs(Number(quote.priceImpactPct) * 100),
      slippageBps: quote.slippageBps ?? input.slippageBps,
      route,
      networkFeeUsd: null,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      executionEnabled: solanaExecutionState.enabled,
      executionBlockReason: solanaExecutionState.reason,
      warnings: [
        "Quotes move with the market. Execution re-validates the route and minimum received amount before signing.",
        ...(!feeAccountMatchesOutput
          ? ["The displayed platform fee is calculated separately and this quote cannot execute until the treasury holds an account for its output token."]
          : []),
      ],
    };
    const stored: StoredQuote = { view, raw: quote, walletAddress: input.walletAddress ?? null };
    await cacheSet(`quote:${view.id}`, stored, QUOTE_TTL_SECONDS);
    return view;
  }

  if (!zeroExAvailable()) {
    throw new ApiError(
      503,
      "provider_not_configured",
      "EVM quotes require ZEROEX_API_KEY. Add the key on the server, then retry.",
    );
  }
  if (!input.walletAddress) throw new ApiError(422, "wallet_required", "Connect a wallet before requesting an EVM quote.");

  const feeRecipient = await evmFeeRecipient(input.chain);
  const quote = await zeroExQuote(
    {
      chain: input.chain,
      sellToken: inputMint,
      buyToken: outputMint,
      sellAmount: amountBase.toString(),
      taker: input.walletAddress,
      slippageBps: input.slippageBps,
    },
    feeRecipient
      ? { feeRecipient: feeRecipient.address, feeBps: Number(feeBps), feeToken: outputMint }
      : undefined,
  );
  if (!quote.liquidityAvailable) {
    throw new ApiError(422, "no_liquidity", "No executable route is available for this trade.");
  }

  const integratorFee = quote.fees?.integratorFee ?? null;
  const feeAmount = integratorFee?.amount ?? platformFee(BigInt(quote.buyAmount), feeBps).toString();
  const prices = await tokenPrices([inputMint, outputMint]);
  const feeTokenAddress = integratorFee?.token ?? outputMint;
  const feeDecimals =
    feeTokenAddress.toLowerCase() === outputMint.toLowerCase()
      ? outDecimals
      : feeTokenAddress.toLowerCase() === inputMint.toLowerCase()
        ? inDecimals
        : await tokenDecimals(input.chain, feeTokenAddress);
  const feeSymbol =
    feeTokenAddress.toLowerCase() === outputMint.toLowerCase()
      ? prices[outputMint]?.symbol ?? null
      : feeTokenAddress.toLowerCase() === inputMint.toLowerCase()
        ? prices[inputMint]?.symbol ?? null
        : null;
  const outHuman = outDecimals != null ? Number(formatUnits(BigInt(quote.buyAmount), outDecimals)) : null;
  const inHuman = Number(formatUnits(amountBase, inDecimals));
  const notionalUsd =
    inHuman * (prices[inputMint]?.usd ?? 0) || (outHuman != null ? outHuman * (prices[outputMint]?.usd ?? 0) : 0) || null;
  const feeHuman = feeDecimals != null ? Number(formatUnits(BigInt(feeAmount), feeDecimals)) : null;
  const view: QuoteView = {
    id: `q_${randomUUID()}`,
    provider: "0x",
    chain: input.chain,
    side: input.side,
    inputMint,
    outputMint,
    inputAmount: quote.sellAmount,
    outputAmount: quote.buyAmount,
    minOutputAmount: quote.minBuyAmount ?? quote.buyAmount,
    inputDecimals: inDecimals,
    outputDecimals: outDecimals,
    inputHuman: inHuman.toString(),
    outputHuman: outHuman != null ? formatUnits(BigInt(quote.buyAmount), outDecimals!) : null,
    inputSymbol: prices[inputMint]?.symbol ?? null,
    outputSymbol: prices[outputMint]?.symbol ?? null,
    notionalUsd: notionalUsd && Number.isFinite(notionalUsd) ? notionalUsd : null,
    feeBps: Number(feeBps),
    feeAmount,
    feeUsd: feeHuman != null && prices[feeTokenAddress]?.usd != null ? feeHuman * prices[feeTokenAddress]!.usd! : null,
    fees: quote.fees ? { integratorFee } : undefined,
    integratorFeeMeta: integratorFee ? { decimals: feeDecimals, symbol: feeSymbol } : null,
    priceImpactPct: quote.estimatedPriceImpact != null ? Math.abs(Number(quote.estimatedPriceImpact)) : null,
    slippageBps: input.slippageBps,
    route: [{ label: "0x allowance holder", percent: 100 }],
    networkFeeUsd: quote.totalNetworkFee ? Number(formatUnits(BigInt(quote.totalNetworkFee), 18)) : null,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    executionEnabled: state.enabled,
    executionBlockReason: state.reason,
    warnings: [
      quote.issues?.allowance
        ? "An ERC-20 allowance is required. Clouds requests an exact approval for this trade, not an unlimited one."
        : "Token approvals are not required for this route.",
      "Execution re-checks balance, allowance, and minimum received amount before signing.",
    ],
  };
  const stored: StoredQuote = { view, raw: quote, walletAddress: input.walletAddress };
  await cacheSet(`quote:${view.id}`, stored, QUOTE_TTL_SECONDS);
  return view;
}

export async function getStoredQuote(id: string): Promise<StoredQuote | null> {
  return cacheGet<StoredQuote>(`quote:${id}`);
}

export interface PreparedSolanaSwap {
  kind: "solana";
  quote: QuoteView;
  transactionBase64: string;
  lastValidBlockHeight: number | null;
}

export interface PreparedEvmSwap {
  kind: "evm";
  quote: QuoteView;
  transaction: { to: string; data: string; value: string; gas: string };
  approval: { to: string; data: string; value: "0"; spender: string } | null;
}

export async function prepareSwap(quoteId: string, walletAddress: string): Promise<PreparedSolanaSwap | PreparedEvmSwap> {
  const stored = await getStoredQuote(quoteId);
  if (!stored) {
    throw new ApiError(410, "quote_expired", "This quote expired. Request a fresh quote.");
  }
  if (new Date(stored.view.expiresAt).getTime() < Date.now()) {
    throw new ApiError(410, "quote_expired", "This quote expired. Request a fresh quote.");
  }
  if (!stored.view.executionEnabled) {
    throw new ApiError(409, "execution_disabled", stored.view.executionBlockReason ?? "Execution is disabled.");
  }

  if (stored.view.chain === "solana") {
    const feeRoute = await solanaFeeAccount(stored.view.outputMint);
    const feeAccount = feeRoute?.feeAccount ?? null;
    if (!feeAccount) {
      throw new ApiError(503, "fee_not_configured", "No Solana treasury fee account is configured.");
    }
    const mint = await feeAccountMint(solanaRpcUrl(), feeAccount);
    if (!mint) {
      throw new ApiError(409, "fee_account_invalid", "The treasury fee account could not be read on-chain.");
    }
    if (mint !== stored.view.outputMint) {
      throw new ApiError(
        409,
        "fee_account_mismatch",
        `The configured fee account holds a different mint than this route's output. Cloud fee collection requires a fee token account for the output mint (${stored.view.outputMint.slice(0, 8)}…).`,
      );
    }
    const swap = await jupiterSwapTransaction(stored.raw as JupiterBuildResponse, walletAddress, solanaRpcUrl());
    if (swap.simulationError) {
      throw new ApiError(422, "simulation_failed", `Jupiter simulation failed: ${swap.simulationError}`);
    }
    return {
      kind: "solana",
      quote: stored.view,
      transactionBase64: swap.swapTransaction,
      lastValidBlockHeight: swap.lastValidBlockHeight ?? null,
    };
  }

  const raw = stored.raw as ZeroExQuote;
  const sellAmount = BigInt(raw.sellAmount);
  const approval = needsApproval(raw, sellAmount);
  return {
    kind: "evm",
    quote: stored.view,
    transaction: {
      to: raw.transaction.to,
      data: raw.transaction.data,
      value: raw.transaction.value ?? "0",
      gas: raw.transaction.gas,
    },
    approval:
      approval.needed && approval.spender
        ? {
            to: stored.view.inputMint,
            data: encodeExactApproval(approval.spender, sellAmount),
            value: "0",
            spender: approval.spender,
          }
        : null,
  };
}

export { QUOTE_TTL_SECONDS };
