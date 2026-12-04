import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { calloutSchema } from "@clouds/core";
import { getTokenDetail } from "@/lib/market";
import { viewCallouts } from "@/lib/social-service";
import { z } from "zod";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  tab: z.enum(["latest", "following", "trending", "tokens"]).default("latest"),
  chain: z.string().max(40).optional(),
  direction: z.enum(["bullish", "bearish", "informational"]).optional(),
  username: z.string().max(30).optional(),
  tokenAddress: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export const GET = withApi(async (req, meta) => {
  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    throw new ApiError(422, "invalid_query", "Invalid feed parameters.", parsed.error.issues);
  }
  const params = parsed.data;
  const viewer = await getSessionUser();
  if (params.tab === "following" && !viewer) {
    return json({ callouts: [], requiresAuth: true, tab: params.tab }, meta);
  }

  const store = await getStore();
  const base = await store.listCallouts({
    followingOf: params.tab === "following" ? viewer?.id : undefined,
    chain: params.chain,
    direction: params.direction,
    username: params.username,
    tokenAddress: params.tokenAddress,
    limit: params.tab === "trending" ? 100 : params.limit,
    offset: params.tab === "trending" ? 0 : params.offset,
  });

  let views = await viewCallouts(store, base, viewer?.id ?? null);
  if (params.tab === "trending") {
    views = [...views]
      .sort(
        (a, b) =>
          b.likes * 3 + b.comments * 2 + (b.performance.returnBps ?? 0) / 1000 -
          (a.likes * 3 + a.comments * 2 + (a.performance.returnBps ?? 0) / 1000),
      )
      .slice(params.offset, params.offset + params.limit);
  }
  if (params.tab === "tokens") {
    const seen = new Set<string>();
    views = views.filter((view) => {
      const key = `${view.chain}:${view.tokenAddress}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  return json({ callouts: views, tab: params.tab, count: views.length }, meta);
});

export const POST = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`callout:create:${user.id}`, 6, 600, meta);
  const input = await readJson(req, calloutSchema);

  const detail = await getTokenDetail(input.chain, input.tokenAddress);
  if (!detail) {
    throw new ApiError(
      422,
      "token_not_found",
      "A live pool is required before publishing a callout. Check the contract address and chain.",
    );
  }

  const livePrice = detail.token.priceUsd;
  const liveMarketCap = detail.token.marketCapUsd ?? detail.token.fdvUsd;
  const store = await getStore();

  const callout = await store.createCallout({
    userId: user.id,
    chain: input.chain,
    tokenAddress: detail.token.address,
    tokenSymbol: detail.token.symbol,
    tokenName: detail.token.name,
    direction: input.direction,
    entryPriceUsd: input.entryPrice ? Number(input.entryPrice) : livePrice,
    marketCapUsdAtCallout: input.marketCapUsd ? Number(input.marketCapUsd) : liveMarketCap,
    targetPriceUsd: input.targetPrice ? Number(input.targetPrice) : null,
    stopPriceUsd: input.stopPrice ? Number(input.stopPrice) : null,
    horizon: input.horizon ?? null,
    thesis: input.thesis,
    tags: input.tags ?? [],
    txHash: input.txHash ?? null,
    walletAddress: input.walletAddress ?? null,
    verification: input.txHash ? "reported" : "idea",
    visibility: input.visibility,
    closedAt: null,
    closedPriceUsd: null,
  });

  if (input.txHash) {
    await store.appendAudit({
      actorId: user.id,
      action: "callout.tx_reported",
      targetType: "callout",
      targetId: callout.id,
      metadata: { chain: callout.chain, txHash: input.txHash, note: "Transaction hash reported, not yet independently verified." },
    });
  }

  const followers = await store.listFollowers(user.id);
  await Promise.all(
    followers.slice(0, 100).map((followerId) =>
      store.createNotification({
        userId: followerId,
        type: "social",
        title: `${user.displayName} posted a ${input.direction} callout on ${detail.token.symbol}`,
        body: input.thesis.slice(0, 140),
        href: `/social/${callout.id}`,
      }),
    ),
  );

  const [view] = await viewCallouts(store, [callout], user.id);
  return json({ callout: view }, meta, 201);
});
