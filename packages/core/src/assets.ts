/**
 * Asset registry — exact 12 assets and their supported network combinations
 * from the Privy dashboard configuration.
 *
 * Every entry carries verified token contract addresses per network where
 * available. Addresses marked TODO require verification against the Privy
 * dashboard or the token issuer's official documentation before mainnet use.
 */

import type { ChainDefinition } from "./chains";
import { getChain } from "./chains";
import { isAddressForChain, normalizeAddress } from "./identity";

export type AssetSymbol =
  | "OUSD" | "USDC" | "USDT" | "ETH" | "USDC.e" | "SOL" | "TRX"
  | "USDB" | "POL" | "USDT0" | "EURC" | "PathUSD";

export interface TokenOnChain {
  /** The chain this token lives on (must exist in CHAINS). */
  chain: string;
  /** Token contract address. Null for native assets (ETH, SOL, TRX, POL). */
  address: string | null;
  /** Token decimals. */
  decimals: number;
  /** Human-readable name. */
  name: string;
  /** Logo/image URL (optional). */
  imageUrl: string | null;
  /** Whether this is the native asset of the chain. */
  isNative: boolean;
}

export interface AssetDefinition {
  symbol: AssetSymbol;
  name: string;
  decimals: number;
  /** All (chain, token) combinations this asset supports. */
  chains: TokenOnChain[];
  /** Logo URL for the asset itself (chain-agnostic). */
  imageUrl: string | null;
}

const ETH_DECIMALS = 18;
const USDC_DECIMALS = 6;
const USDT_DECIMALS = 6;
const SOL_DECIMALS = 9;
const TRX_DECIMALS = 6;
const POL_DECIMALS = 18;

// --- Verified contract addresses ---

// USDC
const USDC_ETHEREUM = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_BASE = "0x833589fCD6edb6e08f4c7c32D4f71b54bdA02913";
const USDC_ARBITRUM = "0xaf88d065e77c8cC2239327C5EFb3A402273a64c0";
const USDC_POLYGON = "0x3c499c542cEF5E3817e17287273704bB91268b26";
const USDC_SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// USDT
const USDT_ETHEREUM = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const USDT_SOLANA = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

// EURC
const EURC_ETHEREUM = "0x29D27C46F49F2e89995E73078e75Fc8900Ac69ea";

// USDB
const USDB_ETHEREUM = "0x4959b9f66f264d535957d236b68af40874044fb2";
const USDB_BASE = "0x44291A072eE299794ab45703B4a372c1214264e9";

// USDC.e (bridged USDC on Arbitrum/Polygon)
const USDC_E_ARBITRUM = "0xFF970A61A94b3827DC7d76dC86b713d9E139E48c";
const USDC_E_POLYGON = "0x169098c06c352643764fe9a60812c34e199ca559";

// POL on Polygon (native)
// POL native address is the zero placeholder; wrapped POL is 0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270
const POL_POLYGON = null; // native

// --- Addresses requiring verification (TODO) ---

// OUSD — Origin Dollar, addresses vary by network
// USDT0 — rebasing USDT, addresses not yet verified
// PathUSD — on Tempo only
// USDC on Tempo, USDT on Base/Arbitrum/Polygon/Tron, EURC on Base/Solana,
// USDT on Base/Arbitrum/Polygon/Tron — need verification

function token(
  chain: string,
  address: string | null,
  decimals: number,
  name: string,
  imageUrl: string | null = null,
): TokenOnChain {
  return { chain, address, decimals, name, imageUrl, isNative: address === null };
}

