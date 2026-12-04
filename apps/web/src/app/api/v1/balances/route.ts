import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getEvmBalances, getSolanaBalances } from "@/lib/balances";
import { isAddressForChain, getChain } from "@clouds/core";

export const dynamic = "force-dynamic";

/** Public, read-only balance lookup. Requires no account and never signs. */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`balances:${clientIp(req)}`, 20, 60, meta);
  const chain = req.nextUrl.searchParams.get("chain") ?? "solana";
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  const definition = getChain(chain);
  if (!definition) throw new ApiError(404, "unknown_chain", "Unknown chain.");
  if (!address) throw new ApiError(422, "missing_address", "Provide a wallet address.");
  if (!isAddressForChain(chain, address)) {
    throw new ApiError(422, "invalid_address", `That is not a valid ${definition.name} address.`);
  }
  if (definition.status === "coming_soon") {
    throw new ApiError(409, "chain_unavailable", `${definition.name} is not available yet.`);
  }

  try {
    const result = chain === "solana" ? await getSolanaBalances(address) : await getEvmBalances(chain, address, []);
    return json(result, meta);
  } catch (error) {
    throw new ApiError(
      502,
      "rpc_error",
      error instanceof Error ? `Balance lookup failed: ${error.message}` : "Balance lookup failed.",
    );
  }
});
