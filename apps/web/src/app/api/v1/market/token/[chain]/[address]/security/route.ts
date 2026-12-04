import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getTokenDetail } from "@/lib/market";
import { getSecurityReport } from "@/lib/security";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  const definition = getChain(chain);
  if (!definition) throw new ApiError(404, "unknown_chain", "Unknown chain.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");

  await enforceRateLimit(`security:${clientIp(req)}`, 30, 60, meta);
  const liquidity = req.nextUrl.searchParams.get("liquidity");
  let liquidityUsd = liquidity != null ? Number(liquidity) : null;
  if (liquidityUsd == null || !Number.isFinite(liquidityUsd)) {
    const detail = await getTokenDetail(chain, address);
    liquidityUsd = detail?.token.liquidityUsd ?? null;
  }

  const report = await getSecurityReport(chain, address, liquidityUsd);
  return json(report, meta);
});
