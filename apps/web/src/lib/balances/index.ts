import { Connection, PublicKey } from "@solana/web3.js";
import {
  createPublicClient,
  http,
  erc20Abi,
  type Address,
  type PublicClient,
} from "viem";
import {
  arbitrum,
  avalanche,
  base,
  bsc,
  linea,
  mainnet,
  mantle,
  optimism,
  polygon,
  scroll,
} from "viem/chains";
import { normalizeAddress, requireChain } from "@clouds/core";
import { evmRpcUrl, solanaPublicRpcUrl, solanaRpcUrl } from "@/lib/env";
import { tokenPrices } from "@/lib/market/prices";

export interface TokenBalance {
  chain: string;
  mint: string;
  amount: string;
  uiAmount: number;
  decimals: number;
  symbol: string | null;
  name: string | null;
  imageUrl: string | null;
  priceUsd: number | null;
  valueUsd: number | null;
  isNative: boolean;
}

export interface WalletBalances {
  chain: string;
  address: string;
  native: TokenBalance | null;
  tokens: TokenBalance[];
  totalUsd: number | null;
  pricedTokens: number;
  unpricedTokens: number;
  source: string;
  warning: string | null;
}

const VIEM_CHAINS = {
  ethereum: mainnet,
  base,
  bsc,
  arbitrum,
  polygon,
  optimism,
  avalanche,
  linea,
  mantle,
  scroll,
} as const;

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

function clientFor(chain: string): PublicClient | null {
  const definition = VIEM_CHAINS[chain as keyof typeof VIEM_CHAINS];
  if (!definition) return null;
  const rpc = evmRpcUrl(chain) ?? PUBLIC_RPC[chain];
  if (!rpc) return null;
  const client = createPublicClient({ chain: definition, transport: http(rpc, { timeout: 10_000, retryCount: 1 }) });
  return client as unknown as PublicClient;
}

const WRAPPED_NATIVE: Record<string, string> = {
  ethereum: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  base: "0x4200000000000000000000000000000000000006",
  bsc: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  arbitrum: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
  polygon: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
  optimism: "0x4200000000000000000000000000000000000006",
  avalanche: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
  linea: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f",
  mantle: "0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8",
  scroll: "0x5300000000000000000000000000000000000004",
};

const ALCHEMY_NETWORKS: Record<string, string> = {
  ethereum: "eth-mainnet",
  base: "base-mainnet",
  bsc: "bnb-mainnet",
  arbitrum: "arb-mainnet",
  polygon: "polygon-mainnet",
  optimism: "opt-mainnet",
  avalanche: "avax-mainnet",
  linea: "linea-mainnet",
  mantle: "mantle-mainnet",
  scroll: "scroll-mainnet",
};

interface AlchemyWalletToken {
  network: string;
  tokenAddress: string | null;
  tokenBalance: string;
  tokenMetadata?: { decimals?: number | null; logo?: string | null; name?: string | null; symbol?: string | null } | null;
  tokenPrices?: Array<{ currency?: string; value?: string; lastUpdatedAt?: string }>;
  error?: { message?: string } | null;
}

