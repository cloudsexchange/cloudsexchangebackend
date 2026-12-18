import type { TradeRecord } from "@/lib/db/types";

/**
 * Realized/unrealized PNL derived only from confirmed trade records and live
 * wallet balances. No deposits, transfers, or synthetic history are invented.
 *
 * Accounting rules:
 *  - Buys add their notional + fee to the token's average-cost lot (raw token
 *    units come from outputAmount, so token decimals are not required for USD
 *    cost basis).
 *  - Sells match against the average-cost lot. Partial closes release cost
 *    basis proportionally (soldUnits / heldUnits). Realized PNL = matched
 *    proceeds - released cost basis - sell fee. Buy fees already sit in the
 *    released cost basis, so realized PNL is net of fees.
 *  - Sells with no tracked prior buy are left unmatched and excluded from PNL;
 *    they are reported with a note instead of being counted as pure profit.
 *  - Windows (24h/7d/30d) sum realized closes by close time. All-time PNL adds
 *    unrealized PNL on open lots that still match live wallet balances.
 *  - External transfers, deposits, and withdrawals are not trade records, so
 *    they never enter cost basis. Untracked incoming tokens have unknown cost
 *    basis (entry/unrealized stay null) rather than a guessed price.
 */

export interface PnlTradeRow {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  side: "buy" | "sell";
  status: TradeRecord["status"];
  createdAt: string;
  txHash: string;
  walletAddress: string;
  notionalUsd: number | null;
  feeUsd: number;
  /** Human token amount when decimals could be resolved. */
  amount: number | null;
  /** Executed price for this trade (USD) when decimals could be resolved. */
  priceUsd: number | null;
  /** Average entry price for a matched sell, or the executed buy price. */
  entryPriceUsd: number | null;
  /** Executed price on a sell; null on buys. */
  exitPriceUsd: number | null;
  /** Cost basis released (sells) or added (buys), USD. */
  costBasisUsd: number | null;
  proceedsUsd: number | null;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  matched: boolean;
  note: string | null;
}

export interface OpenLot {
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  /** Remaining raw units (smallest denomination). */
  remainingUnits: number;
  decimals: number | null;
  /** Human token quantity when decimals are known. */
  quantity: number | null;
  costBasisUsd: number;
  avgEntryUsd: number | null;
  firstBuyAt: string;
  lastTradeAt: string;
}

export interface PeriodPnl {
  realizedPnlUsd: number;
  closedCostBasisUsd: number;
  realizedPnlPct: number | null;
  closedTrades: number;
}

export interface TradeLedger {
  rows: PnlTradeRow[];
  openLots: OpenLot[];
  summary: {
    tradeCount: number;
    buyCount: number;
    sellCount: number;
    buyVolumeUsd: number;
    sellVolumeUsd: number;
    volumeUsd: number;
    totalFeesUsd: number;
    realizedPnlUsd: number;
    realizedPnlPct: number | null;
    closedTrades: number;
    wins: number;
    losses: number;
    winRate: number | null;
    bestTrade: PnlTradeRow | null;
    worstTrade: PnlTradeRow | null;
    unmatchedSells: number;
  };
  today: PeriodPnl;
  week: PeriodPnl;
  month: PeriodPnl;
  allTime: PeriodPnl;
}

export interface PositionPnl {
  chain: string;
  tokenAddress: string;
  avgEntryUsd: number | null;
  costBasisUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  firstBuyAt: string | null;
  matchedLots: boolean;
}

export interface PortfolioPnlMetrics {
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  allTimePnlUsd: number;
  todayPnlUsd: number;
  weekPnlUsd: number;
  monthPnlUsd: number;
  volumeUsd: number;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  totalFeesUsd: number;
  winRate: number | null;
  closedTrades: number;
  bestTrade: PnlTradeRow | null;
  worstTrade: PnlTradeRow | null;
  realizedPnlPct: number | null;
  unmatchedSells: number;
  trackedOpenCostBasisUsd: number;
}

export const tokenLedgerKey = (chain: string, tokenAddress: string) =>
  `${chain}:${tokenAddress.toLowerCase()}`;

