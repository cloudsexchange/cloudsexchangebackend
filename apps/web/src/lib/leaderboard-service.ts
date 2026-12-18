import { cacheGet, cacheSet } from "@/lib/cache";
import type { CloudStore, ProfileRecord } from "@/lib/db/types";
import { computeTradeLedger, ledgerWinRate, sliceLedger } from "@/lib/pnl";
import { traderStats, viewCallouts, type CalloutView } from "@/lib/social-service";

export const LEADERBOARD_WINDOWS: Record<string, number | null> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  all: null,
};

export const LEADERBOARD_SORTS = ["pnl", "pnlPct", "volume", "winRate", "return", "followers", "callouts"] as const;

export const LEADERBOARD_ACCOUNTING = [
  "Realized PNL is computed from confirmed trade records with average-cost lots: buys add notional plus fee to cost basis; sells release cost basis proportionally (partial closes supported) and realized PNL is net of fees.",
  "Sells without a prior tracked buy on the same chain are unmatched and excluded from PNL rather than counted as profit. External transfers, deposits, and withdrawals are not trades and never enter cost basis.",
  "Unrealized PNL is excluded from the leaderboard ranking because it requires reading each trader's live wallet balances; it is shown on trader profiles and Portfolio where balances are verified. All-time leaderboard PNL is realized PNL across all confirmed trades.",
  "Volume is the sum of confirmed trade notional in the selected chain and window. Trades counts confirmed trades. Win rate is the share of matched closes with positive net PNL. Callout performance is scored separately from live pool prices.",
];

export interface LeaderboardEntry {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  pnlUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: null;
  pnlPct: number | null;
  volumeUsd: number;
  tradeCount: number;
  winRate: number | null;
  closedTrades: number;
  callouts: number;
  scored: number;
  calloutWinRate: number | null;
  avgReturnBps: number | null;
  bestReturnBps: number | null;
  followers: number;
}

export interface LeaderboardPayload {
  entries: LeaderboardEntry[];
  scope: string;
  note: string;
  accounting: string[];
}

export interface LeaderboardOptions {
  windowKey: string;
  sortKey: string;
  chainFilter: string;
  viewerId?: string | null;
}

export function leaderboardCacheKey(windowKey: string, sortKey: string, chainFilter: string) {
  return `leaderboard:v3:${windowKey}:${sortKey}:${chainFilter}`;
}

const normalizeWindow = (value: string) => (value in LEADERBOARD_WINDOWS ? value : "all");
const normalizeSort = (value: string) =>
  (LEADERBOARD_SORTS as readonly string[]).includes(value) ? value : "pnl";

const sortEntries = (entries: LeaderboardEntry[], sortKey: string): LeaderboardEntry[] => {
  const tieBreak = (a: LeaderboardEntry, b: LeaderboardEntry) =>
    b.pnlUsd - a.pnlUsd || b.volumeUsd - a.volumeUsd || b.tradeCount - a.tradeCount || a.username.localeCompare(b.username);
  return entries.sort((a, b) => {
    let diff = 0;
    switch (sortKey) {
      case "pnlPct":
        diff = (b.pnlPct ?? -Infinity) - (a.pnlPct ?? -Infinity);
        break;
      case "volume":
        diff = b.volumeUsd - a.volumeUsd;
        break;
      case "winRate":
        diff = (b.winRate ?? -1) - (a.winRate ?? -1);
        break;
      case "return":
        diff = (b.avgReturnBps ?? -Infinity) - (a.avgReturnBps ?? -Infinity);
        break;
      case "followers":
        diff = b.followers - a.followers;
        break;
      case "callouts":
        diff = b.callouts - a.callouts;
        break;
      case "pnl":
      default:
        diff = b.pnlUsd - a.pnlUsd;
        break;
    }
    if (!Number.isFinite(diff) || diff === 0) return tieBreak(a, b);
    return diff;
  });
};

/**
 * Compute the leaderboard from stored callouts and confirmed trade records.
 * Cached for 60 seconds by the route and the worker warm job.
 */
