import { withApi, json, readJson, ApiError, enforceRateLimit } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { reportSchema } from "@clouds/core";

export const dynamic = "force-dynamic";

export const POST = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`report:${user.id}`, 5, 600, meta);
  const input = await readJson(req, reportSchema);

  const store = await getStore();
  if (input.targetType === "callout") {
    const callout = await store.getCallout(input.targetId);
    if (!callout) throw new ApiError(404, "not_found", "Callout not found.");
    if (callout.userId === user.id) {
      throw new ApiError(422, "self_report", "You cannot report your own callout.");
    }
  }
  if (input.targetType === "profile") {
    const profile = await store.getProfileById(input.targetId);
    if (!profile) throw new ApiError(404, "not_found", "Trader not found.");
    if (profile.id === user.id) throw new ApiError(422, "self_report", "You cannot report yourself.");
  }

  const report = await store.createReport({
    reporterId: user.id,
    targetType: input.targetType,
    targetId: input.targetId,
    reason: input.reason,
    detail: input.detail ?? null,
  });

  await store.appendAudit({
    actorId: user.id,
    action: "social.report.created",
    targetType: input.targetType,
    targetId: input.targetId,
    metadata: { reason: input.reason, reportId: report.id },
  });

  return json({ report: { id: report.id, status: report.status } }, meta, 201);
});
