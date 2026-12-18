import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";
import { LocalStore } from "./local";
import { SupabaseStore } from "./supabase";
import type { CloudStore } from "./types";

let localStore: LocalStore | null = null;

/**
 * The store is chosen once per request. Production uses Supabase: reads run
 * under the caller's session so RLS applies, while writes go through the
 * service-role client so users cannot fabricate records via PostgREST.
 * Local development uses the file store.
 */
export async function getStore(): Promise<CloudStore> {
  if (isSupabaseConfigured()) {
    const client = await createSupabaseServerClient();
    if (!client) throw new Error("Supabase client could not be created.");
    return new SupabaseStore(client, createSupabaseAdminClient());
  }
  if (!localStore) localStore = new LocalStore();
  return localStore;
}

export function storeMode(): "local" | "supabase" {
  return isSupabaseConfigured() ? "supabase" : "local";
}

export type { CloudStore } from "./types";
export * from "./types";