export function decimalsKey(chain: string, tokenAddress: string) {
  return tokenLedgerKey(chain, tokenAddress);
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

function rawAmount(value: string | null | undefined): number | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function feeOf(trade: TradeRecord): number {
  return trade.feeUsdCents ? Number(trade.feeUsdCents) / 100 : 0;
}

interface LotState {
  units: number;
  costBasisUsd: number;
  firstBuyAt: string;
  lastTradeAt: string;
  tokenSymbol: string | null;
}

function emptyPeriod(): PeriodPnl {
  return { realizedPnlUsd: 0, closedCostBasisUsd: 0, realizedPnlPct: null, closedTrades: 0 };
}

function finalizePeriod(acc: { realized: number; cost: number; count: number }): PeriodPnl {
  return {
    realizedPnlUsd: round2(acc.realized),
    closedCostBasisUsd: round2(acc.cost),
    realizedPnlPct: acc.cost > 0 ? round6((acc.realized / acc.cost) * 100) : null,
    closedTrades: acc.count,
  };
}

/**
 * @param trades confirmed/pending/failed trade records (newest-first or any order)
 * @param decimals optional map keyed by `${chain}:${address.toLowerCase()}`
 */
export function computeTradeLedger(
  trades: TradeRecord[],
  decimals?: Record<string, number | null>,
): TradeLedger {
  const ordered = [...trades].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id),
  );
  const lots = new Map<string, LotState>();
  const rows: PnlTradeRow[] = [];
  const now = Date.now();
  const todayStart = new Date(now);
  todayStart.setUTCHours(0, 0, 0, 0);
  const cutoffs = {
    today: todayStart.getTime(),
    week: now - 7 * 24 * 60 * 60 * 1000,
    month: now - 30 * 24 * 60 * 60 * 1000,
  };
  const periods = {
    today: { realized: 0, cost: 0, count: 0 },
    week: { realized: 0, cost: 0, count: 0 },
    month: { realized: 0, cost: 0, count: 0 },
    allTime: { realized: 0, cost: 0, count: 0 },
  };

  let tradeCount = 0;
  let buyCount = 0;
  let sellCount = 0;
  let buyVolumeUsd = 0;
  let sellVolumeUsd = 0;
  let totalFeesUsd = 0;
  let wins = 0;
  let losses = 0;
  let unmatchedSells = 0;
  let bestTrade: PnlTradeRow | null = null;
  let worstTrade: PnlTradeRow | null = null;

  for (const trade of ordered) {
    if (trade.status !== "confirmed") continue;
    tradeCount += 1;
    const key = tokenLedgerKey(trade.chain, trade.tokenAddress);
    const decimalsHint = decimals?.[key];
    const scale = decimalsHint != null && decimalsHint >= 0 ? 10 ** decimalsHint : null;
    const dec = decimalsHint ?? null;
    const notional = trade.notionalUsd != null && Number.isFinite(trade.notionalUsd) ? trade.notionalUsd : null;
    const fee = feeOf(trade);
    totalFeesUsd += fee;
    if (notional != null) {
      if (trade.side === "buy") buyVolumeUsd += notional;
      else sellVolumeUsd += notional;
    }

    let row: PnlTradeRow;

    if (trade.side === "buy") {
      buyCount += 1;
      const units = rawAmount(trade.outputAmount);
      const amount = units != null && scale != null ? units / scale : null;
      const priceUsd = amount != null && amount > 0 && notional != null ? notional / amount : null;
      let costBasisUsd: number | null = null;
      if (units != null && notional != null) {
        const lot = lots.get(key);
        const addedCost = notional + fee;
        if (lot) {
          lot.units += units;
          lot.costBasisUsd += addedCost;
          lot.lastTradeAt = trade.createdAt;
          if (!lot.tokenSymbol && trade.tokenSymbol) lot.tokenSymbol = trade.tokenSymbol;
        } else {
          lots.set(key, {
            units,
            costBasisUsd: addedCost,
            firstBuyAt: trade.createdAt,
            lastTradeAt: trade.createdAt,
            tokenSymbol: trade.tokenSymbol,
          });
        }
        costBasisUsd = round2(addedCost);
      }
      row = {
        id: trade.id,
        chain: trade.chain,
        tokenAddress: trade.tokenAddress,
        tokenSymbol: trade.tokenSymbol,
        side: "buy",
        status: trade.status,
        createdAt: trade.createdAt,
        txHash: trade.txHash,
        walletAddress: trade.walletAddress,
        notionalUsd: notional,
        feeUsd: round2(fee),
        amount: amount != null ? round6(amount) : null,
        priceUsd: priceUsd != null ? round6(priceUsd) : null,
        entryPriceUsd: priceUsd != null ? round6(priceUsd) : null,
        exitPriceUsd: null,
        costBasisUsd,
        proceedsUsd: null,
        realizedPnlUsd: null,
        realizedPnlPct: null,
        matched: units != null && notional != null,
        note: units != null && notional != null ? null : "Cost basis unavailable (missing token amount or USD notional).",
      };
    } else {
      sellCount += 1;
      const units = rawAmount(trade.inputAmount);
      const amount = units != null && scale != null ? units / scale : null;
      const exitPriceUsd = amount != null && amount > 0 && notional != null ? notional / amount : null;
      const lot = lots.get(key);
      let costBasisUsd: number | null = null;
      let proceedsUsd: number | null = null;
      let realized: number | null = null;
      let realizedPct: number | null = null;
      let entryPriceUsd: number | null = null;
      let matched = false;
      let note: string | null = null;

      if (units != null && notional != null && lot && lot.units > 0) {
        const soldUnits = Math.min(units, lot.units);
        const share = soldUnits / lot.units;
        const releasedCost = lot.costBasisUsd * share;
        const proceedsShare = units > 0 ? soldUnits / units : share;
        const matchedProceeds = notional * proceedsShare;
        const feeShare = fee * proceedsShare;
        realized = matchedProceeds - releasedCost - feeShare;
        realizedPct = releasedCost > 0 ? realized / releasedCost : null;
        costBasisUsd = releasedCost;
        proceedsUsd = matchedProceeds;
        if (amount != null && soldUnits > 0) {
          const humanSold = scale != null ? soldUnits / scale : null;
          entryPriceUsd = humanSold && humanSold > 0 ? releasedCost / humanSold : null;
        } else if (scale == null) {
          // Raw lot units are proportional; display price needs decimals.
          entryPriceUsd = null;
        }
        lot.units -= soldUnits;
        lot.costBasisUsd -= releasedCost;
        lot.lastTradeAt = trade.createdAt;
        if (lot.units <= 1e-9 || lot.costBasisUsd <= 1e-7) {
          lots.delete(key);
        }
        matched = true;
        if (realized > 0) wins += 1;
        if (realized < 0) losses += 1;
        if (units > soldUnits) {
          note = "Sell exceeded the tracked lot; only the matched portion is included in PNL.";
        }
      } else {
        unmatchedSells += 1;
        note = "No matched cost basis in tracked trade history; excluded from PNL.";
      }

      row = {
        id: trade.id,
        chain: trade.chain,
        tokenAddress: trade.tokenAddress,
        tokenSymbol: trade.tokenSymbol,
        side: "sell",
        status: trade.status,
        createdAt: trade.createdAt,
        txHash: trade.txHash,
        walletAddress: trade.walletAddress,
        notionalUsd: notional,
        feeUsd: round2(fee),
        amount: amount != null ? round6(amount) : null,
        priceUsd: exitPriceUsd != null ? round6(exitPriceUsd) : null,
        entryPriceUsd: entryPriceUsd != null ? round6(entryPriceUsd) : null,
        exitPriceUsd: exitPriceUsd != null ? round6(exitPriceUsd) : null,
        costBasisUsd: costBasisUsd != null ? round2(costBasisUsd) : null,
        proceedsUsd: proceedsUsd != null ? round2(proceedsUsd) : null,
        realizedPnlUsd: realized != null ? round2(realized) : null,
        realizedPnlPct: realizedPct != null ? round6(realizedPct * 100) : null,
        matched,
        note,
      };

      if (matched && realized != null && costBasisUsd != null) {
        periods.allTime.realized += realized;
        periods.allTime.cost += costBasisUsd;
        periods.allTime.count += 1;
        const at = new Date(trade.createdAt).getTime();
        if (at >= cutoffs.today) {
          periods.today.realized += realized;
          periods.today.cost += costBasisUsd;
          periods.today.count += 1;
        }
        if (at >= cutoffs.week) {
          periods.week.realized += realized;
          periods.week.cost += costBasisUsd;
          periods.week.count += 1;
        }
        if (at >= cutoffs.month) {
          periods.month.realized += realized;
          periods.month.cost += costBasisUsd;
          periods.month.count += 1;
        }
        if (!bestTrade || realized > (bestTrade.realizedPnlUsd ?? -Infinity)) bestTrade = row;
        if (!worstTrade || realized < (worstTrade.realizedPnlUsd ?? Infinity)) worstTrade = row;
      }
    }

    rows.push(row);
  }

  const openLots: OpenLot[] = [...lots.entries()].map(([key, lot]) => {
    const [chain, ...rest] = key.split(":");
    const tokenAddress = rest.join(":");
    const rawDec = decimals?.[key];
    const dec = rawDec != null && rawDec >= 0 ? rawDec : null;
    const quantity = dec != null ? lot.units / 10 ** dec : null;
    return {
      chain,
      tokenAddress,
      tokenSymbol: lot.tokenSymbol,
      remainingUnits: lot.units,
      decimals: dec,
      quantity: quantity != null ? round6(quantity) : null,
      costBasisUsd: round2(lot.costBasisUsd),
      avgEntryUsd: quantity && quantity > 0 ? round6(lot.costBasisUsd / quantity) : null,
      firstBuyAt: lot.firstBuyAt,
      lastTradeAt: lot.lastTradeAt,
    };
  });

  const closedTrades = periods.allTime.count;
  const decided = wins + losses;
  const allTime = finalizePeriod(periods.allTime);
  // Keep rows in the same display order as trade history (newest first).
  const displayRows = [...rows].reverse();

  return {
    rows: displayRows,
    openLots,
    summary: {
      tradeCount,
      buyCount,
      sellCount,
      buyVolumeUsd: round2(buyVolumeUsd),
      sellVolumeUsd: round2(sellVolumeUsd),
      volumeUsd: round2(buyVolumeUsd + sellVolumeUsd),
      totalFeesUsd: round2(totalFeesUsd),
      realizedPnlUsd: allTime.realizedPnlUsd,
      realizedPnlPct: allTime.realizedPnlPct,
      closedTrades,
      wins,
      losses,
      winRate: decided > 0 ? round6(wins / decided) : null,
      bestTrade,
      worstTrade,
      unmatchedSells,
    },
    today: finalizePeriod(periods.today),
    week: finalizePeriod(periods.week),
    month: finalizePeriod(periods.month),
    allTime,
  };
}

