import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getGmgnTokenResearch } from "@/lib/gmgn";
import { getChain, isAddressForChain } from "@clouds/core";

export const dynamic = "force-dynamic";

interface Context { params: Promise<{ chain: string; address: string }> }
export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  if (!getChain(chain)) throw new ApiError(404, "unknown_chain", "Unknown chain.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");
  await enforceRateLimit(`gmgn-token:${clientIp(req)}`, 30, 60, meta);
  return json(await getGmgnTokenResearch(chain, address), meta);
});
