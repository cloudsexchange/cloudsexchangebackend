import { withApiContext, json, ApiError, enforceRateLimit } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const POST = withApiContext<Context>(async (_req, context, meta) => {
  const user = await requireSessionUser();
  const { id } = await context.params;
  await enforceRateLimit(`like:${user.id}`, 60, 60, meta);

  const store = await getStore();
  const callout = await store.getCallout(id);
  if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
  const liked = await store.toggleLike(user.id, id);
  const counts = await store.countLikes([id]);
  return json({ liked, likes: counts[id] ?? 0 }, meta);
});
