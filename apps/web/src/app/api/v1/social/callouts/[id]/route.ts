import { z } from "zod";
import { withApiContext, json, readJson, ApiError, withApi, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { viewCallouts } from "@/lib/social-service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

const patchSchema = z.object({
  thesis: z.string().trim().min(20).max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(6).optional(),
  close: z.boolean().optional(),
});

export const GET = withApiContext<Context>(async (req, context, meta) => {
  await enforceRateLimit(`callout:${clientIp(req)}`, 120, 60, meta);
  const { id } = await context.params;
  const viewer = await getSessionUser();
  const store = await getStore();
  const callout = await store.getCallout(id);
  if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
  if (callout.visibility === "followers" && viewer?.id !== callout.userId) {
    if (!viewer) throw new ApiError(401, "auth_required", "Sign in to view this callout.");
    const following = await store.isFollowing(viewer.id, callout.userId);
    if (!following) throw new ApiError(403, "followers_only", "This callout is visible to followers only.");
  }
  const [view] = await viewCallouts(store, [callout], viewer?.id ?? null);
  return json({ callout: view }, meta);
});

export const PATCH = withApiContext<Context>(async (req, context, meta) => {
  await enforceRateLimit(`callout:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const { id } = await context.params;
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const callout = await store.getCallout(id);
  if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
  if (callout.userId !== user.id) throw new ApiError(403, "forbidden", "You can only edit your own callouts.");

  if (input.close) {
    const detail = await (await import("@/lib/market")).getTokenDetail(callout.chain, callout.tokenAddress);
    const updated = await store.updateCallout(id, {
      closedAt: new Date().toISOString(),
      closedPriceUsd: detail?.token.priceUsd ?? null,
    });
    const [view] = await viewCallouts(store, updated ? [updated] : [], user.id);
    return json({ callout: view }, meta);
  }

  if (Date.now() - new Date(callout.createdAt).getTime() > 30 * 60 * 1000) {
    throw new ApiError(409, "edit_window_closed", "Callouts can only be edited within 30 minutes of publication.");
  }
  const updated = await store.updateCallout(id, {
    thesis: input.thesis ?? callout.thesis,
    tags: input.tags ?? callout.tags,
    edited: true,
  });
  const [view] = await viewCallouts(store, updated ? [updated] : [], user.id);
  return json({ callout: view }, meta);
});
