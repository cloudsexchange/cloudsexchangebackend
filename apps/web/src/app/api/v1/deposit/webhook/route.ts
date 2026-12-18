import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const schema = z.object({
  idempotencyKey: z.string().trim().min(1).max(120).optional(),
  txHash: z.string().trim().min(1).max(120).optional(),
  chain: z.string().trim().min(1).max(40).optional(),
  status: z.enum(["detected", "confirmed", "failed", "reversed"]),
  confirmations: z.number().int().nonnegative().optional(),
  blockNumber: z.number().int().nonnegative().optional(),
});

import { z } from "zod";

/** POST /api/v1/deposit/webhook — external deposit confirmation webhook.
 *
 * Verified via a shared secret (DEPOSIT_WEBHOOK_SECRET). Updates deposit
 * status and marks credited when a deposit reaches sufficient confirmations.
 * Idempotent: repeated webhooks for the same deposit are safe.
 */
export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`deposit:webhook:${clientIp(req)}`, 30, 60, meta);

  const secret = process.env.DEPOSIT_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, "webhook_not_configured", "Deposit webhook secret is not configured.");

  const signature = req.headers.get("x-deposit-signature");
  if (!signature) throw new ApiError(401, "missing_signature", "Deposit webhook signature is required.");

  const body = await req.text();
  const expected = await crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(`${body}.${secret}`))
    .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""));

  if (!timingSafeEqual(signature, expected)) {
    throw new ApiError(401, "invalid_signature", "Invalid deposit webhook signature.");
  }

  const input = await readJson(req, schema);
  const { idempotencyKey, txHash, chain, status, confirmations, blockNumber } = input;

  if (!idempotencyKey && !txHash) {
    throw new ApiError(422, "missing_identifier", "Provide idempotencyKey or txHash to identify the deposit.");
  }

  const admin = createSupabaseAdminClient();
  if (!admin) throw new ApiError(503, "database_unavailable", "The database is not configured.");

  const db: any = admin;
  let query: any = db.from("deposits");
  if (idempotencyKey) {
    query = query.eq("idempotency_key", idempotencyKey);
  } else if (txHash && chain) {
    query = query.eq("tx_hash", txHash).eq("chain", chain);
  } else {
    throw new ApiError(422, "missing_identifier", "Provide idempotencyKey or txHash with chain to identify the deposit.");
  }

  const { data: existing, error: fetchError } = await query.maybeSingle();
  if (fetchError) throw new ApiError(500, "deposit_lookup_failed", fetchError.message);
  if (!existing) throw new ApiError(404, "deposit_not_found", "Deposit record not found.");

  // Idempotent: if already confirmed and credited, no-op.
  if (existing.status === "confirmed" && existing.credited && status === "confirmed") {
    return json({ id: existing.id, status: existing.status, credited: true, noop: true }, meta);
  }

  const updates: any = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (confirmations !== undefined) updates.confirmations = confirmations;
  if (blockNumber !== undefined) updates.block_number = blockNumber;
  if (status === "confirmed") {
    updates.confirmed_at = new Date().toISOString();
    updates.credited = true;
  }

  const { data, error } = await db
    .from("deposits")
    .update(updates)
    .eq("id", existing.id)
    .select()
    .single();
  if (error) throw new ApiError(500, "deposit_update_failed", error.message);

  return json({
    id: data.id,
    status: data.status,
    credited: data.credited,
    updated: true,
  }, meta);
});

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
