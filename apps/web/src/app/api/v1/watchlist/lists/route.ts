import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_LISTS = 20;

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
});
const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  position: z.number().int().min(0).optional(),
});

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist-lists:${clientIp(req)}`, 90, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const lists = await store.listWatchlistLists(user.id);
  return json({ lists }, meta);
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist-lists:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, createSchema);
  const store = await getStore();
  const existing = await store.listWatchlistLists(user.id);
  if (existing.length >= MAX_LISTS) {
    throw new ApiError(422, "list_limit", `You can keep up to ${MAX_LISTS} custom watchlists.`);
  }
  if (existing.some((list) => list.name.toLowerCase() === input.name.toLowerCase())) {
    throw new ApiError(409, "duplicate_list", "A watchlist with that name already exists.");
  }
  const position = existing.reduce((max, list) => Math.max(max, list.position), -1) + 1;
  const list = await store.createWatchlistList({ userId: user.id, name: input.name, position });
  await store.appendAudit({
    actorId: user.id,
    action: "watchlist_list.created",
    targetType: "watchlist_list",
    targetId: list.id,
    metadata: { name: list.name },
  });
  return json({ list }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist-lists:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, updateSchema);
  const store = await getStore();
  const updated = await store.updateWatchlistList(user.id, input.id, {
    name: input.name,
    ...(input.position !== undefined ? { position: input.position } : {}),
  });
  if (!updated) throw new ApiError(404, "not_found", "Watchlist not found.");
  return json({ list: updated }, meta);
});

export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist-lists:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Watchlist id is required.");
  const store = await getStore();
  const lists = await store.listWatchlistLists(user.id);
  if (!lists.some((list) => list.id === id)) {
    throw new ApiError(404, "not_found", "Watchlist not found.");
  }
  await store.deleteWatchlistList(user.id, id);
  await store.appendAudit({
    actorId: user.id,
    action: "watchlist_list.deleted",
    targetType: "watchlist_list",
    targetId: id,
    metadata: {},
  });
  return json({ ok: true }, meta);
});