interface BalanceLike {
  chain: string;
  tokens: { mint: string; uiAmount: number; priceUsd: number | null; valueUsd: number | null; symbol: string | null; isNative?: boolean }[];
  native: { mint: string; uiAmount: number; priceUsd: number | null; valueUsd: number | null; symbol: string | null; isNative?: boolean } | null;
  error?: string | null;
}

/**
 * Apply live balances to open cost-basis lots for unrealized PNL and per-token
 * average entry. Only priced balances with a tracked buy lot receive an
 * unrealized figure; everything else returns null rather than a guess.
 */
export function applyBalances(
  ledger: TradeLedger,
  balances: BalanceLike[],
): { positions: Record<string, PositionPnl>; unrealizedPnlUsd: number; trackedOpenCostBasisUsd: number } {
  // Aggregate priced holdings per token across all wallets.
  const totals = new Map<string, { valueUsd: number; priced: boolean }>();
  for (const balance of balances) {
    if (balance.error) continue;
    const tokens = [...(balance.native ? [balance.native] : []), ...balance.tokens];
    for (const token of tokens) {
      if (token.uiAmount <= 0) continue;
      const key = tokenLedgerKey(balance.chain, token.mint);
      const prev = totals.get(key) ?? { valueUsd: 0, priced: true };
      if (token.valueUsd == null) prev.priced = false;
      else prev.valueUsd += token.valueUsd;
      totals.set(key, prev);
    }
  }

  const positions: Record<string, PositionPnl> = {};
  let unrealizedPnlUsd = 0;
  let trackedOpenCostBasisUsd = 0;

  for (const lot of ledger.openLots) {
    const key = tokenLedgerKey(lot.chain, lot.tokenAddress);
    const holding = totals.get(key);
    const position: PositionPnl = {
      chain: lot.chain,
      tokenAddress: lot.tokenAddress,
      avgEntryUsd: lot.avgEntryUsd,
      costBasisUsd: lot.costBasisUsd,
      unrealizedPnlUsd: null,
      unrealizedPnlPct: null,
      firstBuyAt: lot.firstBuyAt,
      matchedLots: true,
    };
    if (holding && holding.priced && holding.valueUsd > 0) {
      position.unrealizedPnlUsd = round2(holding.valueUsd - lot.costBasisUsd);
      position.unrealizedPnlPct =
        lot.costBasisUsd > 0 ? round6(((holding.valueUsd - lot.costBasisUsd) / lot.costBasisUsd) * 100) : null;
      unrealizedPnlUsd += position.unrealizedPnlUsd;
      trackedOpenCostBasisUsd += lot.costBasisUsd;
    } else if (lot.avgEntryUsd != null && lot.quantity != null && lot.quantity > 0 && lot.costBasisUsd > 0) {
      // Lot exists but no live balance matched (tokens may sit in a wallet that
      // is not linked). Keep cost basis tracked but do not invent unrealized.
      trackedOpenCostBasisUsd += lot.costBasisUsd;
    }
    positions[key] = position;
  }

  return {
    positions,
    unrealizedPnlUsd: round2(unrealizedPnlUsd),
    trackedOpenCostBasisUsd: round2(trackedOpenCostBasisUsd),
  };
}

