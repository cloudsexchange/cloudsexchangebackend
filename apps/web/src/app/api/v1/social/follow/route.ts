import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

const schema = z.object({ userId: z.string().min(1).max(100) });

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`social:follow:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const { userId } = await readJson(req, schema);
  if (userId === user.id) throw new ApiError(422, "self_follow", "You cannot follow yourself.");
  const store = await getStore();
  const target = await store.getProfileById(userId);
  if (!target) throw new ApiError(404, "not_found", "Trader not found.");

  const following = await store.toggleFollow(user.id, userId);
  if (following) {
    await store.createNotification({
      userId,
      type: "social",
      title: `${user.displayName} followed you`,
      body: "Their feed will now include your public callouts.",
      href: `/u/${user.username}`,
    });
  }
  const counts = await store.followCounts(userId);
  return json({ following, followers: counts.followers }, meta);
});
