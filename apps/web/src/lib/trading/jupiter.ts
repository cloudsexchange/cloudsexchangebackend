import {
  AddressLookupTableAccount,
  type Blockhash,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { fetchJson } from "@/lib/http";
import { CLOUDS_FEE_BPS } from "@clouds/core";

const JUP_BASE = "https://api.jup.ag/swap/v2";

export interface JupiterBuildResponse {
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
    bps?: number;
  }>;
  computeBudgetInstructions: JupiterInstruction[];
  setupInstructions: JupiterInstruction[];
  swapInstruction: JupiterInstruction;
  cleanupInstruction: JupiterInstruction | null;
  otherInstructions: JupiterInstruction[];
  tipInstruction: JupiterInstruction | null;
  addressesByLookupTableAddress: Record<string, string[]> | null;
  transactionVersion: number;
  blockhashWithMetadata: { blockhash: number[]; lastValidBlockHeight: number };
}

interface JupiterInstruction {
  programId: string;
  accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
  data: string;
}

export class JupiterError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "JupiterError";
  }
}

export async function jupiterBuild(
  inputMint: string,
  outputMint: string,
  amount: string,
  slippageBps: number,
  taker: string,
  feeAccount?: string | null,
  feeBps?: bigint,
): Promise<JupiterBuildResponse> {
  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount,
    taker,
    slippageBps: String(slippageBps),
    transactionVersion: "0",
    wrapAndUnwrapSol: "true",
    computeUnitPricePercentile: "high",
  });
  if (feeAccount) {
    params.set("platformFeeBps", String(Number(feeBps ?? CLOUDS_FEE_BPS)));
    params.set("feeAccount", feeAccount);
  }

  try {
    const apiKey = process.env.JUPITER_API_KEY;
    return await fetchJson<JupiterBuildResponse>(`${JUP_BASE}/build?${params.toString()}`, {
      headers: apiKey ? { "x-api-key": apiKey } : undefined,
      timeoutMs: 15_000,
      retries: 1,
    });
  } catch (error) {
    throw new JupiterError(
      error instanceof Error ? `Jupiter quote failed: ${error.message}` : "Jupiter quote failed.",
    );
  }
}

function toInstruction(instruction: JupiterInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(instruction.programId),
    keys: instruction.accounts.map((account) => ({
      pubkey: new PublicKey(account.pubkey),
      isSigner: account.isSigner,
      isWritable: account.isWritable,
    })),
    data: Buffer.from(instruction.data, "base64"),
  });
}

function lookupTables(raw: Record<string, string[]> | null): AddressLookupTableAccount[] {
  if (!raw) return [];
  return Object.entries(raw).map(([key, addresses]) => new AddressLookupTableAccount({
    key: new PublicKey(key),
    state: {
      deactivationSlot: BigInt("18446744073709551615"),
      lastExtendedSlot: 0n,
      lastExtendedSlotStartIndex: 0,
      addresses: addresses.map((address) => new PublicKey(address)),
    },
  }));
}

export interface JupiterSwapResponse {
  swapTransaction: string;
  lastValidBlockHeight?: number;
  simulationError?: string | null;
}

/** Assemble the exact V2 instructions into a wallet-signable v0 transaction. */
export async function jupiterSwapTransaction(
  build: JupiterBuildResponse,
  userPublicKey: string,
  rpcUrl: string,
): Promise<JupiterSwapResponse> {
  try {
    const instructions = [
      ...build.setupInstructions.map(toInstruction),
      toInstruction(build.swapInstruction),
      ...(build.cleanupInstruction ? [toInstruction(build.cleanupInstruction)] : []),
      ...build.otherInstructions.map(toInstruction),
      ...(build.tipInstruction ? [toInstruction(build.tipInstruction)] : []),
    ];
    const computeBudgetInstructions = build.computeBudgetInstructions.map(toInstruction);
    const lookupTableAccounts = lookupTables(build.addressesByLookupTableAddress);
    const recentBlockhash = bs58.encode(Buffer.from(build.blockhashWithMetadata.blockhash)) as Blockhash;
    const payerKey = new PublicKey(userPublicKey);
    const connection = new Connection(rpcUrl, "confirmed");
    const simulationMessage = new TransactionMessage({
      payerKey,
      recentBlockhash,
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...computeBudgetInstructions, ...instructions],
    }).compileToV0Message(lookupTableAccounts);
    const simulation = await connection.simulateTransaction(new VersionedTransaction(simulationMessage), {
      replaceRecentBlockhash: true,
      sigVerify: false,
    });
    if (simulation.value.err) {
      return { swapTransaction: "", simulationError: JSON.stringify(simulation.value.err) };
    }
    const computeUnits = Math.min(Math.ceil(Number(simulation.value.unitsConsumed ?? 1_000_000) * 1.2), 1_400_000);
    const transaction = new VersionedTransaction(new TransactionMessage({
      payerKey,
      recentBlockhash,
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }), ...computeBudgetInstructions, ...instructions],
    }).compileToV0Message(lookupTableAccounts));
    return {
      swapTransaction: Buffer.from(transaction.serialize()).toString("base64"),
      lastValidBlockHeight: build.blockhashWithMetadata.lastValidBlockHeight,
    };
  } catch (error) {
    throw new JupiterError(error instanceof Error ? `Jupiter transaction build failed: ${error.message}` : "Jupiter transaction build failed.");
  }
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
