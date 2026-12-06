import { z } from "zod";
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { CHAINS, getChain, isAddressForChain, isSolanaAddress, isEvmAddress } from "@clouds/core";
import { solanaRpcUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

const WITHDRAW_CHAINS = new Set(
  CHAINS.filter((c) => c.status !== "coming_soon" && c.capabilities.includes("native_balance")).map((c) => c.id),
);

const schema = z.object({
  chain: z.string().trim().min(1).max(40),
  from: z.string().trim().min(20).max(100),
  to: z.string().trim().min(20).max(100),
  mint: z.string().trim().max(100).nullable().optional(),
  symbol: z.string().trim().max(20).nullable().optional(),
  amount: z.string().trim().min(1).max(40),
  decimals: z.number().int().min(0).max(24),
});

/** Convert a decimal string amount to base units without float drift. */
function toSmallestUnit(amount: string, decimals: number): bigint {
  const cleaned = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) throw new ApiError(422, "invalid_amount", "Enter a valid positive amount.");
  const [whole, frac = ""] = cleaned.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const value = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
  if (value <= 0n) throw new ApiError(422, "invalid_amount", "Amount must be greater than zero.");
  return value;
}

const SOLANA_TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SOLANA_ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SOLANA_SYSTEM_PROGRAM = SystemProgram.programId;

async function associatedTokenAddress(owner: PublicKey, mint: PublicKey): Promise<PublicKey> {
  const [ata] = await PublicKey.findProgramAddress(
    [owner.toBytes(), SOLANA_TOKEN_PROGRAM.toBytes(), mint.toBytes()],
    SOLANA_ATA_PROGRAM,
  );
  return ata;
}

/** Build an unsigned Solana VersionedTransaction for a native or SPL withdrawal. */
async function buildSolanaWithdrawal(input: {
  from: string;
  to: string;
  mint: string | null;
  amount: string;
  decimals: number;
}): Promise<{ transaction: string; kind: "native" | "spl" }> {
  const from = new PublicKey(input.from);
  const to = new PublicKey(input.to);
  const raw = toSmallestUnit(input.amount, input.decimals);
  const instructions: TransactionInstruction[] = [];

  if (!input.mint) {
    instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: raw }));
  } else {
    const mint = new PublicKey(input.mint);
    const sourceAta = await associatedTokenAddress(from, mint);
    const destAta = await associatedTokenAddress(to, mint);
    // Create the destination ATA idempotently so withdrawals to fresh
    // addresses still land in a token account.
    instructions.push(
      new TransactionInstruction({
        programId: SOLANA_ATA_PROGRAM,
        keys: [
          { pubkey: from, isSigner: true, isWritable: true },
          { pubkey: destAta, isSigner: false, isWritable: true },
          { pubkey: to, isSigner: false, isWritable: false },
          { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: SOLANA_SYSTEM_PROGRAM, isSigner: false, isWritable: false },
          { pubkey: SOLANA_TOKEN_PROGRAM, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([1]),
      }),
    );
    // spl-token transferChecked (instruction 12): u64 amount + u8 decimals.
    const data = Buffer.alloc(10);
    data[0] = 12;
    data.writeBigUInt64LE(raw, 1);
    data[9] = input.decimals;
    instructions.push(
      new TransactionInstruction({
        programId: SOLANA_TOKEN_PROGRAM,
        keys: [
          { pubkey: sourceAta, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: destAta, isSigner: false, isWritable: true },
          { pubkey: from, isSigner: true, isWritable: false },
        ],
        data,
      }),
    );
  }

  const connection = new Connection(solanaRpcUrl(), "confirmed");
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const transaction = new VersionedTransaction(
    new TransactionMessage({
      payerKey: from,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message(),
  );
  return { transaction: Buffer.from(transaction.serialize()).toString("base64"), kind: input.mint ? "spl" : "native" };
}

const pad32 = (hex: string) => hex.replace(/^0x/, "").padStart(64, "0");

function evmCalldata(to: string, amount: bigint): string {
  // ERC-20 transfer(address,uint256)
  return `0xa9059cbb${pad32(to)}${pad32(amount.toString(16))}`;
}

export const POST = withApi(async (req, meta) => {
  await requireSessionUser();
  await enforceRateLimit(`withdraw:prepare:${clientIp(req)}`, 20, 60, meta);

  const input = await readJson(req, schema);
  if (!WITHDRAW_CHAINS.has(input.chain)) {
    throw new ApiError(422, "unsupported_chain", "Withdrawals are not available on this chain yet.");
  }
  const definition = getChain(input.chain);
  if (!definition) throw new ApiError(404, "unknown_chain", "Unknown chain.");

  const chain = input.chain;
  const from = input.from;
  if (chain === "solana") {
    if (!isSolanaAddress(from) || !isSolanaAddress(input.to)) {
      throw new ApiError(422, "invalid_address", "Enter valid Solana addresses.");
    }
    if (input.mint && !isSolanaAddress(input.mint)) {
      throw new ApiError(422, "invalid_mint", "Invalid token mint.");
    }
    try {
      const prepared = await buildSolanaWithdrawal({
        from,
        to: input.to,
        mint: input.mint ?? null,
        amount: input.amount,
        decimals: input.decimals,
      });
      return json(prepared, meta);
    } catch (error) {
      throw new ApiError(502, "build_failed", error instanceof Error ? error.message : "Could not build the withdrawal transaction.");
    }
  }

  // EVM chains: return unsigned calldata; the wallet provider fills nonce, gas
  // and signs. Native sends use value; token sends use ERC-20 transfer().
  if (!isEvmAddress(from) || !isEvmAddress(input.to)) {
    throw new ApiError(422, "invalid_address", "Enter valid EVM addresses.");
  }
  if (input.mint && !isEvmAddress(input.mint)) {
    throw new ApiError(422, "invalid_mint", "Invalid token contract.");
  }
  const raw = toSmallestUnit(input.amount, input.decimals);
  const native = !input.mint;
  const prepared = native
    ? { to: input.to, data: "0x", value: raw.toString() }
    : { to: input.mint!, data: evmCalldata(input.to, raw), value: "0" };
  return json({ kind: "evm", chain, ...prepared }, meta);
});
