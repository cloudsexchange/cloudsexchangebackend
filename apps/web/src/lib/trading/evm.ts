import { encodeFunctionData, erc20Abi } from "viem";
import { requireChain } from "@clouds/core";
import { fetchJson, HttpError } from "@/lib/http";

const ZEROX_BASE = "https://api.0x.org";

export interface ZeroExFee {
  amount: string;
  token: string;
  type: string;
}

export interface ZeroExPrice {
  chainId?: number;
  buyAmount: string;
  sellAmount: string;
  minBuyAmount?: string;
  liquidityAvailable: boolean;
  totalNetworkFee?: string;
  issues?: {
    allowance?: { actual: string; spender: string } | null;
    balance?: { actual: string; expected: string } | null;
  };
  fees?: {
    integratorFee?: ZeroExFee | null;
    zeroExFee?: ZeroExFee | null;
  };
  zid?: string;
}

export interface ZeroExQuote extends ZeroExPrice {
  chainId: number;
  price?: string;
  guaranteedPrice?: string;
  estimatedPriceImpact?: string | null;
  transaction: {
    to: string;
    data: string;
    value: string;
    gas: string;
    gasPrice?: string;
  };
  requestId?: string;
  quoteId?: string;
}

export class ZeroExError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "ZeroExError";
  }
}

export function zeroExAvailable(): boolean {
  return Boolean(process.env.ZEROEX_API_KEY);
}

export interface ZeroExRequestInput {
  chain: string;
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker?: string;
  slippageBps: number;
}

export interface ZeroExFeeOptions {
  feeRecipient?: string | null;
  feeBps?: number;
  feeToken?: string | null;
}

export function buildZeroExParams(input: ZeroExRequestInput, fee?: ZeroExFeeOptions): URLSearchParams {
  const chain = requireChain(input.chain);
  if (!chain.evmChainId) throw new ZeroExError("Chain is not EVM.", 400);

  const params = new URLSearchParams({
    chainId: String(chain.evmChainId),
    sellToken: input.sellToken,
    buyToken: input.buyToken,
    sellAmount: input.sellAmount,
    slippageBps: String(input.slippageBps),
  });
  if (input.taker) {
    params.set("taker", input.taker);
  }

  const feeRecipient = fee?.feeRecipient ?? process.env.EVM_FEE_RECIPIENT;
  if (feeRecipient) {
    params.set("swapFeeRecipient", feeRecipient);
    params.set("swapFeeBps", String(fee?.feeBps ?? 75));
    params.set("swapFeeToken", fee?.feeToken ?? input.buyToken ?? input.sellToken);
  }
  return params;
}

async function fetchZeroEx<T>(path: "/swap/allowance-holder/price" | "/swap/allowance-holder/quote", input: ZeroExRequestInput, fee?: ZeroExFeeOptions): Promise<T> {
  const key = process.env.ZEROEX_API_KEY;
  if (!key) throw new ZeroExError("0x API key is not configured.", 503);
  const params = buildZeroExParams(input, fee);

  try {
    return await fetchJson<T>(`${ZEROX_BASE}${path}?${params.toString()}`, {
      timeoutMs: 10_000,
      retries: 1,
      headers: { "0x-api-key": key, "0x-version": "v2" },
    });
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) {
      throw new ZeroExError("0x rate limit reached. Try again shortly.", 429);
    }
    if (error instanceof HttpError && (error.status === 400 || error.status === 422)) {
      throw new ZeroExError("0x could not quote this trade. Check the amount, token, and liquidity.", 422);
    }
    throw new ZeroExError(error instanceof Error ? `0x quote failed: ${error.message}` : "0x quote failed.");
  }
}

export async function zeroExPrice(input: ZeroExRequestInput, fee?: ZeroExFeeOptions): Promise<ZeroExPrice> {
  return fetchZeroEx<ZeroExPrice>("/swap/allowance-holder/price", input, fee);
}

export async function zeroExQuote(input: ZeroExRequestInput & { taker: string }, fee?: ZeroExFeeOptions): Promise<ZeroExQuote> {
  return fetchZeroEx<ZeroExQuote>("/swap/allowance-holder/quote", input, fee);
}

/**
 * Exact approval, never unlimited. The allowance is set to the sell amount for
 * this trade, so an exploit cannot drain the full token balance.
 */
export function encodeExactApproval(spender: `0x${string}`, amount: bigint): `0x${string}` {
  return encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [spender, amount],
  });
}

export function needsApproval(quote: ZeroExQuote, sellAmount: bigint): { needed: boolean; spender: `0x${string}` | null } {
  const allowance = quote.issues?.allowance;
  if (!allowance) return { needed: false, spender: null };
  const actual = BigInt(allowance.actual || "0");
  return { needed: actual < sellAmount, spender: allowance.spender as `0x${string}` };
}