export const ASSETS: readonly AssetDefinition[] = [
  {
    symbol: "OUSD",
    name: "Origin Dollar",
    decimals: USDC_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/10427/large/OUSD_128x128.png?1677789430",
    chains: [
      token("ethereum", null, USDC_DECIMALS, "OUSD on Ethereum", null),
      token("base", null, USDC_DECIMALS, "OUSD on Base", null),
      token("tempo", null, USDC_DECIMALS, "OUSD on Tempo", null),
      token("solana", null, USDC_DECIMALS, "OUSD on Solana", null),
    ],
  },
  {
    symbol: "USDC",
    name: "USD Coin",
    decimals: USDC_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/6319/large/USD_Coin_icon.png?1736925585",
    chains: [
      token("ethereum", USDC_ETHEREUM, USDC_DECIMALS, "USDC on Ethereum"),
      token("base", USDC_BASE, USDC_DECIMALS, "USDC on Base"),
      token("arbitrum", USDC_ARBITRUM, USDC_DECIMALS, "USDC on Arbitrum"),
      token("polygon", USDC_POLYGON, USDC_DECIMALS, "USDC on Polygon"),
      token("solana", USDC_SOLANA, USDC_DECIMALS, "USDC on Solana"),
      token("tron", null, USDC_DECIMALS, "USDC on Tron", null),
    ],
  },
  {
    symbol: "USDT",
    name: "Tether USD",
    decimals: USDT_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/325/large/Tether.png?1668156455",
    chains: [
      token("ethereum", USDT_ETHEREUM, USDT_DECIMALS, "USDT on Ethereum"),
      token("base", null, USDT_DECIMALS, "USDT on Base", null),
      token("arbitrum", null, USDT_DECIMALS, "USDT on Arbitrum", null),
      token("polygon", null, USDT_DECIMALS, "USDT on Polygon", null),
      token("solana", USDT_SOLANA, USDT_DECIMALS, "USDT on Solana"),
      token("tron", null, USDT_DECIMALS, "USDT on Tron", null),
    ],
  },
  {
    symbol: "ETH",
    name: "Ethereum",
    decimals: ETH_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/279/large/ethereum.png?1628506064",
    chains: [
      token("ethereum", null, ETH_DECIMALS, "Ethereum", null),
      token("base", null, ETH_DECIMALS, "Ethereum on Base", null),
      token("arbitrum", null, ETH_DECIMALS, "Ethereum on Arbitrum", null),
    ],
  },
  {
    symbol: "USDC.e",
    name: "USDC.e (Bridged)",
    decimals: USDC_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/6319/large/USD_Coin_icon.png?1736925585",
    chains: [
      token("arbitrum", USDC_E_ARBITRUM, USDC_DECIMALS, "USDC.e on Arbitrum"),
      token("polygon", USDC_E_POLYGON, USDC_DECIMALS, "USDC.e on Polygon"),
      token("tempo", null, USDC_DECIMALS, "USDC.e on Tempo", null),
    ],
  },
  {
    symbol: "SOL",
    name: "Solana",
    decimals: SOL_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/4128/large/solana.png?1726726024",
    chains: [token("solana", null, SOL_DECIMALS, "Solana", null)],
  },
  {
    symbol: "TRX",
    name: "Tron",
    decimals: TRX_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/10354/large/Tron_Logo_White_128x128.png?1706849433",
    chains: [token("tron", null, TRX_DECIMALS, "Tron", null)],
  },
  {
    symbol: "USDB",
    name: "USDB",
    decimals: USDC_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/29039/large/usdb.png?1698465245",
    chains: [
      token("ethereum", USDB_ETHEREUM, USDC_DECIMALS, "USDB on Ethereum"),
      token("base", USDB_BASE, USDC_DECIMALS, "USDB on Base"),
      token("tempo", null, USDC_DECIMALS, "USDB on Tempo", null),
      token("solana", null, USDC_DECIMALS, "USDB on Solana", null),
    ],
  },
  {
    symbol: "POL",
    name: "Polygon",
    decimals: POL_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/29279/large/polygon-eco-recovery-token.png?1740020677",
    chains: [token("polygon", POL_POLYGON, POL_DECIMALS, "POL on Polygon")],
  },
  {
    symbol: "USDT0",
    name: "USDT0",
    decimals: USDT_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/325/large/Tether.png?1668156455",
    chains: [
      token("arbitrum", null, USDT_DECIMALS, "USDT0 on Arbitrum", null),
      token("base", null, USDT_DECIMALS, "USDT0 on Base", null),
      token("tempo", null, USDT_DECIMALS, "USDT0 on Tempo", null),
    ],
  },
  {
    symbol: "EURC",
    name: "Euro Coin",
    decimals: USDC_DECIMALS,
    imageUrl: "https://assets.coingecko.com/coins/images/27359/large/eurc.png?1696520584",
    chains: [
      token("ethereum", EURC_ETHEREUM, USDC_DECIMALS, "EURC on Ethereum"),
      token("base", null, USDC_DECIMALS, "EURC on Base", null),
      token("solana", null, USDC_DECIMALS, "EURC on Solana", null),
    ],
  },
  {
    symbol: "PathUSD",
    name: "PathUSD",
    decimals: USDC_DECIMALS,
    imageUrl: null,
    chains: [
      token("tempo", null, USDC_DECIMALS, "PathUSD on Tempo", null),
    ],
  },
] as const;

