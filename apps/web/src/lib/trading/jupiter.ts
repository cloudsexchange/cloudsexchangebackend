import { fetchJson } from "@/lib/http";
import { CLOUDS_FEE_BPS } from "@clouds/core";

const JUP_BASE = "https://lite-api.jup.ag/swap/v1";

export interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: "ExactIn" | "ExactOut";
  slippageBps: number;
  priceImpactPct: string;
  routePlan: Array<{
    swapInfo: { ammKey: string; label: string; inputMint: string; outputMint: string; inAmount: string; outAmount: string };
    percent: number;
  }>;
  platformFee?: { amount: string; feeBps: number } | null;
  contextSlot?: number;
  timeTaken?: number;
}

export class JupiterError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "JupiterError";
  }
}

export async function jupiterQuote(
  inputMint: string,
  outputMint: string,
  amount: string,
  slippageBps: number,
): Promise<JupiterQuoteResponse> {
  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount,
    slippageBps: String(slippageBps),
    platformFeeBps: String(Number(CLOUDS_FEE_BPS)),
    restrictIntermediateTokens: "true",
  });
  try {
    return await fetchJson<JupiterQuoteResponse>(`${JUP_BASE}/quote?${params.toString()}`, {
      timeoutMs: 10_000,
      retries: 1,
    });
  } catch (error) {
    throw new JupiterError(
      error instanceof Error ? `Jupiter quote failed: ${error.message}` : "Jupiter quote failed.",
    );
  }
}

export interface JupiterSwapResponse {
  swapTransaction: string;
  lastValidBlockHeight?: number;
  prioritizationFeeLamports?: number;
  simulationError?: string | null;
}

export async function jupiterSwapTransaction(
  quoteResponse: JupiterQuoteResponse,
  userPublicKey: string,
  feeAccount: string,
  referralAccount?: string | null,
): Promise<JupiterSwapResponse> {
  const body: Record<string, unknown> = {
    quoteResponse,
    userPublicKey,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    dynamicSlippage: false,
    prioritizationFeeLamports: {
      priorityLevelWithMaxLamports: {
        maxLamports: 2_000_000,
        priorityLevel: "high",
      },
    },
    feeAccount,
  };
  if (referralAccount) body.referralAccount = referralAccount;

  return fetchJson<JupiterSwapResponse>(`${JUP_BASE}/swap`, {
    method: "POST",
    body,
    timeoutMs: 15_000,
    retries: 0,
  });
}

export interface RpcAccountInfo {
  value: {
    data: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number } } } };
    owner?: string;
  } | null;
}

/** Verify a configured fee token account exists and matches the output mint. */
export async function feeAccountMint(rpcUrl: string, feeAccount: string): Promise<string | null> {
  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getAccountInfo",
        params: [feeAccount, { encoding: "jsonParsed" }],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { result?: RpcAccountInfo };
    return json.result?.value?.data?.parsed?.info?.mint ?? null;
  } catch {
    return null;
  }
}
