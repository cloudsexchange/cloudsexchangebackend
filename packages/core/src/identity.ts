/**
 * Token and wallet identity. Token addresses are only unique inside a chain,
 * so every key carries the chain id.
 */

const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TRON_ADDRESS = /^T[A-Za-z1-9]{33}$/;
const TX_HASH_EVM = /^0x[a-fA-F0-9]{64}$/;
const TX_HASH_SOLANA = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

export function isEvmAddress(value: string): boolean {
  return EVM_ADDRESS.test(value);
}

export function isSolanaAddress(value: string): boolean {
  return SOLANA_ADDRESS.test(value);
}

export function isTronAddress(value: string): boolean {
  return TRON_ADDRESS.test(value);
}

export function isAddressForChain(chain: string, value: string): boolean {
  if (chain === "solana") return isSolanaAddress(value);
  if (chain === "tron") return isTronAddress(value);
  return isEvmAddress(value);
}

export function normalizeAddress(chain: string, value: string): string {
  return chain === "solana" ? value : value.toLowerCase();
}

/** Stable cross-chain identity for a token. */
export function tokenKey(chain: string, address: string): string {
  return `${chain}:${normalizeAddress(chain, address)}`;
}

export function parseTokenKey(key: string): { chain: string; address: string } | null {
  const idx = key.indexOf(":");
  if (idx <= 0) return null;
  return { chain: key.slice(0, idx), address: key.slice(idx + 1) };
}

export function shortAddress(value: string, lead = 4, tail = 4): string {
  if (!value) return "";
  if (value.length <= lead + tail + 1) return value;
  return `${value.slice(0, lead)}…${value.slice(-tail)}`;
}

export function isTransactionHash(chain: string, value: string): boolean {
  return chain === "solana" ? TX_HASH_SOLANA.test(value) : TX_HASH_EVM.test(value);
}

/** Minimal URL-safe handle validation used for public trader profiles. */
export function isValidHandle(value: string): boolean {
  return /^[a-z0-9_]{3,24}$/.test(value);
}
