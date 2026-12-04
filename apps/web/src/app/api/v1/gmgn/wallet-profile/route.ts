import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getGmgnWalletProfile } from "@/lib/gmgn";
import { isAddressForChain } from "@clouds/core";

export const dynamic = "force-dynamic";
export const GET = withApi(async (req, meta) => {
  const params = req.nextUrl.searchParams;
  const chain = params.get("chain") ?? "solana";
  const wallet = params.get("wallet") ?? "";
  const period = params.get("period") ?? "7d";
  if (!["solana", "bsc", "base", "ethereum"].includes(chain)) throw new ApiError(422, "unsupported_chain", "Unsupported GMGN chain.");
  if (!isAddressForChain(chain, wallet)) throw new ApiError(422, "invalid_address", "Invalid wallet address.");
  if (!["1d", "7d", "30d", "all"].includes(period)) throw new ApiError(422, "invalid_period", "Choose 1d, 7d, 30d, or all.");
  await enforceRateLimit(`gmgn-profile:${clientIp(req)}`, 20, 60, meta);
  return json(await getGmgnWalletProfile(chain, wallet, period), meta);
});
