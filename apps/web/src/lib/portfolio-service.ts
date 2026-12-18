import type { CloudStore } from "@/lib/db/types";
import type { WalletRecord } from "@/lib/db/types";
import { getEvmBalances, getSolanaBalances, type WalletBalances } from "@/lib/balances";
import { isAddressForChain } from "@clouds/core";
import { tokenDecimals } from "@/lib/trading/decimals";
import { buildPortfolioPnl, computeTradeLedger, tokenLedgerKey, type PnlTradeRow, type PositionPnl } from "@/lib/pnl";

export type PortfolioBalance = WalletBalances & { walletId: string; label: string | null; error: string | null };

export interface PortfolioSnapshot {
  wallets: WalletRecord[];
  balances: PortfolioBalance[];
  totalUsd: number | null;
  pricedWallets: number;
  trades: Awaited<ReturnType<CloudStore["listTrades"]>>;
  fees: Awaited<ReturnType<CloudStore["listFees"]>>;
  feeTotalCents: string;
  feeBps: number;
  pnl: ReturnType<typeof buildPortfolioPnl>["metrics"];
  positions: Record<string, PositionPnl>;
  tradeHistory: PnlTradeRow[];
  openLots: ReturnType<typeof computeTradeLedger>["openLots"];
  pnlPeriods: {
    today: ReturnType<typeof computeTradeLedger>["today"];
    week: ReturnType<typeof computeTradeLedger>["week"];
    month: ReturnType<typeof computeTradeLedger>["month"];
    allTime: ReturnType<typeof computeTradeLedger>["allTime"];
  };
  decimalsMap: Record<string, number | null>;
  notes: string[];
}

export function failedBalance(wallet: WalletRecord, message: string): PortfolioBalance {
  return {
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
    error: message,
  };
}

/**
 * Reads public-RPC balances for up to `maxWallets` linked wallets. Shared by
 * the portfolio API and the worker snapshot job.
 */
export async function readWalletBalances(
  wallets: WalletRecord[],
  maxWallets = 6,
): Promise<PortfolioBalance[]> {
  const slice = wallets.slice(0, maxWallets);
  const results = await Promise.allSettled(
    slice.map(async (wallet) => {
      if (!isAddressForChain(wallet.chain, wallet.address)) {
        throw new Error(`Invalid address for ${wallet.chain}.`);
      }
      return wallet.chain === "solana"
        ? getSolanaBalances(wallet.address)
        : getEvmBalances(wallet.chain, wallet.address, []);
    }),
  );

  const balances: PortfolioBalance[] = [];
  results.forEach((result, index) => {
    const wallet = slice[index];
    if (result.status === "fulfilled") {
      balances.push({ ...result.value, walletId: wallet.id, label: wallet.label, error: null });
    } else {
      balances.push(
        failedBalance(wallet, result.reason instanceof Error ? result.reason.message : "Balance read failed."),
      );
    }
  });
  return balances;
}

export const PORTFOLIO_NOTES = [
  "Balances are read directly from public RPC endpoints. EVM ERC-20 holdings require token addresses or an indexer and are not auto-discovered.",
  "USD values use live DexScreener prices; unpriced tokens are excluded from totals rather than guessed.",
  "PNL uses only confirmed trade records with average-cost lots: buys add notional plus fee to cost basis, sells release cost basis proportionally (partial closes supported), and realized PNL is net of fees. Sells without a prior tracked buy are excluded from PNL. External transfers, deposits, and withdrawals are not trade records and never enter cost basis; untracked incoming tokens show no entry or unrealized PNL.",
  "Today/7d/30d PNL are realized closes in the rolling window. All-time PNL adds current unrealized PNL on open lots matched against live wallet balances; unpriced holdings are excluded.",
];

export async function loadPortfolioSnapshot(
  store: CloudStore,
  userId: string,
  options: { resolveDecimals?: boolean; maxWallets?: number; tradeLimit?: number; includeFees?: boolean } = {},
): Promise<PortfolioSnapshot> {
  const { resolveDecimals = true, maxWallets = 6, tradeLimit = 500, includeFees = true } = options;
  const wallets = await store.listWallets(userId);
  const [balances, trades, fees] = await Promise.all([
    readWalletBalances(wallets, maxWallets),
    store.listTrades(userId, tradeLimit),
    includeFees ? store.listFees(userId, 100) : Promise.resolve([]),
  ]);

  const totalUsd = balances.reduce((sum, b) => sum + (b.totalUsd ?? 0), 0);
  const priced = balances.filter((b) => b.totalUsd != null).length;
  const feeUsdCents = fees
    .filter((f) => f.status !== "failed" && f.status !== "waived")
    .reduce((sum, f) => sum + BigInt(f.feeUsdCents), 0n);

  const uniqueTokens = new Map<string, { chain: string; address: string }>();
  if (resolveDecimals) {
    for (const trade of trades) {
      const key = tokenLedgerKey(trade.chain, trade.tokenAddress);
      if (!uniqueTokens.has(key) && uniqueTokens.size < 30) {
        uniqueTokens.set(key, { chain: trade.chain, address: trade.tokenAddress });
      }
    }
  }
  const decimalsMap: Record<string, number | null> = {};
  await Promise.all(
    [...uniqueTokens.entries()].map(async ([key, token]) => {
      try {
        decimalsMap[key] = await tokenDecimals(token.chain, token.address);
      } catch {
        decimalsMap[key] = null;
      }
    }),
  );

  const ledger = computeTradeLedger(trades, decimalsMap);
  const { metrics: pnl, positions } = buildPortfolioPnl(ledger, balances);

  return {
    wallets,
    balances,
    totalUsd: priced > 0 ? totalUsd : null,
    pricedWallets: priced,
    trades,
    fees,
    feeTotalCents: feeUsdCents.toString(),
    feeBps: 75,
    pnl,
    positions,
    tradeHistory: ledger.rows,
    openLots: ledger.openLots,
    pnlPeriods: {
      today: ledger.today,
      week: ledger.week,
      month: ledger.month,
      allTime: ledger.allTime,
    },
    decimalsMap,
    notes: PORTFOLIO_NOTES,
  };
}
