import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getEvmBalances, getSolanaBalances, getTronBalances, type WalletBalances } from "@/lib/balances";
import { isAddressForChain, getChain } from "@clouds/core";

export const dynamic = "force-dynamic";

/**
 * Each lookup costs several RPC calls; the header polls every 10s and the
 * deposit watcher every 4s. A short in-process TTL collapses repeat lookups
 * for the same address without writing per-user data to shared Redis.
 */
const BALANCE_CACHE_MS = 5_000;
const balanceCache = new Map<string, { value: WalletBalances; expiresAt: number }>();
const BALANCE_CACHE_MAX = 2_000;

function cachedBalances(chain: string, address: string): WalletBalances | null {
  const hit = balanceCache.get(`${chain}:${address}`);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  return null;
}

function storeBalances(chain: string, address: string, value: WalletBalances): void {
  if (balanceCache.size >= BALANCE_CACHE_MAX) balanceCache.clear();
  balanceCache.set(`${chain}:${address}`, { value, expiresAt: Date.now() + BALANCE_CACHE_MS });
}

/** Public, read-only balance lookup. Requires no account and never signs. */
export const GET = withApi(async (req, meta) => {
  // Header balance (10s) + deposit watcher (4s) ≈ 21 req/min per user;
  // upstream RPC cost is absorbed by the 5s in-process cache below.
  await enforceRateLimit(`balances:${clientIp(req)}`, 120, 60, meta);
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

  const hit = cachedBalances(chain, address);
  if (hit) return json(hit, meta);
  try {
    const result = chain === "solana" ? await getSolanaBalances(address) : chain === "tron" ? await getTronBalances(address) : await getEvmBalances(chain, address, []);
    storeBalances(chain, address, result);
    return json(result, meta);
  } catch (error) {
    throw new ApiError(
      502,
      "rpc_error",
      error instanceof Error ? `Balance lookup failed: ${error.message}` : "Balance lookup failed.",
    );
  }
});
