/**
 * Chain registry. Every chain capability is declared explicitly: a chain is
 * never advertised as tradable merely because a market-data provider knows it.
 */

export type ChainFamily = "solana" | "evm" | "tron";
export type ChainStatus = "live" | "limited" | "coming_soon" | "maintenance";

export type ChainCapability =
  | "wallet_connect"
  | "native_balance"
  | "token_balances"
  | "market_data"
  | "token_security"
  | "swap_quote"
  | "swap_execution"
  | "transaction_history";

export interface ChainDefinition {
  id: string;
  name: string;
  shortName: string;
  family: ChainFamily;
  status: ChainStatus;
  capabilities: readonly ChainCapability[];
  /** GeckoTerminal network id used by the market-data adapter. */
  marketNetwork: string | null;
  evmChainId: number | null;
  native: {
    symbol: string;
    name: string;
    decimals: number;
    /** Native placeholder address used by swap aggregators. */
    address: string;
  };
  wrappedNative: string | null;
  explorer: { name: string; tx: string; address: string } | null;
  /** Server-side environment variable holding a dedicated RPC URL. */
  rpcEnv: string;
  swapProvider: "jupiter" | "0x" | null;
  accent: string;
}

const evm = (
  id: string,
  name: string,
  shortName: string,
  evmChainId: number | null,
  marketNetwork: string | null,
  native: ChainDefinition["native"],
  rpcEnv: string,
  status: ChainStatus,
  accent: string,
  explorerDomain: string | null,
  capabilities: ChainCapability[],
): ChainDefinition => ({
  id,
  name,
  shortName,
  family: "evm",
  status,
  capabilities,
  marketNetwork,
  evmChainId,
  native,
  wrappedNative: null,
  explorer: explorerDomain ? {
    name: explorerDomain.split(".")[0],
    tx: `https://${explorerDomain}/tx/`,
    address: `https://${explorerDomain}/address/`,
  } : null,
  rpcEnv,
  swapProvider: status === "coming_soon" ? null : "0x",
  accent,
});

const ETH: ChainDefinition["native"] = {
  symbol: "ETH",
  name: "Ether",
  decimals: 18,
  address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
};

const LIVE_EVM_CAPS: ChainCapability[] = [
  "wallet_connect",
  "native_balance",
  "token_balances",
  "market_data",
  "token_security",
  "swap_quote",
  "swap_execution",
  "transaction_history",
];

const LIMITED_EVM_CAPS: ChainCapability[] = [
  "wallet_connect",
  "native_balance",
  "token_balances",
  "market_data",
  "swap_quote",
  "swap_execution",
];

