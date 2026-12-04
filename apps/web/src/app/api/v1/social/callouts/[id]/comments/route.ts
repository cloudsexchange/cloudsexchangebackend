import { withApiContext, json, readJson, ApiError, enforceRateLimit } from "@/lib/api";
import { getSessionUser, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { commentSchema } from "@clouds/core";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = withApiContext<Context>(async (_req, context, meta) => {
  const { id } = await context.params;
  const store = await getStore();
  const comments = await store.listComments(id, 200);
  const profiles = await Promise.all([...new Set(comments.map((c) => c.userId))].map((uid) => store.getProfileById(uid)));
  const map = new Map(profiles.filter(Boolean).map((p) => [p!.id, p!]));
  return json(
    {
      comments: comments.map((comment) => ({
        ...comment,
        author: map.get(comment.userId)
          ? {
              username: map.get(comment.userId)!.username,
              displayName: map.get(comment.userId)!.displayName,
              avatarUrl: map.get(comment.userId)!.avatarUrl,
            }
          : null,
      })),
    },
    meta,
  );
});

export const POST = withApiContext<Context>(async (req, context, meta) => {
  const user = await requireSessionUser();
  const { id } = await context.params;
  await enforceRateLimit(`comment:${user.id}`, 20, 300, meta);
  const input = await readJson(req, commentSchema);
  const store = await getStore();
  const callout = await store.getCallout(id);
  if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
  const viewer = await getSessionUser();
  if (callout.visibility === "followers" && viewer?.id !== callout.userId) {
    const following = viewer ? await store.isFollowing(viewer.id, callout.userId) : false;
    if (!following) throw new ApiError(403, "followers_only", "Only followers can comment.");
  }

  const comment = await store.addComment({
    calloutId: id,
    userId: user.id,
    parentId: input.parentId ?? null,
    body: input.body,
  });

  if (callout.userId !== user.id) {
    await store.createNotification({
      userId: callout.userId,
      type: "social",
      title: `${user.displayName} commented on your callout`,
      body: input.body.slice(0, 140),
      href: `/social/${id}`,
    });
  }

  return json({ comment }, meta, 201);
});