export async function computeLeaderboard(
  store: CloudStore,
  options: LeaderboardOptions,
): Promise<{ payload: LeaderboardPayload; windowKey: string; sortKey: string; chainFilter: string }> {
  const windowKey = normalizeWindow(options.windowKey);
  const sortKey = normalizeSort(options.sortKey);
  const chainFilter = options.chainFilter || "all";
  const windowMs = LEADERBOARD_WINDOWS[windowKey] ?? null;
  const cutoff = windowMs == null ? null : Date.now() - windowMs;

  const [profiles, allCallouts] = await Promise.all([
    store.listProfiles(500),
    store.listCallouts({
      chain: chainFilter !== "all" ? chainFilter : undefined,
      limit: 500,
      offset: 0,
    }),
  ]);
  const byId = new Map<string, ProfileRecord>();
  for (const profile of profiles) byId.set(profile.id, profile);

  const views = await viewCallouts(store, allCallouts, options.viewerId ?? null);
  const viewsByUser = new Map<string, CalloutView[]>();
  for (const view of views) {
    if (cutoff != null && new Date(view.createdAt).getTime() < cutoff) continue;
    const list = viewsByUser.get(view.author.id) ?? [];
    list.push(view);
    viewsByUser.set(view.author.id, list);
  }

  // Candidates: public traders with recent callouts first, then other public
  // accounts that have linked wallets (and therefore possibly trade history).
  const MAX_CANDIDATES = 80;
  const candidateIds: string[] = [];
  const seen = new Set<string>();
  for (const id of viewsByUser.keys()) {
    const profile = byId.get(id);
    if (!profile?.publicProfile || seen.has(id)) continue;
    seen.add(id);
    candidateIds.push(id);
    if (candidateIds.length >= MAX_CANDIDATES) break;
  }
  if (candidateIds.length < MAX_CANDIDATES) {
    const walletUserIds = await store.listWalletUserIds(MAX_CANDIDATES * 2).catch(() => [] as string[]);
    for (const id of walletUserIds) {
      if (seen.has(id)) continue;
      const profile = byId.get(id);
      if (!profile?.publicProfile) continue;
      seen.add(id);
      candidateIds.push(id);
      if (candidateIds.length >= MAX_CANDIDATES) break;
    }
  }

  const chainScopedCallouts = (userId: string) =>
    (viewsByUser.get(userId) ?? []).filter(
      (view) => chainFilter === "all" || view.chain === chainFilter,
    );

  const entries = (
    await Promise.all(
      candidateIds.map(async (userId): Promise<LeaderboardEntry | null> => {
        const profile = byId.get(userId);
        if (!profile) return null;
        const userCalloutViews = chainScopedCallouts(userId);
        const [trades, stats] = await Promise.all([
          store.listTrades(userId, 500).catch(() => []),
          traderStats(store, userId, userCalloutViews),
        ]);
        const confirmed = trades.filter((trade) => {
          if (trade.status !== "confirmed") return false;
          if (chainFilter !== "all" && trade.chain !== chainFilter) return false;
          return true;
        });
        // Ledger needs all confirmed trades so windowed sells keep their cost
        // basis; the window slice is applied after lot matching.
        const ledger = computeTradeLedger(confirmed, {});
        const slice = sliceLedger(ledger, cutoff);
        const winRate = ledgerWinRate(ledger, cutoff);
        if (slice.tradeCount === 0 && userCalloutViews.length === 0) return null;
        return {
          id: profile.id,
          username: profile.username,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          bio: profile.bio,
          pnlUsd: slice.realizedPnlUsd,
          realizedPnlUsd: slice.realizedPnlUsd,
          unrealizedPnlUsd: null,
          pnlPct: slice.realizedPnlPct,
          volumeUsd: slice.volumeUsd,
          tradeCount: slice.tradeCount,
          winRate,
          closedTrades: slice.closedTrades,
          callouts: userCalloutViews.length > 0 ? stats.callouts : 0,
          scored: stats.scored,
          calloutWinRate: stats.winRate,
          avgReturnBps: stats.avgReturnBps,
          bestReturnBps: stats.bestReturnBps,
          followers: stats.followers,
        };
      }),
    )
  ).filter((entry): entry is LeaderboardEntry => entry !== null);

  sortEntries(entries, sortKey);
  const top = entries.slice(0, 100);
  const payload: LeaderboardPayload = {
    entries: top,
    scope: `${top.length} public trader${top.length === 1 ? "" : "s"} · ${chainFilter === "all" ? "all chains" : chainFilter} · ${windowKey === "all" ? "all-time" : windowKey}`,
    note: "Ranks by realized net PNL from confirmed trades with fees and partial closes accounted for. Transfers, deposits, and withdrawals are excluded. Cached for 60s.",
    accounting: LEADERBOARD_ACCOUNTING,
  };
  return { payload, windowKey, sortKey, chainFilter };
}

export async function getCachedLeaderboard(store: CloudStore, options: LeaderboardOptions) {
  const windowKey = normalizeWindow(options.windowKey);
  const sortKey = normalizeSort(options.sortKey);
  const chainFilter = options.chainFilter || "all";
  const key = leaderboardCacheKey(windowKey, sortKey, chainFilter);
  if (!options.viewerId) {
    const cached = await cacheGet<LeaderboardPayload>(key);
    if (cached) {
      return { payload: cached, windowKey, sortKey, chainFilter, cached: true as const };
    }
  }
  const result = await computeLeaderboard(store, { ...options, windowKey, sortKey, chainFilter });
  await cacheSet(key, result.payload, 60);
  return { ...result, cached: false as const };
}

const LEADERBOARD_WARM_COMBOS: { windowKey: string; sortKey: string }[] = [
  { windowKey: "24h", sortKey: "pnl" },
  { windowKey: "7d", sortKey: "pnl" },
  { windowKey: "30d", sortKey: "pnl" },
  { windowKey: "all", sortKey: "pnl" },
  { windowKey: "all", sortKey: "volume" },
];

/**
 * Background cache warm: only computes combinations whose shared cache entry
 * is missing, so repeated worker ticks do not re-scan trade history.
 */
export async function warmLeaderboardCache(store: CloudStore) {
  const result = { checked: 0, warmed: 0, skipped: 0, failures: [] as string[] };
  for (const combo of LEADERBOARD_WARM_COMBOS) {
    result.checked += 1;
    const key = leaderboardCacheKey(combo.windowKey, combo.sortKey, "all");
    try {
      const existing = await cacheGet<LeaderboardPayload>(key);
      if (existing) {
        result.skipped += 1;
        continue;
      }
      await getCachedLeaderboard(store, {
        windowKey: combo.windowKey,
        sortKey: combo.sortKey,
        chainFilter: "all",
      });
      result.warmed += 1;
    } catch (error) {
      result.failures.push(
        `${combo.windowKey}/${combo.sortKey}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }
  return result;
}
