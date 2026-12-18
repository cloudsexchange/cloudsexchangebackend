import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { assertAdmin, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  id: z.string().min(1).max(100),
  status: z.enum(["open", "reviewed", "actioned", "dismissed"]),
  note: z.string().trim().max(500).optional(),
});

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:reports:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);
  const store = await getStore();
  const status = req.nextUrl.searchParams.get("status") ?? undefined;
  const reports = await store.listReports(status ?? undefined);
  const reporterIds = [...new Set(reports.map((report) => report.reporterId))];
  const reporters = await Promise.all(reporterIds.map((id) => store.getProfileById(id)));
  const map = new Map(reporters.filter(Boolean).map((profile) => [profile!.id, profile!]));
  return json(
    {
      reports: reports.map((report) => ({
        ...report,
        reporter: map.get(report.reporterId)
          ? { username: map.get(report.reporterId)!.username, displayName: map.get(report.reporterId)!.displayName }
          : null,
      })),
    },
    meta,
  );
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:reports:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const reports = await store.listReports();
  const report = reports.find((item) => item.id === input.id);
  if (!report) throw new ApiError(404, "not_found", "Report not found.");

  await store.updateReport(input.id, { status: input.status });
  await store.appendAudit({
    actorId: user.id,
    action: "admin.report.updated",
    targetType: report.targetType,
    targetId: report.targetId,
    metadata: { reportId: report.id, from: report.status, to: input.status, note: input.note ?? null },
  });
  return json({ ok: true, id: input.id, status: input.status }, meta);
});
