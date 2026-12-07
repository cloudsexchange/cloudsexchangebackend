import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "@/lib/env";

/**
 * Service-role Supabase client for server-side enrichment persistence.
 *
 * Same trust boundary as `lib/db/service.ts`: the key must never be referenced
 * from a client module or NEXT_PUBLIC_* env. Memoized per server instance.
 * Returns null when Supabase (or the service key) is not configured — callers
 * must treat persistence as best-effort.
 */
let client: SupabaseClient | null | undefined;

function serviceClient(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  client =
    isSupabaseConfigured() && url && key
      ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
      : null;
  return client;
}

export interface TokenEnrichmentRow {
  chain: string;
  address: string;
  provider: string;
  payload: Record<string, unknown>;
  fetched_at: string | null;
}

/** Upsert one provider's enrichment payload. Never throws. */
export async function upsertTokenEnrichment(
  chain: string,
  address: string,
  provider: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const db = serviceClient();
  if (!db) return;
  try {
    await db.from("token_enrichment").upsert(
      {
        chain,
        address,
        provider,
        payload,
        fetched_at: typeof payload.fetchedAt === "string" ? payload.fetchedAt : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "chain,address,provider" },
    );
  } catch {
    // Persistence is best-effort; Redis remains the fast path.
  }
}

/** Read the latest persisted payload for a token/provider. Never throws. */
export async function readTokenEnrichment(
  chain: string,
  address: string,
  provider: string,
): Promise<Record<string, unknown> | null> {
  const db = serviceClient();
  if (!db) return null;
  try {
    const { data } = await db
      .from("token_enrichment")
      .select("payload")
      .eq("chain", chain)
      .eq("address", address)
      .eq("provider", provider)
      .maybeSingle();
    return (data?.payload as Record<string, unknown> | undefined) ?? null;
  } catch {
    return null;
  }
}
