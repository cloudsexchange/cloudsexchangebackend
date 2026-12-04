import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getGmgnSmartMoney } from "@/lib/gmgn";

export const dynamic = "force-dynamic";
export const GET = withApi(async (req, meta) => {
  const chain = req.nextUrl.searchParams.get("chain") ?? "solana";
  if (!["solana", "bsc", "base", "ethereum"].includes(chain)) throw new ApiError(422, "unsupported_chain", "Choose Solana, BSC, Base, or Ethereum.");
  await enforceRateLimit(`gmgn-feed:${clientIp(req)}`, 20, 60, meta);
  return json(await getGmgnSmartMoney(chain), meta);
});
