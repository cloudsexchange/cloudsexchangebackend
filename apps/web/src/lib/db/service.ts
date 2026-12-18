import { createClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "@/lib/env";
import { LocalStore } from "./local";
import { SupabaseStore } from "./supabase";
import type { CloudStore } from "./types";

let workerLocalStore: LocalStore | null = null;

/**
 * Elevated store for the internal worker endpoint only.
 *
 * In production it uses SUPABASE_SERVICE_ROLE_KEY to read across users. That
 * key must never be referenced from a client module or exposed through
 * NEXT_PUBLIC_*; this file is imported only by the internal worker route.
 * Without Supabase, the shared local store is used so development remains
 * functional.
 */
export async function getServiceStore(): Promise<CloudStore> {
  if (isSupabaseConfigured()) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      throw new Error("The worker requires SUPABASE_SERVICE_ROLE_KEY when Supabase is configured.");
    }
    const client = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    return new SupabaseStore(client);
  }
  if (!workerLocalStore) workerLocalStore = new LocalStore();
  return workerLocalStore;
}

/**
 * Elevated store for the internal worker endpoint and server-only public
 * slug lookups (public PNL cards). This key must never be referenced from a
 * client module or exposed through NEXT_PUBLIC_*.
 */
export async function getWorkerStore(): Promise<CloudStore> {
  return getServiceStore();
}

export function workerStoreMode(): "local" | "supabase" {
  return isSupabaseConfigured() ? "supabase" : "local";
}
