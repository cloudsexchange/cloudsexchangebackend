import { cookies } from "next/headers";
import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Permanently deletes the signed-in account. Requires an explicit
 * `confirm: "DELETE"` in the body so a stray request can never destroy an
 * account. Supabase mode removes the auth user (cascading all data);
 * local mode removes the profile and everything it owns.
 */
export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`account:delete:${clientIp(req)}`, 5, 3600, meta);
  const user = await requireSessionUser();

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON.");
  }
  if ((body as { confirm?: string })?.confirm !== "DELETE") {
    throw new ApiError(422, "confirmation_required", 'Send { "confirm": "DELETE" } to permanently delete the account.');
  }

  const store = await getStore();
  await store.deleteAccount(user.id);

  // Supabase sessions live in their own cookie; sign out so no stale token
  // lingers after the auth user is gone.
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    await supabase?.auth.signOut();
  }
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, "", sessionCookieOptions(0));

  return json({ ok: true }, meta);
});
