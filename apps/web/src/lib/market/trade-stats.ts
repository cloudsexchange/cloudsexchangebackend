import type { MarketTrade } from "./types";

/**
 * Pure aggregations over the real trade feed for the token terminal's
 * Top Traders / Early Buyers tabs. Everything here is derived strictly from
 * trades returned by the market API + live SSE prints — no fabrication.
 */

export interface TraderStat {
  wallet: string;
  buys: number;
  sells: number;
  volumeUsd: number;
  /** USD bought minus USD sold (positive = net buyer). */
  netUsd: number;
  firstSeen: string;
  lastSeen: string;
}

export function topTraders(trades: MarketTrade[], limit = 20): TraderStat[] {
  const byWallet = new Map<string, TraderStat>();
  for (const trade of trades) {
    if (!trade.wallet) continue;
    const wallet = trade.wallet;
    const volume = trade.volumeUsd != null && Number.isFinite(trade.volumeUsd) ? trade.volumeUsd : 0;
    const existing = byWallet.get(wallet);
    if (existing) {
      if (trade.side === "buy") existing.buys += 1;
      else existing.sells += 1;
      existing.volumeUsd += volume;
      existing.netUsd += trade.side === "buy" ? volume : -volume;
      if (trade.timestamp < existing.firstSeen) existing.firstSeen = trade.timestamp;
      if (trade.timestamp > existing.lastSeen) existing.lastSeen = trade.timestamp;
    } else {
      byWallet.set(wallet, {
        wallet,
        buys: trade.side === "buy" ? 1 : 0,
        sells: trade.side === "buy" ? 0 : 1,
        volumeUsd: volume,
        netUsd: trade.side === "buy" ? volume : -volume,
        firstSeen: trade.timestamp,
        lastSeen: trade.timestamp,
      });
    }
  }
  return [...byWallet.values()]
    .sort((a, b) => b.volumeUsd - a.volumeUsd)
    .slice(0, limit);
}

export interface EarlyBuyer {
  wallet: string;
  /** ISO timestamp of the wallet's first observed buy. */
  firstBuyAt: string;
  buys: number;
  volumeUsd: number;
}

/**
 * Wallets ordered by their earliest observed buy within the loaded trade
 * history. This is "early" relative to the visible window only — callers
 * must label it accordingly.
 */
export function earlyBuyers(trades: MarketTrade[], limit = 20): EarlyBuyer[] {
  const firstBuy = new Map<string, { at: string; count: number; volumeUsd: number }>();
  for (const trade of trades) {
    if (trade.side !== "buy" || !trade.wallet) continue;
    const volume = trade.volumeUsd != null && Number.isFinite(trade.volumeUsd) ? trade.volumeUsd : 0;
    const existing = firstBuy.get(trade.wallet);
    if (existing) {
      existing.count += 1;
      existing.volumeUsd += volume;
      if (trade.timestamp < existing.at) existing.at = trade.timestamp;
    } else {
      firstBuy.set(trade.wallet, { at: trade.timestamp, count: 1, volumeUsd: volume });
    }
  }
  return [...firstBuy.entries()]
    .map(([wallet, s]) => ({ wallet, firstBuyAt: s.at, buys: s.count, volumeUsd: s.volumeUsd }))
    .sort((a, b) => a.firstBuyAt.localeCompare(b.firstBuyAt))
    .slice(0, limit);
}
