import { createPublicClient, http, parseEventLogs, erc20Abi, type Address, type Hash } from "viem";
import { arbitrum, avalanche, base, bsc, linea, mainnet, mantle, optimism, polygon, scroll } from "viem/chains";
import { solanaRpcUrl, evmRpcUrl } from "@/lib/env";

const PUBLIC_RPC: Record<string, string> = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  bsc: "https://bsc-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
  polygon: "https://polygon-bor-rpc.publicnode.com",
  optimism: "https://optimism-rpc.publicnode.com",
  avalanche: "https://avalanche-c-chain-rpc.publicnode.com",
  linea: "https://linea-rpc.publicnode.com",
  mantle: "https://mantle-rpc.publicnode.com",
  scroll: "https://scroll-rpc.publicnode.com",
};
const VIEM_CHAINS = { ethereum: mainnet, base, bsc, arbitrum, polygon, optimism, avalanche, linea, mantle, scroll } as const;

export interface ConfirmationResult {
  status: "pending" | "confirmed" | "failed";
  receivedAmount: string | null;
  /** Actual platform fee observed on-chain, in base units of feeToken. */
  feeAmount: string | null;
  feeToken: string | null;
  error: string | null;
  /**
   * True when the transaction exists and succeeded but does not belong to the
   * expected wallet or falls outside the quote's validity window — i.e. it is
   * not the trade this quote produced. Callers must not record it.
   */
  mismatch?: boolean;
}

const EMPTY: ConfirmationResult = { status: "pending", receivedAmount: null, feeAmount: null, feeToken: null, error: null };
const MISMATCH: ConfirmationResult = {
  status: "failed",
  receivedAmount: null,
  feeAmount: null,
  feeToken: null,
  error: "transaction_mismatch",
  mismatch: true,
};

export interface ConfirmWindow {
  /** Earliest acceptable block time, unix milliseconds. */
  notBefore?: number;
  /** Latest acceptable block time, unix milliseconds. */
  notAfter?: number;
}

function withinWindow(blockTimeSeconds: number | null | undefined, window?: ConfirmWindow): boolean {
  if (blockTimeSeconds == null || !window) return true;
  const ms = blockTimeSeconds * 1000;
  if (window.notBefore != null && ms < window.notBefore) return false;
  if (window.notAfter != null && ms > window.notAfter) return false;
  return true;
}

