import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain } from "@clouds/core";
import { cached } from "@/lib/cache";

export const dynamic = "force-dynamic";

interface HeliusTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  fromTokenAccount?: string;
  toTokenAccount?: string;
  mint?: string;
  tokenAmount?: number;
  rawTokenAmount?: { tokenAmount?: string; decimals?: number };
}

interface HeliusTransaction {
  signature?: string;
  timestamp?: number;
  type?: string;
  description?: string;
  fee?: number;
  source?: string;
  tokenTransfers?: HeliusTransfer[];
  nativeTransfers?: { fromUserAccount?: string; toUserAccount?: string; amount?: number }[];
}

export interface TrackedActivity {
  signature: string;
  timestamp: number | null;
  type: string | null;
  description: string | null;
  feeSol: number | null;
  swaps: { side: "buy" | "sell"; mint: string; amount: number | null }[];
  solDelta: number | null;
}

/**
 * Wallet tracker activity feed. Solana only — powered by the Helius
 * enhanced-transactions API with a 60s shared cache so N users tracking the
 * same wallet produce one upstream call. EVM returns an honest empty state;
 * per-chain explorer indexing is not implemented.
 */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`trackers:${clientIp(req)}`, 60, 60, meta);
  const url = new URL(req.url);
  const chain = url.searchParams.get("chain") ?? "solana";
  const address = url.searchParams.get("address") ?? "";
  if (!isAddressForChain(chain, address)) {
    throw new ApiError(422, "invalid_address", "Enter a valid address for this chain.");
  }
  if (chain !== "solana") {
    return json({ chain, address, transactions: [], note: "On-chain activity tracking is currently Solana-only. Balities are available for all supported chains." }, meta);
  }
  const heliusKey = process.env.HELIUS_API_KEY?.trim();
  if (!heliusKey) {
    return json({ chain, address, transactions: [], note: "Activity tracking is not configured on this deployment (HELIUS_API_KEY missing).", configured: false }, meta);
  }

  const result = await cached(
    `tracker:solana:${address}`,
    60,
    async () => {
      const response = await fetch(
        `https://api.helius.xyz/v0/addresses/${encodeURIComponent(address)}/transactions?api-key=${encodeURIComponent(heliusKey)}&limit=20`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new ApiError(502, "helius_error", `Helius returned ${response.status}.`);
      const transactions = (await response.json()) as HeliusTransaction[];
      if (!Array.isArray(transactions)) return [] as TrackedActivity[];
      return transactions.slice(0, 20).map((tx): TrackedActivity | null => {
        if (!tx.signature) return null;
        const wallet = address;
        const swaps = (tx.tokenTransfers ?? [])
          .filter((t) => t.mint)
          .map((t) => {
            const received = t.toUserAccount?.toLowerCase() === wallet.toLowerCase();
            const sent = t.fromUserAccount?.toLowerCase() === wallet.toLowerCase();
            if (!received && !sent) return null;
            const raw = t.rawTokenAmount;
            const decimals = raw?.decimals ?? 0;
            const amount = raw?.tokenAmount != null ? Number(raw.tokenAmount) / 10 ** decimals : t.tokenAmount ?? null;
            return { side: (received ? "buy" : "sell") as "buy" | "sell", mint: t.mint!, amount };
          })
          .filter((s): s is NonNullable<typeof s> => s !== null)
          .slice(0, 4);
        // Helius nativeTransfers amounts are already denominated in SOL.
        const solDelta = (tx.nativeTransfers ?? [])
          .filter((t) => t.fromUserAccount?.toLowerCase() === wallet.toLowerCase() || t.toUserAccount?.toLowerCase() === wallet.toLowerCase())
          .reduce((sum, t) => {
            const amount = t.amount ?? 0;
            return sum + (t.fromUserAccount?.toLowerCase() === wallet.toLowerCase() ? -amount : amount);
          }, 0);
        return {
          signature: tx.signature,
          timestamp: tx.timestamp ?? null,
          type: tx.type ?? null,
          description: tx.description ?? null,
          feeSol: tx.fee != null ? tx.fee / 1e9 : null,
          swaps,
          solDelta: solDelta !== 0 ? solDelta : null,
        };
      }).filter((t): t is TrackedActivity => t !== null);
    },
  );
  return json({ chain, address, transactions: result.value, stale: result.stale, configured: true }, meta);
});
