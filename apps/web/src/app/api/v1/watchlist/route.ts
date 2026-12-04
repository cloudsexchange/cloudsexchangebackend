import { withApi, json, readJson, ApiError } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { watchlistSchema } from "@clouds/core";
import { tokenPrices } from "@/lib/market/prices";
import { getChain } from "@clouds/core";
import { z } from "zod";

export const dynamic = "force-dynamic";

export const GET = withApi(async (_req, meta) => {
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
  const user = await requireSessionUser();
  const input = await readJson(req, watchlistSchema);
  const store = await getStore();
  const watch = await store.addWatch({
    userId: user.id,
    chain: input.chain,
    tokenAddress: input.tokenAddress,
    symbol: input.symbol ?? null,
    name: input.name ?? null,
    note: input.note ?? null,
  });
  return json({ watch }, meta, 201);
});

export const DELETE = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Watchlist id is required.");
  const store = await getStore();
  await store.removeWatch(user.id, id);
  return json({ ok: true }, meta);
});
