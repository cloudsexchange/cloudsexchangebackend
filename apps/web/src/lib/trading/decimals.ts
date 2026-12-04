import { createPublicClient, http, erc20Abi, type Address } from "viem";
import { arbitrum, avalanche, base, bsc, linea, mainnet, mantle, optimism, polygon, scroll } from "viem/chains";
import { cacheGet, cacheSet } from "@/lib/cache";
import { requireChain } from "@clouds/core";
import { evmRpcUrl, solanaRpcUrl } from "@/lib/env";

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

export async function solanaMintDecimals(mint: string): Promise<number | null> {
  const key = `dec:sol:${mint}`;
  const hit = await cacheGet<number>(key);
  if (hit != null) return hit;
  try {
    const response = await fetch(solanaRpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getAccountInfo",
        params: [mint, { encoding: "jsonParsed" }],
      }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await response.json()) as {
      result?: { value?: { data?: { parsed?: { info?: { decimals?: number } } } } };
    };
    const decimals = json.result?.value?.data?.parsed?.info?.decimals;
    if (typeof decimals === "number") {
      await cacheSet(key, decimals, 3600);
      return decimals;
    }
  } catch {
    // fall through
  }
  return null;
}

export async function evmTokenDecimals(chainId: string, token: string): Promise<number | null> {
  const chain = requireChain(chainId);
  if (token.toLowerCase() === chain.native.address.toLowerCase()) return chain.native.decimals;
  const key = `dec:evm:${chainId}:${token}`;
  const hit = await cacheGet<number>(key);
  if (hit != null) return hit;
  const definition = VIEM_CHAINS[chainId as keyof typeof VIEM_CHAINS];
  const rpc = evmRpcUrl(chainId) ?? PUBLIC_RPC[chainId];
  if (!definition || !rpc) return null;
  try {
    const client = createPublicClient({ chain: definition, transport: http(rpc, { timeout: 8000 }) });
    const decimals = await client.readContract({
      address: token as Address,
      abi: erc20Abi,
      functionName: "decimals",
    });
    const value = Number(decimals);
    await cacheSet(key, value, 3600);
    return value;
  } catch {
    return null;
  }
}

export async function tokenDecimals(chainId: string, token: string): Promise<number | null> {
  return chainId === "solana" ? solanaMintDecimals(token) : evmTokenDecimals(chainId, token);
}
