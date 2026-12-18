import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

const ALERT_KINDS = ["price_above", "price_below", "market_cap_above", "volume_above"] as const;
const MAX_ALERTS_PER_USER = 60;

const createSchema = z.object({
  watchId: z.string().min(1),
  kind: z.enum(ALERT_KINDS),
  threshold: z.number().finite().positive(),
  enabled: z.boolean().optional(),
});

const updateSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(ALERT_KINDS).optional(),
    threshold: z.number().finite().positive().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => value.kind !== undefined || value.threshold !== undefined || value.enabled !== undefined, {
    message: "Nothing to update.",
  });

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`watch-alerts:${clientIp(req)}`, 90, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const [alerts, events] = await Promise.all([
    store.listWatchAlerts(user.id),
    store.listWatchAlertEvents(user.id, 100),
  ]);
  return json({ alerts, events }, meta);
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`watch-alerts:${clientIp(req)}`, 40, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, createSchema);
  const store = await getStore();
  const watch = await store.getWatch(input.watchId);
  if (!watch || watch.userId !== user.id) {
    throw new ApiError(404, "not_found", "Watchlist entry not found.");
  }
  const existing = await store.listWatchAlerts(user.id);
  if (existing.length >= MAX_ALERTS_PER_USER) {
    throw new ApiError(422, "alert_limit", `You can keep up to ${MAX_ALERTS_PER_USER} price alerts.`);
  }
  if (existing.some((alert) => alert.watchId === watch.id && alert.kind === input.kind && alert.threshold === input.threshold)) {
    throw new ApiError(409, "duplicate_alert", "That alert already exists for this token.");
  }
  const alert = await store.createWatchAlert({
    userId: user.id,
    watchId: watch.id,
    kind: input.kind,
    threshold: input.threshold,
    enabled: input.enabled ?? true,
  });
  await store.appendAudit({
    actorId: user.id,
    action: "watch_alert.created",
    targetType: "watch_alert",
    targetId: alert.id,
    metadata: { watchId: watch.id, kind: alert.kind, threshold: alert.threshold },
  });
  return json({ alert }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`watch-alerts:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, updateSchema);
  const store = await getStore();
  const existing = await store.getWatchAlert(input.id);
  if (!existing || existing.userId !== user.id) {
    throw new ApiError(404, "not_found", "Alert not found.");
  }
  const resetObservation =
    input.kind !== undefined && input.kind !== existing.kind
      ? { lastObservedValue: null, lastTriggeredAt: null }
      : input.threshold !== undefined && input.threshold !== existing.threshold
        ? { lastObservedValue: null, lastTriggeredAt: null }
        : {};
  const updated = await store.updateWatchAlert(user.id, input.id, {
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...resetObservation,
  });
  if (!updated) throw new ApiError(404, "not_found", "Alert not found.");
  return json({ alert: updated }, meta);
});

export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`watch-alerts:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Alert id is required.");
  const store = await getStore();
  const existing = await store.getWatchAlert(id);
  if (!existing || existing.userId !== user.id) {
    throw new ApiError(404, "not_found", "Alert not found.");
  }
  await store.deleteWatchAlert(user.id, id);
  return json({ ok: true }, meta);
});
