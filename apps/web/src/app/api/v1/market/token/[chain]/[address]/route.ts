import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getTokenDetail } from "@/lib/market";
import { liveTokenDetail, mergeLiveTokenMeta } from "@/lib/market/live";
import { enqueueMobulaMeta, MOBULA_PRIORITY, persistMobulaMeta, readMobulaMeta } from "@/lib/market/mobula";
import { getSecurityReport } from "@/lib/security";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  const definition = getChain(chain);
  if (!definition) throw new ApiError(404, "unknown_chain", `Unknown chain: ${chain}`);
  if (!definition.marketNetwork) {
    throw new ApiError(
      409,
      "market_not_available",
      `${definition.name} does not have a live market feed. Status: ${definition.status.replace("_", " ")}.`,
    );
  }
  if (!isAddressForChain(chain, address)) {
    throw new ApiError(422, "invalid_address", "Token address is not valid for this chain.");
  }

  await enforceRateLimit(`market:token:${clientIp(req)}`, 45, 60, meta);

  // Providers index new mints with a lag; the live store may already know
  // the token from on-chain events, so fall back before declaring 404. The
  // Mobula record read runs in parallel — it does not depend on the detail.
  const [providerDetail, mobula] = await Promise.all([
    getTokenDetail(chain, address),
    readMobulaMeta(chain, address).catch(() => null),
  ]);
  const detail = providerDetail ?? liveTokenDetail(chain, address);
  if (!detail) {
    throw new ApiError(404, "token_not_found", "No live pool or token record was found for this address.");
  }

  // Feed the resolved identity back into the live store so discovery lists
  // pick up the name/logo/pool the detail lookup just found. Skip placeholder
  // metadata — the detail fallback uses the raw address/"?" when providers
  // have nothing, and that must not overwrite real feed data.
  const realName = detail.token.name && detail.token.name !== address ? detail.token.name : null;
  const realSymbol = detail.token.symbol && detail.token.symbol !== "?" ? detail.token.symbol : null;

  // A user is looking at this token with incomplete metadata — bump its
  // Mobula enrichment priority (background queue; never blocks this response).
  if (!realName || !realSymbol || !detail.token.imageUrl) {
    void enqueueMobulaMeta(chain, address, MOBULA_PRIORITY.userView).catch(() => undefined);
  }

  // Supplementary Mobula record (cached in Redis by the enrichment worker).
  // Fills description/socials gaps only — provider data always wins, and the
  // security sub-object is informational, never a "safe" verdict.
  if (mobula) void persistMobulaMeta(mobula).catch(() => undefined);
  const mobulaSocials = mobula
    ? [
        mobula.website ? { type: "website", url: mobula.website } : null,
        mobula.twitter ? { type: "twitter", url: mobula.twitter } : null,
        mobula.telegram ? { type: "telegram", url: mobula.telegram } : null,
        ...Object.entries(mobula.socials)
          .filter(([k]) => !["website", "twitter", "telegram", "uri"].includes(k))
          .map(([type, url]) => ({ type, url })),
      ].filter((s): s is { type: string; url: string } => s != null)
    : [];
  const seenSocialUrls = new Set(detail.socials.map((s) => s.url));
  const mergedSocials = [...detail.socials, ...mobulaSocials.filter((s) => !seenSocialUrls.has(s.url))];
  const mergedWebsites =
    detail.websites.length > 0
      ? detail.websites
      : mobula?.website
        ? [{ url: mobula.website }]
        : detail.websites;

  mergeLiveTokenMeta(chain, address, {
    name: realName ?? undefined,
    symbol: realSymbol ?? undefined,
    imageUrl: detail.token.imageUrl,
    poolAddress: detail.primaryPool?.poolAddress ?? detail.pairs[0]?.poolAddress ?? null,
    dex: detail.primaryPool?.dex ?? detail.pairs[0]?.dex ?? null,
    marketCapUsd: detail.token.marketCapUsd,
    fdvUsd: detail.token.fdvUsd,
    liquidityUsd: detail.token.liquidityUsd,
    createdAt: detail.primaryPool?.createdAt ?? detail.pairs[0]?.createdAt ?? null,
  });

  const security = await getSecurityReport(chain, address, detail.token.liquidityUsd);

  return json(
    {
      ...detail,
      description: detail.description ?? mobula?.description ?? null,
      socials: mergedSocials,
      websites: mergedWebsites,
      ...(mobula
        ? {
            mobula: {
              provider: "mobula",
              fetchedAt: mobula.fetchedAt,
              athUsd: mobula.athUsd,
              atlUsd: mobula.atlUsd,
              decimals: mobula.decimals,
              security: mobula.security,
            },
          }
        : {}),
      security,
      chain: {
        id: definition.id,
        name: definition.name,
        shortName: definition.shortName,
        status: definition.status,
        explorer: definition.explorer,
        family: definition.family,
        native: definition.native,
        swapProvider: definition.swapProvider,
      },
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
