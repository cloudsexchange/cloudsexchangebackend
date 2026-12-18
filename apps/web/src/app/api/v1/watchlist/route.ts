import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getChain, watchlistSchema } from "@clouds/core";
import { z } from "zod";
import { getMarketMetrics, marketMetricsKey } from "@/lib/watchlist-service";

export const dynamic = "force-dynamic";

const createSchema = watchlistSchema.extend({
  listId: z.string().trim().min(1).max(80).nullable().optional(),
});

const reorderSchema = z.object({
  order: z
    .array(
      z.object({
        id: z.string().min(1),
        listId: z.string().trim().min(1).max(80).nullable().optional(),
        position: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(300),
});

const singleSchema = z.object({
  id: z.string().min(1),
  listId: z.string().trim().min(1).max(80).nullable().optional(),
  position: z.number().int().min(0).optional(),
  note: z.string().max(280).optional(),
});

const patchSchema = z.union([reorderSchema, singleSchema]);

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const [watches, lists, alerts, events] = await Promise.all([
    store.listWatches(user.id),
    store.listWatchlistLists(user.id),
    store.listWatchAlerts(user.id),
    store.listWatchAlertEvents(user.id, 50),
  ]);

  // Metrics are enriched for the requested slice only, keeping the detailed
  // table (price, mcap, liquidity, txns, holders, risk, sparkline) live without
  // unbounded upstream fan-out.
  const metrics = await getMarketMetrics(
    watches.slice(0, 30).map((watch) => ({ chain: watch.chain, address: watch.tokenAddress })),
    { security: true, sparkline: true, limit: 30 },
  );

  return json(
    {
      watches: watches.map((watch) => {
        const m = metrics[marketMetricsKey(watch.chain, watch.tokenAddress)] ?? null;
        return {
          ...watch,
          listId: watch.listId ?? null,
          position: watch.position ?? 0,
          priceUsd: m?.priceUsd ?? null,
          marketCapUsd: m?.marketCapUsd ?? null,
          liquidityUsd: m?.liquidityUsd ?? null,
          volume24hUsd: m?.volume24hUsd ?? null,
          change24h: m?.change24h ?? null,
          txns24h: m?.txns24h ?? null,
          buys24h: m?.buys24h ?? null,
          sells24h: m?.sells24h ?? null,
          holders: m?.holders ?? null,
          riskScore: m?.riskScore ?? null,
          riskLevel: m?.riskLevel ?? null,
          sparkline: m?.sparkline ?? [],
          imageUrl: watch.symbol ? m?.imageUrl ?? null : m?.imageUrl ?? null,
          symbol: watch.symbol ?? m?.symbol ?? null,
          name: watch.name ?? m?.name ?? null,
          chainName: getChain(watch.chain)?.name ?? watch.chain,
        };
      }),
      lists,
      alerts,
      events,
      notes: [
        "Market metrics come from DexScreener pairs and live OHLCV candles; risk score and holder counts come from the security report provider when available.",
        "Price alerts are evaluated asynchronously by the internal worker; a triggered alert creates a notification and an alert event.",
      ],
    },
    meta,
  );
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, createSchema);
  const store = await getStore();
  const listId = input.listId ?? null;
  if (listId) {
    const lists = await store.listWatchlistLists(user.id);
    if (!lists.some((list) => list.id === listId)) {
      throw new ApiError(404, "list_not_found", "That watchlist does not exist.");
    }
  }
  const existing = await store.listWatches(user.id);
  const existingMatch = existing.find(
    (watch) =>
      watch.chain === input.chain &&
      watch.tokenAddress.toLowerCase() === input.tokenAddress.toLowerCase(),
  );
  const sameList = existing.filter((watch) => (watch.listId ?? null) === listId);
  const nextPosition =
    sameList.reduce((max, watch) => Math.max(max, watch.position ?? 0), -1) + 1;
  // Snapshot the current price server-side so "price when added" cannot be
  // spoofed or lost; the store preserves it on re-adds.
  const prices = existingMatch
    ? {}
    : await getMarketMetrics([{ chain: input.chain, address: input.tokenAddress }], {
        security: false,
        sparkline: false,
        limit: 1,
      }).catch(() => ({}));
  const metrics =
    prices[marketMetricsKey(input.chain, input.tokenAddress)] ?? null;
  const watch = await store.addWatch({
    userId: user.id,
    chain: input.chain,
    tokenAddress: input.tokenAddress,
    symbol: input.symbol ?? metrics?.symbol ?? null,
    name: input.name ?? metrics?.name ?? null,
    note: input.note ?? null,
    addedPriceUsd: metrics?.priceUsd ?? null,
    listId,
    position: existingMatch?.position ?? nextPosition,
  });
  return json({ watch }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 90, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const lists = await store.listWatchlistLists(user.id);
  const listIds = new Set(lists.map((list) => list.id));
  const checkList = (listId: string | null | undefined) => {
    if (listId != null && !listIds.has(listId)) {
      throw new ApiError(404, "list_not_found", "That watchlist does not exist.");
    }
  };

  if ("order" in input) {
    for (const item of input.order) checkList(item.listId);
    await store.reorderWatches(
      user.id,
      input.order.map((item) => ({
        id: item.id,
        position: item.position,
        ...(item.listId !== undefined ? { listId: item.listId } : {}),
      })),
    );
    return json({ ok: true }, meta);
  }

  checkList(input.listId);
  const updated = await store.updateWatch(user.id, input.id, {
    ...(input.listId !== undefined ? { listId: input.listId } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
  });
  if (!updated) throw new ApiError(404, "not_found", "Watchlist entry not found.");
  return json({ watch: updated }, meta);
});

export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const id = req.nextUrl.searchParams.get("id");
  const chain = req.nextUrl.searchParams.get("chain");
  const tokenAddress = req.nextUrl.searchParams.get("tokenAddress");
  if (id) {
    await store.removeWatch(user.id, id);
    return json({ ok: true }, meta);
  }
  // Star toggles identify tokens by chain+address rather than row id.
  if (chain && tokenAddress) {
    const watches = await store.listWatches(user.id);
    const matches = watches.filter(
      (w) => w.chain === chain && w.tokenAddress.toLowerCase() === tokenAddress.toLowerCase(),
    );
    for (const match of matches) await store.removeWatch(user.id, match.id);
    return json({ ok: true, removed: matches.length > 0 }, meta);
  }
  throw new ApiError(422, "missing_id", "Watchlist id or chain+tokenAddress is required.");
});