export function buildPortfolioPnl(
  ledger: TradeLedger,
  balances: BalanceLike[],
): { metrics: PortfolioPnlMetrics; positions: Record<string, PositionPnl> } {
  const applied = applyBalances(ledger, balances);
  const summary = ledger.summary;
  return {
    metrics: {
      realizedPnlUsd: summary.realizedPnlUsd,
      unrealizedPnlUsd: applied.unrealizedPnlUsd,
      allTimePnlUsd: round2(summary.realizedPnlUsd + applied.unrealizedPnlUsd),
      todayPnlUsd: ledger.today.realizedPnlUsd,
      weekPnlUsd: ledger.week.realizedPnlUsd,
      monthPnlUsd: ledger.month.realizedPnlUsd,
      volumeUsd: summary.volumeUsd,
      tradeCount: summary.tradeCount,
      buyCount: summary.buyCount,
      sellCount: summary.sellCount,
      totalFeesUsd: summary.totalFeesUsd,
      winRate: summary.winRate,
      closedTrades: summary.closedTrades,
      bestTrade: summary.bestTrade,
      worstTrade: summary.worstTrade,
      realizedPnlPct: summary.realizedPnlPct,
      unmatchedSells: summary.unmatchedSells,
      trackedOpenCostBasisUsd: applied.trackedOpenCostBasisUsd,
    },
    positions: applied.positions,
  };
}

