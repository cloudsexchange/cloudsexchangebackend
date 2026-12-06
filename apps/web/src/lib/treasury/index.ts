import { PublicKey } from "@solana/web3.js";
import { CLOUDS_FEE_BPS, getChain } from "@clouds/core";
import { getStore } from "@/lib/db";

export const SOLANA_TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const SOLANA_ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/** Associated token address for an owner + mint (SPL Token program). */
export async function associatedTokenAddress(owner: string, mint: string): Promise<string> {
  const [ata] = await PublicKey.findProgramAddress(
    [new PublicKey(owner).toBytes(), SOLANA_TOKEN_PROGRAM.toBytes(), new PublicKey(mint).toBytes()],
    SOLANA_ATA_PROGRAM,
  );
  return ata.toBase58();
}

function envTreasuryAddress(chainId: string): string | null {
  const chain = getChain(chainId);
  const upper = chainId.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const candidates = [
    `TREASURY_ADDRESS_${upper}`,
    chain?.family === "evm" ? "EVM_TREASURY_ADDRESS" : null,
    chainId === "solana" ? "SOLANA_TREASURY_ADDRESS" : null,
    // Legacy single-recipient config kept as a fallback.
    chain?.family === "evm" ? "EVM_FEE_RECIPIENT" : null,
  ];
  for (const key of candidates) {
    if (!key) continue;
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return null;
}

export interface TreasuryResolution {
  address: string;
  chainId: string;
  source: "database" | "env";
}

/**
 * Resolve the treasury owner address for a chain. The database
 * `treasury_wallets` table (admin-managed) wins over environment config.
 */
export async function treasuryAddress(chainId: string): Promise<TreasuryResolution | null> {
  try {
    const store = await getStore();
    const wallets = await store.listTreasuryWallets();
    const match = wallets.find((w) => w.chainId === chainId && w.status === "active");
    if (match) return { address: match.address, chainId, source: "database" };
  } catch {
    // store unavailable — fall through to env config
  }
  const env = envTreasuryAddress(chainId);
  if (env) return { address: env, chainId, source: "env" };
  return null;
}

export interface SolanaFeeAccount {
  /** Token account that receives the platform fee (ATA of treasury + output mint). */
  feeAccount: string;
  /** Treasury owner address the fee account belongs to (empty for legacy config). */
  treasuryOwner: string;
  source: "treasury" | "legacy";
}

/**
 * Resolve the Solana fee token account for a given output mint.
 * Jupiter's platformFeeBps requires an existing token account for the
 * output mint; we derive the treasury's ATA deterministically.
 */
export async function solanaFeeAccount(outputMint: string): Promise<SolanaFeeAccount | null> {
  const treasury = await treasuryAddress("solana");
  if (treasury) {
    const ata = await associatedTokenAddress(treasury.address, outputMint);
    return { feeAccount: ata, treasuryOwner: treasury.address, source: "treasury" };
  }
  const legacy = process.env.SOLANA_FEE_ACCOUNT?.trim();
  if (legacy) return { feeAccount: legacy, treasuryOwner: "", source: "legacy" };
  return null;
}

export interface EvmFeeRecipient {
  address: string;
  source: string;
}

/** Resolve the EVM fee recipient (0x swapFeeRecipient) for a chain. */
export async function evmFeeRecipient(chainId: string): Promise<EvmFeeRecipient | null> {
  const treasury = await treasuryAddress(chainId);
  if (!treasury) return null;
  return { address: treasury.address, source: treasury.source };
}

/** Configured trade fee rate in basis points (fee_rates table, default 75). */
export async function tradingFeeBps(): Promise<bigint> {
  try {
    const store = await getStore();
    const rate = await store.getFeeRate("trade");
    if (rate && rate.enabled) return BigInt(rate.feeRateBps);
  } catch {
    // fall through to the protocol default
  }
  return CLOUDS_FEE_BPS;
}