export async function confirmSolana(
  signature: string,
  outputMint: string,
  owner: string,
  treasuryOwner?: string | null,
  window?: ConfirmWindow,
): Promise<ConfirmationResult> {
  try {
    const response = await fetch(solanaRpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return EMPTY;
    const json = (await response.json()) as {
      result?: {
        blockTime?: number | null;
        meta?: {
          err: unknown;
          postTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
          preTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
        };
        transaction?: {
          message?: {
            accountKeys?: Array<string | { pubkey?: string }>;
          };
        };
      } | null;
    };
    const tx = json.result;
    if (!tx) return EMPTY;

    // Bind the transaction to the signing wallet: the fee payer (first account
    // key) must be the wallet the quote was prepared for. This stops a txHash
    // belonging to someone else's swap from being recorded against this user.
    const feePayer = tx.transaction?.message?.accountKeys?.[0];
    const feePayerAddress = typeof feePayer === "string" ? feePayer : feePayer?.pubkey;
    if (feePayerAddress && feePayerAddress !== owner) return MISMATCH;
    if (!withinWindow(tx.blockTime, window)) return MISMATCH;

    if (tx.meta?.err) {
      return { status: "failed", receivedAmount: null, feeAmount: null, feeToken: null, error: JSON.stringify(tx.meta.err).slice(0, 300) };
    }
    const post = tx.meta?.postTokenBalances ?? [];
    const pre = tx.meta?.preTokenBalances ?? [];
    const delta = (mint: string, accountOwner: string | undefined) => {
      const p = post.find((b) => b.mint === mint && b.owner === accountOwner);
      const q = pre.find((b) => b.mint === mint && b.owner === accountOwner);
      return p ? BigInt(p.uiTokenAmount.amount) - BigInt(q?.uiTokenAmount.amount ?? "0") : 0n;
    };
    const receivedDelta = delta(outputMint, owner);
    // Platform fee: output-mint balance that landed on accounts owned by the
    // treasury wallet. Only counted when the treasury owner is known — never
    // inferred from arbitrary balance changes.
    let feeAmount: string | null = null;
    if (treasuryOwner) {
      const feeDelta = delta(outputMint, treasuryOwner);
      if (feeDelta > 0n) feeAmount = feeDelta.toString();
    }
    return {
      status: "confirmed",
      receivedAmount: receivedDelta > 0n ? receivedDelta.toString() : null,
      feeAmount,
      feeToken: feeAmount != null ? outputMint : null,
      error: null,
    };
  } catch {
    return EMPTY;
  }
}

export async function confirmEvm(
  chainId: string,
  hash: string,
  outputMint: string,
  owner: string,
  feeRecipient?: string | null,
  feeToken?: string | null,
  window?: ConfirmWindow,
): Promise<ConfirmationResult> {
  const definition = VIEM_CHAINS[chainId as keyof typeof VIEM_CHAINS];
  const rpc = evmRpcUrl(chainId) ?? PUBLIC_RPC[chainId];
  if (!definition || !rpc) return { ...EMPTY, error: "No RPC configured." };
  try {
    const client = createPublicClient({ chain: definition, transport: http(rpc, { timeout: 10_000 }) });
    const receipt = await client.getTransactionReceipt({ hash: hash as Hash });
    if (!receipt) return EMPTY;

    // Bind the transaction to the signing wallet: `from` must be the wallet
    // the quote was prepared for, and the block must fall inside the quote's
    // validity window. Prevents replaying unrelated historical transactions.
    if (receipt.from && receipt.from.toLowerCase() !== owner.toLowerCase()) return MISMATCH;
    if (window && receipt.blockNumber != null) {
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      if (!withinWindow(Number(block.timestamp), window)) return MISMATCH;
    }

    if (receipt.status !== "success") {
      return { status: "failed", receivedAmount: null, feeAmount: null, feeToken: null, error: "Transaction reverted." };
    }
    let feeAmount: string | null = null;
    let feeTokenOut: string | null = null;
    if (feeRecipient && feeToken) {
      // 0x collects the integrator fee in the buy token; verify the actual
      // Transfer event to the treasury recipient.
      const logs = parseEventLogs({
        abi: erc20Abi,
        eventName: "Transfer",
        logs: receipt.logs,
      }).filter(
        (log) =>
          log.address.toLowerCase() === feeToken.toLowerCase() &&
          log.args.to?.toLowerCase() === feeRecipient.toLowerCase(),
      );
      const fee = logs.reduce((sum, log) => sum + (log.args.value ?? 0n), 0n);
      if (fee > 0n) {
        feeAmount = fee.toString();
        feeTokenOut = feeToken;
      }
    }
    if (outputMint.toLowerCase() === "native" || outputMint.toLowerCase().startsWith("0xeeee")) {
      return { status: "confirmed", receivedAmount: null, feeAmount, feeToken: feeTokenOut, error: null };
    }
    const logs = parseEventLogs({
      abi: erc20Abi,
      eventName: "Transfer",
      logs: receipt.logs,
    }).filter(
      (log) =>
        log.address.toLowerCase() === outputMint.toLowerCase() &&
        log.args.to?.toLowerCase() === owner.toLowerCase(),
    );
    const received = logs.reduce((sum, log) => sum + (log.args.value ?? 0n), 0n);
    return {
      status: "confirmed",
      receivedAmount: received > 0n ? received.toString() : null,
      feeAmount,
      feeToken: feeTokenOut,
      error: null,
    };
  } catch {
    return EMPTY;
  }
}
