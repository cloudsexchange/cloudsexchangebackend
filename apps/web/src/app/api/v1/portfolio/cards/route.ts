import { randomUUID } from "node:crypto";
import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getChain, isAddressForChain } from "@clouds/core";
import { loadPortfolioSnapshot } from "@/lib/portfolio-service";
import { buildPnlCardSnapshot, normalizeCardConfig, pnlCardConfigSchema } from "@/lib/pnl-card";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  chain: z.string().min(1),
  tokenAddress: z.string().trim().min(1).max(128),
  tradeId: z.string().trim().min(1).max(80).optional().nullable(),
  config: z.unknown().optional(),
});

const slug = () => randomUUID().replace(/-/g, "").slice(0, 16);

export const GET = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`pnl-cards:${user.id}:${clientIp(req)}`, 40, 60, meta);
  const store = await getStore();
  const cards = await store.listPnlCards(user.id);
  return json(
    {
      cards: cards.map((card) => ({
        id: card.id,
        slug: card.slug,
        tokenChain: card.tokenChain,
        tokenAddress: card.tokenAddress,
        tokenSymbol: card.tokenSymbol,
        config: card.config,
        snapshot: card.snapshot,
        url: `/pnl/${card.slug}`,
        createdAt: card.createdAt,
      })),
    },
    meta,
  );
});

export const POST = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`pnl-cards:${user.id}:${clientIp(req)}`, 20, 60, meta);
  const input = await readJson(req, createSchema);
  const chainDef = getChain(input.chain);
  if (!chainDef || chainDef.family === "tron" || !isAddressForChain(input.chain, input.tokenAddress)) {
    throw new ApiError(422, "invalid_token", "Choose a supported chain and valid token address.");
  }
  const config = normalizeCardConfig(input.config ?? {});
  if (!config.username) config.username = user.username;
  // Re-validate through the strict schema so unknown keys can never persist.
  const safeConfig = pnlCardConfigSchema.parse(config);

  const store = await getStore();
  const portfolio = await loadPortfolioSnapshot(store, user.id);
  const built = buildPnlCardSnapshot(
    portfolio,
    { chain: input.chain, tokenAddress: input.tokenAddress, tradeId: input.tradeId ?? null },
    safeConfig,
  );
  if (!built.ok) throw new ApiError(422, "card_unavailable", built.error);

  const card = await store.createPnlCard({
    userId: user.id,
    slug: slug(),
    tokenChain: input.chain,
    tokenAddress: input.tokenAddress,
    tokenSymbol: built.card.tokenSymbol,
    tokenName: built.card.tokenName,
    config: safeConfig,
    snapshot: built.card as unknown as Record<string, unknown>,
  });

  await store.appendAudit({
    actorId: user.id,
    action: "pnl_card.created",
    targetType: "pnl_card",
    targetId: card.id,
    metadata: { tokenChain: card.tokenChain, realized: built.card.realized },
  });

  return json(
    {
      card: {
        id: card.id,
        slug: card.slug,
        url: `/pnl/${card.slug}`,
        publicUrl: `/api/v1/public/pnl/${card.slug}`,
        config: card.config,
        snapshot: card.snapshot,
        tokenSymbol: card.tokenSymbol,
        createdAt: card.createdAt,
      },
    },
    meta,
    201,
  );
});

export const DELETE = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`pnl-cards:${user.id}:${clientIp(req)}`, 40, 60, meta);
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Card id is required.");
  const store = await getStore();
  await store.deletePnlCard(user.id, id);
  return json({ ok: true }, meta);
});