export interface TokenPeriodSlice {
  realizedPnlUsd: number;
  closedCostBasisUsd: number;
  realizedPnlPct: number | null;
  closedTrades: number;
  volumeUsd: number;
  tradeCount: number;
}

/**
 * Per-token slice of a ledger for a rolling window (used by leaderboard and
 * PNL cards). When cutoffMs is null the whole history is included.
 */
export function sliceLedger(ledger: TradeLedger, cutoffMs: number | null): TokenPeriodSlice {
  let realized = 0;
  let cost = 0;
  let closedTrades = 0;
  let volume = 0;
  let tradeCount = 0;
  for (const row of ledger.rows) {
    const at = new Date(row.createdAt).getTime();
    if (cutoffMs != null && at < cutoffMs) continue;
    tradeCount += 1;
    volume += row.notionalUsd ?? 0;
    if (row.side === "sell" && row.matched && row.realizedPnlUsd != null && row.costBasisUsd != null) {
      realized += row.realizedPnlUsd;
      cost += row.costBasisUsd;
      closedTrades += 1;
    }
  }
  return {
    realizedPnlUsd: round2(realized),
    closedCostBasisUsd: round2(cost),
    realizedPnlPct: cost > 0 ? round6((realized / cost) * 100) : null,
    closedTrades,
    volumeUsd: round2(volume),
    tradeCount,
  };
}

export function ledgerWinRate(ledger: TradeLedger, cutoffMs: number | null): number | null {
  let wins = 0;
  let losses = 0;
  for (const row of ledger.rows) {
    if (row.side !== "sell" || !row.matched || row.realizedPnlUsd == null) continue;
    const at = new Date(row.createdAt).getTime();
    if (cutoffMs != null && at < cutoffMs) continue;
    if (row.realizedPnlUsd > 0) wins += 1;
    else if (row.realizedPnlUsd < 0) losses += 1;
  }
  const decided = wins + losses;
  return decided > 0 ? round6(wins / decided) : null;
}
