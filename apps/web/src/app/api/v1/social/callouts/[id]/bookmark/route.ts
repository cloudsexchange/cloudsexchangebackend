import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const POST = withApiContext<Context>(async (req, context, meta) => {
  await enforceRateLimit(`callout:bookmark:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const { id } = await context.params;
  const store = await getStore();
  const callout = await store.getCallout(id);
  if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
  const bookmarked = await store.toggleBookmark(user.id, id);
  return json({ bookmarked }, meta);
});