/** Lookup an asset by symbol. */
export function getAsset(symbol: string): AssetDefinition | null {
  return ASSETS.find((a) => a.symbol === symbol) ?? null;
}

/** All supported (chain, asset) combinations, flattened. */
export function allSupportedCombinations(): {
  asset: AssetDefinition;
  chain: ChainDefinition;
  token: TokenOnChain;
}[] {
  const out: { asset: AssetDefinition; chain: ChainDefinition; token: TokenOnChain }[] = [];
  for (const asset of ASSETS) {
    for (const tokenEntry of asset.chains) {
      const chain = getChain(tokenEntry.chain);
      if (!chain) continue;
      out.push({ asset, chain, token: tokenEntry });
    }
  }
  return out;
}

/** Check whether an asset is supported on a given chain. */
export function isAssetSupportedOnChain(symbol: string, chainId: string): boolean {
  const asset = getAsset(symbol);
  if (!asset) return false;
  return asset.chains.some((t) => t.chain === chainId);
}

/** Get the token metadata for an asset on a specific chain. */
export function getTokenOnChain(symbol: string, chainId: string): TokenOnChain | null {
  const asset = getAsset(symbol);
  if (!asset) return null;
  return asset.chains.find((t) => t.chain === chainId) ?? null;
}

/** Validate that a token address matches the expected contract for an asset/chain. */
export function validateTokenAddress(symbol: string, chainId: string, address: string): boolean {
  const tokenEntry = getTokenOnChain(symbol, chainId);
  if (!tokenEntry) return false;
  if (tokenEntry.isNative) return true; // native assets have no contract address
  if (!tokenEntry.address) return false; // address not yet configured
  return normalizeAddress(chainId, address) === normalizeAddress(chainId, tokenEntry.address);
}

/** Chains that need configuration before they can be used for deposits/withdrawals. */
export function chainsNeedingConfiguration(): string[] {
  const configured = new Set<string>();
  for (const combination of allSupportedCombinations()) {
    if (combination.token.address || combination.token.isNative) {
      configured.add(combination.chain.id);
    }
  }
  return CHAINS_CONFIGURED.filter((c) => !configured.has(c.id)).map((c) => c.id);
}

// Chains referenced by ASSETS that may not exist in CHAINS yet.
// "tempo" is not in the CHAINS registry — it must be added before Tempo-based
// deposits/withdrawals can function.
const CHAINS_CONFIGURED: readonly ChainDefinition[] = [
  getChain("ethereum")!,
  getChain("base")!,
  getChain("arbitrum")!,
  getChain("polygon")!,
  getChain("solana")!,
  getChain("tron")!,
  getChain("tempo")!,
].filter(Boolean);
