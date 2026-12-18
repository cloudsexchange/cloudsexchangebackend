import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { isAddressForChain, normalizeAddress } from "@clouds/core";
import { getChain, getTokenOnChain, isAssetSupportedOnChain } from "@clouds/core";

export const dynamic = "force-dynamic";

const schema = z.object({
  chain: z.string().trim().min(1).max(40),
  asset: z.string().trim().min(1).max(20),
});

/** GET /api/v1/deposit — return the deposit address for a chain/asset combo. */
export const GET = withApi(async (req, meta) => {
  await requireSessionUser();
  await enforceRateLimit(`deposit:info:${clientIp(req)}`, 30, 60, meta);

  const { chain, asset } = schema.parse(searchParams(req));

  const definition = getChain(chain);
  if (!definition) throw new ApiError(404, "unknown_chain", "Unknown chain.");
  if (!isAssetSupportedOnChain(asset, chain)) {
    throw new ApiError(422, "unsupported_combination", `${asset} is not supported on ${chain}.`);
  }

  const tokenEntry = getTokenOnChain(asset, chain);
  if (!tokenEntry) throw new ApiError(422, "unsupported_asset", `No token metadata for ${asset} on ${chain}.`);

  // The deposit address is the user's embedded wallet address on this chain.
  // It is resolved client-side from the wallet provider; the API only returns
  // metadata and validates the combination is supported.
  return json({
    chain,
    asset,
    symbol: tokenEntry.isNative ? definition.native.symbol : asset,
    address: null, // resolved from the user's embedded wallet on the client
    contractAddress: tokenEntry.address ?? null,
    decimals: tokenEntry.decimals,
    isNative: tokenEntry.isNative,
    explorer: definition.explorer ? {
      name: definition.explorer.name,
      addressUrl: definition.explorer.address,
    } : null,
  }, meta);
});

function searchParams(req: Request) {
  const url = new URL(req.url);
  const obj: Record<string, string> = {};
  url.searchParams.forEach((v, k) => { obj[k] = v; });
  return obj;
}

const recordSchema = z.object({
  chain: z.string().trim().min(1).max(40),
  asset: z.string().trim().min(1).max(20),
  amount: z.string().trim().min(1).max(64),
  txHash: z.string().trim().min(1).max(120),
  toAddress: z.string().trim().min(20).max(100),
  blockNumber: z.number().int().nonnegative().optional(),
  idempotencyKey: z.string().trim().min(1).max(120),
});

/** POST /api/v1/deposit — record a detected deposit (idempotent). */
export const POST = withApi(async (req, meta) => {
  await requireSessionUser();
  await enforceRateLimit(`deposit:record:${clientIp(req)}`, 10, 60, meta);

  const input = await readJson(req, recordSchema);
  const { chain, asset, amount, txHash, toAddress, blockNumber, idempotencyKey } = input;

  const definition = getChain(chain);
  if (!definition) throw new ApiError(404, "unknown_chain", "Unknown chain.");
  if (!isAssetSupportedOnChain(asset, chain)) {
    throw new ApiError(422, "unsupported_combination", `${asset} is not supported on ${chain}.`);
  }

  const tokenEntry = getTokenOnChain(asset, chain);
  if (!tokenEntry) throw new ApiError(422, "unsupported_asset", `No token metadata for ${asset} on ${chain}.`);

  const admin = createSupabaseAdminClient();
  if (!admin) throw new ApiError(503, "database_unavailable", "The database is not configured.");

  const user = await requireSessionUser();

  // Idempotent insert: if a record with this idempotency key already exists,
  // return it without crediting again.
  const existing = await admin
    .from("deposits")
    .select("id, status, credited")
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existing.data && existing.data.status === "confirmed" && existing.data.credited) {
    return json({
      id: existing.data.id,
      status: existing.data.status,
      credited: true,
      duplicate: true,
    }, meta);
  }

  const now = new Date().toISOString();
  const insert: Record<string, unknown> = {
    id: crypto.randomUUID(),
    user_id: user.id,
    chain,
    token_address: tokenEntry.isNative ? null : normalizeAddress(chain, tokenEntry.address ?? ""),
    token_symbol: asset,
    token_name: tokenEntry.name,
    token_decimals: tokenEntry.decimals,
    amount,
    to_address: toAddress,
    tx_hash: txHash,
    block_number: blockNumber ?? null,
    confirmations: 0,
    required_confirmations: definition.family === "solana" ? 1 : 2,
    status: "detected",
    idempotency_key: idempotencyKey,
    credited: false,
    created_at: now,
    updated_at: now,
  };

  const { data, error } = await admin.from("deposits").insert(insert).select().single();
  if (error) throw new ApiError(500, "deposit_record_failed", error.message);

  return json({
    id: data.id,
    status: data.status,
    credited: false,
    duplicate: false,
  }, meta, 201);
});