export const CHAINS: readonly ChainDefinition[] = [
  {
    id: "solana",
    name: "Solana",
    shortName: "SOL",
    family: "solana",
    status: "live",
    capabilities: [
      "wallet_connect",
      "native_balance",
      "token_balances",
      "market_data",
      "token_security",
      "swap_quote",
      "swap_execution",
      "transaction_history",
    ],
    marketNetwork: "solana",
    evmChainId: null,
    native: {
      symbol: "SOL",
      name: "Solana",
      decimals: 9,
      address: "So11111111111111111111111111111111111111112",
    },
    wrappedNative: "So11111111111111111111111111111111111111112",
    explorer: {
      name: "Solscan",
      tx: "https://solscan.io/tx/",
      address: "https://solscan.io/account/",
    },
    rpcEnv: "SOLANA_RPC_URL",
    swapProvider: "jupiter",
    accent: "#9b8cff",
  },
  evm("ethereum", "Ethereum", "ETH", 1, "eth", ETH, "ETHEREUM_RPC_URL", "live", "#8b9dff", "etherscan.io", LIVE_EVM_CAPS),
  evm("base", "Base", "BASE", 8453, "base", ETH, "BASE_RPC_URL", "live", "#6f8cff", "basescan.org", LIVE_EVM_CAPS),
  evm("bsc", "BNB Smart Chain", "BNB", 56, "bsc", { symbol: "BNB", name: "BNB", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "BSC_RPC_URL", "coming_soon", "#f3ba2f", "bscscan.com", []),
  evm("arbitrum", "Arbitrum One", "ARB", 42161, "arbitrum", ETH, "ARBITRUM_RPC_URL", "live", "#4f8fdd", "arbiscan.io", LIVE_EVM_CAPS),
  evm("polygon", "Polygon PoS", "POL", 137, "polygon_pos", { symbol: "POL", name: "Polygon", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "POLYGON_RPC_URL", "live", "#a07cf5", "polygonscan.com", LIVE_EVM_CAPS),
  evm("optimism", "Optimism", "OP", 10, "optimism", ETH, "OPTIMISM_RPC_URL", "live", "#ff5c6c", "optimistic.etherscan.io", LIVE_EVM_CAPS),
  evm("avalanche", "Avalanche C-Chain", "AVAX", 43114, "avax", { symbol: "AVAX", name: "Avalanche", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "AVALANCHE_RPC_URL", "live", "#e84545", "snowtrace.io", LIVE_EVM_CAPS),
  evm("linea", "Linea", "LINEA", 59144, "linea", ETH, "LINEA_RPC_URL", "limited", "#61a5f5", "lineascan.build", LIMITED_EVM_CAPS),
  evm("mantle", "Mantle", "MNT", 5000, "mantle", { symbol: "MNT", name: "Mantle", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "MANTLE_RPC_URL", "limited", "#9fa8b8", "mantlescan.xyz", LIMITED_EVM_CAPS),
  evm("scroll", "Scroll", "SCR", 534352, "scroll", ETH, "SCROLL_RPC_URL", "limited", "#c8a77a", "scrollscan.com", LIMITED_EVM_CAPS),
  evm("tempo", "Tempo", "TEMPO", null, null, ETH, "TEMPO_RPC_URL", "limited", "#7c3aed", null, LIMITED_EVM_CAPS),
  evm("unichain", "Unichain", "UNI", 130, null, ETH, "UNICHAIN_RPC_URL", "coming_soon", "#ff7bb0", "uniscan.xyz", ["wallet_connect"]),
  evm("sonic", "Sonic", "S", 146, null, { symbol: "S", name: "Sonic", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "SONIC_RPC_URL", "coming_soon", "#7d8fa9", "sonicscan.org", ["wallet_connect"]),
  evm("berachain", "Berachain", "BERA", 80094, null, { symbol: "BERA", name: "Bera", decimals: 18, address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }, "BERACHAIN_RPC_URL", "coming_soon", "#c08a55", "berascan.com", ["wallet_connect"]),
  {
    id: "tron",
    name: "Tron",
    shortName: "TRX",
    family: "tron",
    status: "live",
    capabilities: ["wallet_connect", "native_balance", "token_balances", "market_data", "transaction_history"],
    marketNetwork: null,
    evmChainId: null,
    native: { symbol: "TRX", name: "Tron", decimals: 6, address: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb" },
    wrappedNative: null,
    explorer: { name: "TronScan", tx: "https://tronscan.org/#/transaction/", address: "https://tronscan.org/#/address/" },
    rpcEnv: "TRON_RPC_URL",
    swapProvider: null,
    accent: "#ff3b3b",
  },
];

export const CHAIN_IDS = CHAINS.map((c) => c.id);

const chainMap = new Map(CHAINS.map((c) => [c.id, c]));

export function getChain(id: string | null | undefined): ChainDefinition | null {
  if (!id) return null;
  return chainMap.get(id) ?? null;
}

export function requireChain(id: string): ChainDefinition {
  const chain = getChain(id);
  if (!chain) throw new Error(`Unsupported chain: ${id}`);
  return chain;
}

export function chainByEvmId(evmChainId: number): ChainDefinition | null {
  return CHAINS.find((c) => c.evmChainId === evmChainId) ?? null;
}

export function chainStatusLabel(status: ChainStatus): string {
  switch (status) {
    case "live":
      return "Live";
    case "limited":
      return "Limited";
    case "coming_soon":
      return "Coming soon";
    case "maintenance":
      return "Maintenance";
  }
}

export function supports(chain: ChainDefinition, capability: ChainCapability): boolean {
  return chain.capabilities.includes(capability);
}

/** Chains with a working market-data feed, in display order. */
export const MARKET_CHAINS = CHAINS.filter((c) => c.marketNetwork !== null);
