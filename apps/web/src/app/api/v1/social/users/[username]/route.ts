import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { traderStats, viewCallouts } from "@/lib/social-service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ username: string }>;
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  await enforceRateLimit(`social:user:${clientIp(req)}`, 60, 60, meta);
  const { username } = await context.params;
  const viewer = await getSessionUser();
  const store = await getStore();
  const profile = await store.getProfileByUsername(username.toLowerCase());
  if (!profile) throw new ApiError(404, "not_found", "Trader not found.");
  if (!profile.publicProfile && viewer?.id !== profile.id) {
    throw new ApiError(403, "private_profile", "This profile is private.");
  }

  const [callouts, isFollowing] = await Promise.all([
    store.listCallouts({ userId: profile.id, limit: 50 }),
    viewer && viewer.id !== profile.id ? store.isFollowing(viewer.id, profile.id) : Promise.resolve(false),
  ]);
  const views = await viewCallouts(store, callouts, viewer?.id ?? null);
  const stats = await traderStats(store, profile.id, views);

  return json(
    {
      profile: {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        bio: profile.bio,
        role: profile.role,
        createdAt: profile.createdAt,
        publicWallets: profile.publicWallets,
        publicActivity: profile.publicActivity,
      },
      stats,
      callouts: views,
      isFollowing,
      isSelf: viewer?.id === profile.id,
    },
    meta,
  );
});
