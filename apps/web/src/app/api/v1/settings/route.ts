import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import {
  isValidHandle,
  notificationPreferencesSchema,
  profileUpdateSchema,
  settingsSchema,
} from "@clouds/core";
import { getPublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  profile: profileUpdateSchema.partial().omit({ username: true }).optional(),
  username: z.string().trim().toLowerCase().optional(),
  privacy: z
    .object({
      publicProfile: z.boolean().optional(),
      publicWallets: z.boolean().optional(),
      publicActivity: z.boolean().optional(),
    })
    .optional(),
  settings: settingsSchema.partial().optional(),
  notifications: notificationPreferencesSchema.partial().optional(),
});

function safeProfile(profile: Awaited<ReturnType<Awaited<ReturnType<typeof getStore>>["getProfileById"]>>) {
  if (!profile) return null;
  const { settings, ...rest } = profile;
  const publicSettings: Record<string, unknown> = { ...settings };
  delete publicSettings.passwordHash;
  delete publicSettings.passwordSalt;
  return { ...rest, settings: publicSettings };
}

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`settings:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const profile = await store.getProfileById(user.id);
  if (!profile) throw new ApiError(404, "not_found", "Profile not found.");
  return json(
    {
      profile: safeProfile(profile),
      config: {
        auth: getPublicConfig().auth,
        trading: getPublicConfig().trading,
        providers: getPublicConfig().providers,
      },
    },
    meta,
  );
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`settings:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const current = await store.getProfileById(user.id);
  if (!current) throw new ApiError(404, "not_found", "Profile not found.");

  let patch: Parameters<typeof store.updateProfile>[1] = {};

  if (input.username && input.username !== current.username) {
    if (!isValidHandle(input.username)) {
      throw new ApiError(422, "invalid_username", "Use 3–24 lowercase letters, numbers, or underscores.");
    }
    if (await store.getProfileByUsername(input.username)) {
      throw new ApiError(409, "username_taken", "That username is already taken.");
    }
    patch.username = input.username;
  }

  if (input.profile) {
    patch = {
      ...patch,
      ...(input.profile.displayName != null ? { displayName: input.profile.displayName } : {}),
      ...(input.profile.bio !== undefined ? { bio: input.profile.bio || null } : {}),
      ...(input.profile.avatarUrl !== undefined ? { avatarUrl: input.profile.avatarUrl || null } : {}),
    };
  }

  if (input.privacy) {
    patch = {
      ...patch,
      ...(input.privacy.publicProfile != null ? { publicProfile: input.privacy.publicProfile } : {}),
      ...(input.privacy.publicWallets != null ? { publicWallets: input.privacy.publicWallets } : {}),
      ...(input.privacy.publicActivity != null ? { publicActivity: input.privacy.publicActivity } : {}),
    };
  }

  if (input.settings) {
    patch.settings = { ...current.settings, ...input.settings };
  }
  if (input.notifications) {
    patch.notificationPreferences = { ...current.notificationPreferences, ...input.notifications };
  }

  const updated = await store.updateProfile(user.id, patch);
  await store.appendAudit({
    actorId: user.id,
    action: "settings.updated",
    targetType: "profile",
    targetId: user.id,
    metadata: { fields: Object.keys(input) },
  });

  return json({ profile: safeProfile(updated) }, meta);
});
