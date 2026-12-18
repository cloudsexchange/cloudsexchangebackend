import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { copyStrategySchema, validateCopyRules } from "@clouds/core";
import { getChain } from "@clouds/core";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["active", "paused", "stopped"]).optional(),
  name: z.string().trim().min(2).max(60).optional(),
});

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`copy:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const [strategies, events] = await Promise.all([store.listStrategies(user.id), store.listCopyEvents(user.id, 40)]);
  return json(
    {
      strategies,
      events,
      executionNote:
        "Privy embedded wallets are integrated for user-approved trades. Background copy execution is still gated until delegated signing is implemented and enabled; strategies currently monitor activity and prepare orders without signing automatically.",
    },
    meta,
  );
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`copy:${clientIp(req)}`, 20, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, copyStrategySchema);
  const chain = getChain(input.chain);
  if (!chain) throw new ApiError(422, "unknown_chain", "Unsupported chain.");
  if (chain.status === "coming_soon") throw new ApiError(409, "chain_unavailable", `${chain.name} is not available yet.`);

  const wallets = await storeWallets(user.id);
  if (!wallets.some((w) => w.chain === input.chain && w.address.toLowerCase() === input.walletAddress.toLowerCase())) {
    throw new ApiError(422, "wallet_not_linked", "Link the execution wallet before creating a strategy.");
  }

  const errors = validateCopyRules({
    buyMirroring: input.buyMirroring,
    sellMirroring: input.sellMirroring,
    fixedBuyUsd: input.fixedBuyUsd,
    sizePercent: input.sizePercent,
    maxTradeUsd: input.maxTradeUsd,
    maxPositionUsd: input.maxPositionUsd,
    maxDailySpendUsd: input.maxDailySpendUsd,
    maxExposureUsd: input.maxExposureUsd,
    maxSlippageBps: input.maxSlippageBps,
    minLiquidityUsd: input.minLiquidityUsd,
    minMarketCapUsd: input.minMarketCapUsd,
    maxMarketCapUsd: input.maxMarketCapUsd,
    minTokenAgeSeconds: input.minTokenAgeSeconds,
    minSecurityScore: input.minSecurityScore,
    allowlist: input.allowlist,
    blocklist: input.blocklist,
  });
  if (errors.length > 0) throw new ApiError(422, "invalid_rules", errors[0], errors);

  const store = await getStore();
  const strategy = await store.createStrategy({
    userId: user.id,
    name: input.name,
    trackedWallet: input.trackedWallet,
    chain: input.chain,
    walletAddress: input.walletAddress,
    status: "active",
    rules: {
      buyMirroring: input.buyMirroring,
      sellMirroring: input.sellMirroring,
      fixedBuyUsd: input.fixedBuyUsd,
      sizePercent: input.sizePercent,
      maxTradeUsd: input.maxTradeUsd,
      maxPositionUsd: input.maxPositionUsd,
      maxDailySpendUsd: input.maxDailySpendUsd,
      maxExposureUsd: input.maxExposureUsd,
      maxSlippageBps: input.maxSlippageBps,
      minLiquidityUsd: input.minLiquidityUsd,
      minMarketCapUsd: input.minMarketCapUsd,
      maxMarketCapUsd: input.maxMarketCapUsd,
      minTokenAgeSeconds: input.minTokenAgeSeconds,
      minSecurityScore: input.minSecurityScore,
      allowlist: input.allowlist,
      blocklist: input.blocklist,
    },
  });

  await store.appendAudit({
    actorId: user.id,
    action: "copy_strategy.created",
    targetType: "copy_strategy",
    targetId: strategy.id,
    metadata: { chain: strategy.chain, trackedWallet: strategy.trackedWallet },
  });

  return json({ strategy }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`copy:${clientIp(req)}`, 20, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const strategy = await store.updateStrategy(user.id, input.id, {
    ...(input.status ? { status: input.status } : {}),
    ...(input.name ? { name: input.name } : {}),
  });
  if (!strategy) throw new ApiError(404, "not_found", "Strategy not found.");
  return json({ strategy }, meta);
});

async function storeWallets(userId: string) {
  const store = await getStore();
  return store.listWallets(userId);
}
