import { z } from "zod";
import { cookies } from "next/headers";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { verifyPassword } from "@/lib/auth/local-password";
import { issueLocalToken, SESSION_COOKIE, sessionCookieOptions, toSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { isLocalAuthAllowed, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:signin:${clientIp(req)}`, 10, 300, meta);
  const input = await readJson(req, schema);

  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new ApiError(503, "auth_unavailable", "Supabase auth is not available.");
    const { error } = await supabase.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });
    if (error) throw new ApiError(401, "invalid_credentials", "Email or password is incorrect.");
    return json({ ok: true }, meta);
  }

  if (!isLocalAuthAllowed()) {
    throw new ApiError(503, "auth_not_configured", "Authentication is not configured.");
  }

  const store = await getStore();
  const profile = await store.getProfileByEmail(input.email);
  const settings = (profile?.settings ?? {}) as { passwordHash?: string; passwordSalt?: string };
  if (!profile || !settings.passwordHash || !settings.passwordSalt) {
    throw new ApiError(401, "invalid_credentials", "Email or password is incorrect.");
  }
  const valid = await verifyPassword(input.password, settings.passwordHash, settings.passwordSalt);
  if (!valid) throw new ApiError(401, "invalid_credentials", "Email or password is incorrect.");

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, issueLocalToken(profile.id), sessionCookieOptions());
  return json({ user: toSessionUser(profile) }, meta);
});
