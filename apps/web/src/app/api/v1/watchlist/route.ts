import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { watchlistSchema } from "@clouds/core";
import { tokenPrices } from "@/lib/market/prices";
import { getChain } from "@clouds/core";
import { z } from "zod";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const watches = await store.listWatches(user.id);
  const prices = await tokenPrices(watches.map((w) => w.tokenAddress).slice(0, 30));
  return json(
    {
      watches: watches.map((watch) => ({
        ...watch,
        priceUsd: prices[watch.tokenAddress]?.usd ?? null,
        imageUrl: prices[watch.tokenAddress]?.imageUrl ?? null,
        chainName: getChain(watch.chain)?.name ?? watch.chain,
      })),
    },
    meta,
  );
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`watchlist:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, watchlistSchema);
  const store = await getStore();
  // Snapshot the current price server-side so "price when added" cannot be
  // spoofed or lost; the store preserves it on re-adds.
  const prices = await tokenPrices([input.tokenAddress]).catch(() => null);
  const addedPriceUsd = prices?.[input.tokenAddress]?.usd ?? null;
  const watch = await store.addWatch({
    userId: user.id,
    chain: input.chain,
    tokenAddress: input.tokenAddress,
    symbol: input.symbol ?? null,
    name: input.name ?? null,
    note: input.note ?? null,
    addedPriceUsd,
  });
  return json({ watch }, meta, 201);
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
    const match = watches.find(
      (w) => w.chain === chain && w.tokenAddress.toLowerCase() === tokenAddress.toLowerCase(),
    );
    if (match) await store.removeWatch(user.id, match.id);
    return json({ ok: true, removed: Boolean(match) }, meta);
  }
  throw new ApiError(422, "missing_id", "Watchlist id or chain+tokenAddress is required.");
});
