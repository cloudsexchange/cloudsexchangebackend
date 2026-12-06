import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getTokenDetail } from "@/lib/market";
import { liveTokenDetail } from "@/lib/market/live";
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
  // the token from on-chain events, so fall back before declaring 404.
  const detail = (await getTokenDetail(chain, address)) ?? liveTokenDetail(chain, address);
  if (!detail) {
    throw new ApiError(404, "token_not_found", "No live pool or token record was found for this address.");
  }

  const security = await getSecurityReport(chain, address, detail.token.liquidityUsd);

  return json(
    {
      ...detail,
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
