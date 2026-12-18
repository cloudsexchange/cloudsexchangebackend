import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import type { ProfileRecord } from "@/lib/db/types";
import { isValidHandle } from "@clouds/core";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  username: z.string().trim().toLowerCase().min(3).max(24),
  displayName: z.string().trim().max(50).optional(),
  tosAgreed: z.boolean().refine((v) => v === true, "You must agree to the Terms of Service and Privacy Policy."),
  over18: z.boolean().refine((v) => v === true, "You must be over 18 years old to create an account."),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:profile-setup:${clientIp(req)}`, 10, 300, meta);
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "not_authenticated", "You must be signed in to complete profile setup.");

  const input = await readJson(req, schema);

  const store = await getStore();
  const profile = await store.getProfileById(user.id);
  if (!profile) throw new ApiError(404, "profile_not_found", "Profile not found.");
  if (profile.settings?.privySetupPending !== true) {
    throw new ApiError(409, "profile_already_setup", "Profile setup has already been completed.");
  }

  if (!isValidHandle(input.username)) {
    throw new ApiError(422, "invalid_username", "Use 3–24 lowercase letters, numbers, or underscores.");
  }

  // Username must be unique across all profiles (excluding this one).
  const existing = await store.getProfileByUsername(input.username);
  if (existing && existing.id !== user.id) {
    throw new ApiError(409, "username_taken", "That username is already taken.");
  }

  const updated: ProfileRecord = await store.updateProfile(user.id, {
    username: input.username,
    displayName: input.displayName || input.username,
    settings: {
      ...profile.settings,
      privySetupPending: false,
      tosAgreedAt: new Date().toISOString(),
      tosAgreed: true,
      over18: true,
    },
  });

  return json(
    {
      user: {
        id: updated.id,
        email: updated.email,
        username: updated.username,
        displayName: updated.displayName,
        avatarUrl: updated.avatarUrl,
        bio: updated.bio,
        role: updated.role,
        authMode: updated.authMode,
        createdAt: updated.createdAt,
      },
    },
    meta,
    200,
  );
});
