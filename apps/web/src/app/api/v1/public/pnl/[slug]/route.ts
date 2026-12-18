import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getServiceStore } from "@/lib/db/service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ slug: string }>;
}

/**
 * Public, read-only PNL card by unguessable slug. Returns only the sanitized
 * display snapshot and card styling — never user ids, wallets, emails, or raw
 * trade records.
 */
export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { slug } = await context.params;
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(slug)) {
    throw new ApiError(404, "not_found", "Card not found.");
  }
  await enforceRateLimit(`public-pnl:${clientIp(req)}`, 120, 60, meta);
  const store = await getServiceStore();
  const card = await store.getPnlCardBySlug(slug);
  if (!card) throw new ApiError(404, "not_found", "Card not found.");
  return json(
    {
      card: {
        slug: card.slug,
        tokenSymbol: card.tokenSymbol,
        tokenName: card.tokenName,
        config: card.config,
        snapshot: card.snapshot,
        createdAt: card.createdAt,
      },
    },
    meta,
  );
});
