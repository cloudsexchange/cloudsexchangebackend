import { z } from "zod";
import { cookies } from "next/headers";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import {
  fetchPrivyProfileHints,
  privyProfileId,
  verifyPrivyAccessToken,
} from "@/lib/auth/privy-verify";
import { issueLocalToken, SESSION_COOKIE, sessionCookieOptions, toSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import type { ProfileRecord } from "@/lib/db/types";
import { adminEmails, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  accessToken: z.string().min(20).max(8000),
});

function sanitizeHandle(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 18);
}

async function ensurePrivyProfile(sub: string) {
  const store = await getStore();
  const id = privyProfileId(sub);
  const existing = await store.getProfileById(id);
  if (existing) return { profile: existing, needsProfileSetup: false };

  const hints = await fetchPrivyProfileHints(sub);
  const displayName = hints.displayName ?? hints.username ?? hints.email?.split("@")[0] ?? "Trader";

  // Create a minimal pending profile. The real username is chosen by the user
  // in the profile-setup flow; this placeholder is never shown publicly.
  const placeholderUsername = `privy_${id.slice(0, 8)}`;
  const settings = { privyDid: sub, privySetupPending: true };

  if (store.mode === "local") {
    const profile = await store.createProfile({
      id,
      username: placeholderUsername,
      displayName,
      email: hints.email,
      avatarUrl: hints.avatarUrl,
      authMode: "local",
      role: hints.email && adminEmails().includes(hints.email.toLowerCase()) ? "admin" : "user",
      settings,
    });
    return { profile, needsProfileSetup: true };
  }

  // Supabase-backed store: profiles.id is a uuid and createProfile() is bound
  // to a Supabase auth session, so insert through the service-role client.
  const admin = createSupabaseAdminClient();
  if (!admin || !isSupabaseConfigured()) {
    throw new ApiError(503, "profile_store_unavailable", "Profile storage is not configured.");
  }
  const { error } = await admin.from("profiles").upsert(
    {
      id,
      username: placeholderUsername,
      display_name: displayName,
      avatar_url: hints.avatarUrl,
      auth_mode: "local",
      role: hints.email && adminEmails().includes(hints.email.toLowerCase()) ? "admin" : "user",
      settings,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (error) throw new ApiError(500, "profile_create_failed", error.message);
  const profile = await store.getProfileById(id);
  if (!profile) throw new ApiError(500, "profile_create_failed", "Profile could not be loaded after creation.");
  return { profile, needsProfileSetup: true };
}

/**
 * Exchange a Privy access token (Google / X / wallet login) for a Clouds
 * session. The verified Privy DID maps to a deterministic profile id, so the
 * same Privy account always resolves the same Clouds profile.
 *
 * New Privy accounts get `needsProfileSetup: true` — the frontend redirects
 * them to /setup-profile to choose a mandatory username before trading.
 */
export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:privy:${clientIp(req)}`, 30, 60, meta);
  const input = await readJson(req, schema);
  const identity = await verifyPrivyAccessToken(input.accessToken);
  if (!identity) {
    const appId = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    if (!appId) {
      throw new ApiError(
        503,
        "privy_not_configured",
        "Authentication is not configured on the server. Please contact support.",
      );
    }
    throw new ApiError(401, "invalid_privy_token", "The Privy session could not be verified. Sign in again.");
  }

  const { profile, needsProfileSetup } = await ensurePrivyProfile(identity.sub);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, issueLocalToken(profile.id), sessionCookieOptions());
  return json(
    { user: toSessionUser(profile), needsProfileSetup },
    meta,
    needsProfileSetup ? 202 : 200,
  );
});
