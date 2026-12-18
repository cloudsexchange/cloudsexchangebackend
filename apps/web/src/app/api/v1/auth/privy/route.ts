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
  if (existing) return existing;

  const hints = await fetchPrivyProfileHints(sub);
  const base = sanitizeHandle(hints.username ?? "") || sanitizeHandle(hints.email?.split("@")[0] ?? "") || "trader";
  const displayName = hints.displayName ?? hints.username ?? hints.email?.split("@")[0] ?? "Trader";

  let username = "";
  for (let attempt = 0; attempt < 6 && !username; attempt += 1) {
    const candidate = `${base}${attempt === 0 ? "" : Math.floor(Math.random() * 9000 + 1000)}`.slice(0, 24);
    const safe = candidate.length >= 3 ? candidate : `trader${candidate}`;
    if (await store.getProfileByUsername(safe)) continue;
    username = safe;
  }
  if (!username) throw new ApiError(500, "username_unavailable", "Could not allocate a username. Try again.");

  const settings = { privyDid: sub };

  if (store.mode === "local") {
    return store.createProfile({
      id,
      username,
      displayName,
      email: hints.email,
      avatarUrl: hints.avatarUrl,
      authMode: "local",
      role: hints.email && adminEmails().includes(hints.email.toLowerCase()) ? "admin" : "user",
      settings,
    });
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
      username,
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
  return profile;
}

/**
 * Exchange a Privy access token (Google / X / wallet login) for a Clouds
 * session. The verified Privy DID maps to a deterministic profile id, so the
 * same Privy account always resolves the same Clouds profile.
 */
export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:privy:${clientIp(req)}`, 30, 60, meta);
  const input = await readJson(req, schema);
  const identity = await verifyPrivyAccessToken(input.accessToken);
  if (!identity) {
    throw new ApiError(401, "invalid_privy_token", "The Privy session could not be verified. Sign in again.");
  }

  const profile: ProfileRecord = await ensurePrivyProfile(identity.sub);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, issueLocalToken(profile.id), sessionCookieOptions());
  return json({ user: toSessionUser(profile) }, meta);
});
