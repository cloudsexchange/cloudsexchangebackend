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
  error: string | null;
}

export async function confirmSolana(signature: string, outputMint: string, owner: string): Promise<ConfirmationResult> {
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
    if (!response.ok) return { status: "pending", receivedAmount: null, error: null };
    const json = (await response.json()) as {
      result?: {
        meta?: {
          err: unknown;
          postTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
          preTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
        };
      } | null;
    };
    const tx = json.result;
    if (!tx) return { status: "pending", receivedAmount: null, error: null };
    if (tx.meta?.err) {
      return { status: "failed", receivedAmount: null, error: JSON.stringify(tx.meta.err).slice(0, 300) };
    }
    const post = tx.meta?.postTokenBalances?.find((b) => b.mint === outputMint && b.owner === owner);
    const pre = tx.meta?.preTokenBalances?.find((b) => b.mint === outputMint && b.owner === owner);
    let received: string | null = null;
    if (post) {
      const delta = BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? "0");
      if (delta > 0n) received = delta.toString();
    }
    return { status: "confirmed", receivedAmount: received, error: null };
  } catch {
    return { status: "pending", receivedAmount: null, error: null };
  }
}

export async function confirmEvm(chainId: string, hash: string, outputMint: string, owner: string): Promise<ConfirmationResult> {
  const definition = VIEM_CHAINS[chainId as keyof typeof VIEM_CHAINS];
  const rpc = evmRpcUrl(chainId) ?? PUBLIC_RPC[chainId];
  if (!definition || !rpc) return { status: "pending", receivedAmount: null, error: "No RPC configured." };
  try {
    const client = createPublicClient({ chain: definition, transport: http(rpc, { timeout: 10_000 }) });
    const receipt = await client.getTransactionReceipt({ hash: hash as Hash });
    if (!receipt) return { status: "pending", receivedAmount: null, error: null };
    if (receipt.status !== "success") {
      return { status: "failed", receivedAmount: null, error: "Transaction reverted." };
    }
    if (outputMint.toLowerCase() === "native" || outputMint.toLowerCase().startsWith("0xeeee")) {
      return { status: "confirmed", receivedAmount: null, error: null };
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
    return { status: "confirmed", receivedAmount: received > 0n ? received.toString() : null, error: null };
  } catch {
    return { status: "pending", receivedAmount: null, error: null };
  }
}
