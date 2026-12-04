import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getEvmBalances, getSolanaBalances, type WalletBalances } from "@/lib/balances";
import { isAddressForChain, getChain } from "@clouds/core";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`portfolio:${user.id}:${clientIp(req)}`, 20, 60, meta);
  const store = await getStore();
  const wallets = await store.listWallets(user.id);

  const results = await Promise.allSettled(
    wallets.slice(0, 6).map(async (wallet) => {
      if (!isAddressForChain(wallet.chain, wallet.address)) {
        throw new Error(`Invalid address for ${wallet.chain}.`);
      }
      return wallet.chain === "solana"
        ? getSolanaBalances(wallet.address)
        : getEvmBalances(wallet.chain, wallet.address, []);
    }),
  );

  const balances: Array<WalletBalances & { walletId: string; label: string | null; error: string | null }> = [];
  results.forEach((result, index) => {
    const wallet = wallets[index];
    if (result.status === "fulfilled") {
      balances.push({ ...result.value, walletId: wallet.id, label: wallet.label, error: null });
    } else {
      balances.push({
        chain: wallet.chain,
        address: wallet.address,
        native: null,
        tokens: [],
        totalUsd: null,
        pricedTokens: 0,
        unpricedTokens: 0,
        source: "unavailable",
        warning: null,
        walletId: wallet.id,
        label: wallet.label,
        error: result.reason instanceof Error ? result.reason.message : "Balance read failed.",
      });
    }
  });

  const [trades, fees] = await Promise.all([store.listTrades(user.id, 50), store.listFees(user.id, 100)]);
  const totalUsd = balances.reduce((sum, b) => sum + (b.totalUsd ?? 0), 0);
  const priced = balances.filter((b) => b.totalUsd != null).length;
  const feeUsdCents = fees
    .filter((f) => f.status !== "failed" && f.status !== "waived")
    .reduce((sum, f) => sum + BigInt(f.feeUsdCents), 0n);

  return json(
    {
      wallets,
      balances,
      totalUsd: priced > 0 ? totalUsd : null,
      pricedWallets: priced,
      trades,
      fees,
      feeTotalCents: feeUsdCents.toString(),
      feeBps: 75,
      notes: [
        "Balances are read directly from public RPC endpoints. EVM ERC-20 holdings require token addresses or an indexer and are not auto-discovered.",
        "USD values use live DexScreener prices; unpriced tokens are excluded from totals rather than guessed.",
      ],
    },
    meta,
  );
});