async function alchemyEvmBalances(chainId: string, address: string): Promise<WalletBalances> {
  const chain = requireChain(chainId);
  const network = ALCHEMY_NETWORKS[chainId];
  const apiKey = process.env.ALCHEMY_API_KEY;
  if (!apiKey || !network) throw new Error(`Alchemy is not configured for ${chain.name}.`);
  const response = await fetch(`https://api.g.alchemy.com/data/v1/${encodeURIComponent(apiKey)}/assets/tokens/by-address`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      addresses: [{ address, networks: [network] }],
      withMetadata: true,
      withPrices: true,
      includeNativeTokens: true,
      includeErc20Tokens: true,
      includeBlockMetadata: false,
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const payload = await response.json() as {
    data?: { tokens?: AlchemyWalletToken[] };
    error?: { message?: string; partialErrors?: Array<{ network?: string; message?: string }> };
  };
  if (!response.ok) throw new Error(payload.error?.message ?? `Alchemy balance request failed (${response.status}).`);

  const rows = (payload.data?.tokens ?? []).filter((row) => row.network === network);
  const tokens: TokenBalance[] = [];
  const warnings: string[] = [];
  for (const row of rows) {
    if (row.error?.message) warnings.push(row.error.message);
    let raw = 0n;
    try { raw = BigInt(row.tokenBalance || "0"); } catch { warnings.push("Alchemy returned an unreadable token balance."); continue; }
    if (raw <= 0n) continue;
    const isNative = row.tokenAddress == null;
    const metadata = row.tokenMetadata ?? {};
    const decimals = Number.isInteger(metadata.decimals) && Number(metadata.decimals) >= 0 ? Number(metadata.decimals) : isNative ? chain.native.decimals : 0;
    const uiAmount = Number(raw) / 10 ** decimals;
    const priceRow = row.tokenPrices?.find((price) => price.currency?.toLowerCase() === "usd") ?? row.tokenPrices?.[0];
    const priceUsd = priceRow?.value != null && Number.isFinite(Number(priceRow.value)) ? Number(priceRow.value) : null;
    tokens.push({
      chain: chainId,
      mint: isNative ? chain.native.address : row.tokenAddress!,
      amount: raw.toString(),
      uiAmount,
      decimals,
      symbol: metadata.symbol ?? (isNative ? chain.native.symbol : null),
      name: metadata.name ?? (isNative ? chain.native.name : null),
      imageUrl: metadata.logo ?? null,
      priceUsd,
      valueUsd: priceUsd == null ? null : uiAmount * priceUsd,
      isNative,
    });
  }

  const native = tokens.find((token) => token.isNative) ?? null;
  const holdings = tokens.filter((token) => !token.isNative).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  const priced = tokens.filter((token) => token.valueUsd != null);
  const totalUsd = priced.length ? priced.reduce((sum, token) => sum + (token.valueUsd ?? 0), 0) : null;
  if (payload.error?.partialErrors?.length) warnings.push("Alchemy returned partial results for this request.");
  if (tokens.some((token) => token.priceUsd == null)) warnings.push("Some token prices are unavailable and are excluded from the total.");
  return {
    chain: chainId,
    address,
    native,
    tokens: holdings,
    totalUsd,
    pricedTokens: priced.length,
    unpricedTokens: tokens.length - priced.length,
    source: "Alchemy Portfolio API",
    warning: warnings.length ? [...new Set(warnings)].join(" ") : null,
  };
}

async function enrich(balances: TokenBalance[], nativePriceAddress?: string): Promise<void> {
  const addresses = balances.filter((b) => !b.isNative && b.uiAmount > 0).map((b) => b.mint);
  const priceKeys = [...addresses, ...(nativePriceAddress ? [nativePriceAddress] : [])].slice(0, 30);
  const prices = await tokenPrices(priceKeys);
  for (const b of balances) {
    const key = b.isNative ? (nativePriceAddress ?? b.mint) : b.mint;
    const price = prices[key]?.usd;
    b.priceUsd = price ?? null;
    b.valueUsd = price != null ? price * b.uiAmount : null;
    if (!b.symbol || b.isNative) b.symbol = b.isNative ? b.symbol : (prices[key]?.symbol ?? b.symbol);
    if (!b.name) b.name = prices[key]?.name ?? null;
    if (!b.imageUrl) b.imageUrl = prices[key]?.imageUrl ?? null;
  }
}

async function fetchSolanaAccounts(connection: Connection, owner: PublicKey) {
  const legacyPromise = connection.getParsedTokenAccountsByOwner(owner, {
    programId: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
  });
  const token2022Promise = connection
    .getParsedTokenAccountsByOwner(owner, { programId: new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb") })
    .catch(() => ({ value: [] as Awaited<typeof legacyPromise>["value"] }));
  const [legacy, token2022] = await Promise.all([legacyPromise, token2022Promise]);
  return [...legacy.value, ...token2022.value];
}

export async function getTronBalances(address: string): Promise<WalletBalances> {
  const chain = requireChain("tron");
  let trxBalance = 0n;
  let source = "TronGrid public API";
  let lastError: unknown = null;
  try {
    const response = await fetch("https://api.trongrid.io/wallet/getaccount", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address, visible: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const data = await response.json() as { balance?: string };
      trxBalance = BigInt(data.balance || "0");
    } else {
      lastError = new Error(`TronGrid returned ${response.status}`);
    }
  } catch (error) {
    lastError = error;
  }
  const nativeBalance: TokenBalance = {
    chain: "tron",
    mint: chain.native.address,
    amount: trxBalance.toString(),
    uiAmount: Number(trxBalance) / 1e6,
    decimals: chain.native.decimals,
    symbol: "TRX",
    name: "Tron",
    imageUrl: null,
    priceUsd: null,
    valueUsd: null,
    isNative: true,
  };
  await enrich([nativeBalance], chain.native.address);
  const priced = [nativeBalance].filter((b) => b.valueUsd != null);
  const total = priced.reduce((sum, b) => sum + (b.valueUsd ?? 0), 0);
  return {
    chain: "tron",
    address,
    native: nativeBalance,
    tokens: [],
    totalUsd: priced.length > 0 ? total : null,
    pricedTokens: priced.length,
    unpricedTokens: 1 - priced.length,
    source,
    warning: lastError ? "Tron balance lookup failed, showing zero balance." : null,
  };
}

export async function getSolanaBalances(address: string): Promise<WalletBalances> {
  const chain = "solana";
  const owner = new PublicKey(address);
  const nativeDef = requireChain("solana");

  // Primary RPC is Helius when configured; if it rejects (bad key, outage)
  // fall back to the public endpoint so balances degrade instead of 502ing.
  const endpoints = [solanaRpcUrl(), solanaPublicRpcUrl()];
  let lamports = 0n;
  let accounts: Awaited<ReturnType<typeof fetchSolanaAccounts>> = [];
  let source = "Solana RPC (token accounts) + DexScreener prices";
  let lastError: unknown = null;
  for (const [index, endpoint] of endpoints.entries()) {
    try {
      const connection = new Connection(endpoint, "confirmed");
      lamports = await connection.getBalance(owner);
      accounts = await fetchSolanaAccounts(connection, owner);
      if (index > 0) source = "Solana public RPC (token accounts) + DexScreener prices";
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;

  const balances: TokenBalance[] = [
    {
      chain,
      mint: nativeDef.native.address,
      amount: String(lamports),
      uiAmount: Number(lamports) / 1e9,
      decimals: 9,
      symbol: "SOL",
      name: "Solana",
      imageUrl: null,
      priceUsd: null,
      valueUsd: null,
      isNative: true,
    },
  ];

  for (const account of accounts) {
    const info = account.account.data.parsed?.info;
    if (!info?.mint || !info?.tokenAmount) continue;
    const ui = Number(info.tokenAmount.uiAmount ?? 0);
    if (!Number.isFinite(ui) || ui <= 0) continue;
    balances.push({
      chain,
      mint: info.mint,
      amount: String(info.tokenAmount.amount),
      uiAmount: ui,
      decimals: Number(info.tokenAmount.decimals ?? 0),
      symbol: null,
      name: null,
      imageUrl: null,
      priceUsd: null,
      valueUsd: null,
      isNative: false,
    });
  }

  await enrich(balances);
  const priced = balances.filter((b) => b.valueUsd != null);
  const total = priced.reduce((sum, b) => sum + (b.valueUsd ?? 0), 0);
  return {
    chain,
    address,
    native: balances[0],
    tokens: balances.filter((b) => !b.isNative).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)),
    totalUsd: priced.length > 0 ? total : null,
    pricedTokens: priced.length,
    unpricedTokens: balances.length - priced.length,
    source,
    warning:
      balances.some((b) => b.valueUsd == null)
        ? "Some token balances have no reliable USD price and are excluded from the total."
        : null,
  };
}

export async function getEvmBalances(chainId: string, address: string, tokenAddresses: string[] = []): Promise<WalletBalances> {
  if (process.env.ALCHEMY_API_KEY && ALCHEMY_NETWORKS[chainId]) return alchemyEvmBalances(chainId, address);
  const chain = requireChain(chainId);
  const client = clientFor(chainId);
  if (!client) throw new Error(`No RPC configured for ${chain.name}.`);
  const owner = address as Address;

  const nativeAmount = await client.getBalance({ address: owner });
  const nativeBalance: TokenBalance = {
    chain: chainId,
    mint: chain.native.address === "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" ? "native" : chain.native.address,
    amount: nativeAmount.toString(),
    uiAmount: Number(nativeAmount) / 10 ** chain.native.decimals,
    decimals: chain.native.decimals,
    symbol: chain.native.symbol,
    name: chain.native.name,
    imageUrl: null,
    priceUsd: null,
    valueUsd: null,
    isNative: true,
  };

  const uniqueTokens = [...new Set(tokenAddresses.map((t) => normalizeAddress(chainId, t)))].slice(0, 25);
  const tokens: TokenBalance[] = [];
  for (const token of uniqueTokens) {
    try {
      const [balance, decimals] = await Promise.all([
        client.readContract({ address: token as Address, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
        client.readContract({ address: token as Address, abi: erc20Abi, functionName: "decimals" }),
      ]);
      if (balance === 0n) continue;
      tokens.push({
        chain: chainId,
        mint: token,
        amount: balance.toString(),
        uiAmount: Number(balance) / 10 ** Number(decimals),
        decimals: Number(decimals),
        symbol: null,
        name: null,
        imageUrl: null,
        priceUsd: null,
        valueUsd: null,
        isNative: false,
      });
    } catch {
      // A token that reverts on balanceOf is not a valid holding.
    }
  }

  // Native price lookup uses the wrapped native; for the table we price the
  // native symbol via DexScreener's wrapped token pair when known.
  await enrich([nativeBalance, ...tokens], WRAPPED_NATIVE[chainId]);
  const priced = [nativeBalance, ...tokens].filter((b) => b.valueUsd != null);
  const total = priced.reduce((sum, b) => sum + (b.valueUsd ?? 0), 0);
  return {
    chain: chainId,
    address,
    native: nativeBalance,
    tokens: tokens.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)),
    totalUsd: priced.length > 0 ? total : null,
    pricedTokens: priced.length,
    unpricedTokens: tokens.length + 1 - priced.length,
    source: "EVM RPC balances + DexScreener prices",
    warning:
      tokens.length === 0
        ? "ERC-20 holdings require an indexer or known token addresses; only the native balance is shown."
        : null,
  };
}

export async function getEvmTokenBalance(chainId: string, token: string, owner: string): Promise<string> {
  const chain = requireChain(chainId);
  const client = clientFor(chainId);
  if (!client) return "0";
  if (token.toLowerCase() === chain.native.address.toLowerCase()) {
    return (await client.getBalance({ address: owner as Address })).toString();
  }
  try {
    const balance = await client.readContract({
      address: token as Address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner as Address],
    });
    return balance.toString();
  } catch {
    return "0";
  }
}
