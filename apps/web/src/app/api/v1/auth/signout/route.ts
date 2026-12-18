import { cookies } from "next/headers";
import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:signout:${clientIp(req)}`, 30, 60, meta);
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    await supabase?.auth.signOut();
  }
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return json({ ok: true }, meta);
});
