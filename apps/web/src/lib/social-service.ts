import {
  computeCalloutPerformance,
  type CalloutOutcome,
  type CalloutPerformance,
  type CalloutDirection,
} from "@clouds/core";
import type { CalloutRecord, ProfileRecord } from "@/lib/db/types";
import type { CloudStore } from "@/lib/db/types";
import { dexTokenPrices } from "@/lib/market/dexscreener";

export interface CalloutAuthor {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: ProfileRecord["role"];
}

export interface CalloutView {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  tokenName: string | null;
  direction: CalloutDirection;
  entryPriceUsd: number | null;
  marketCapUsdAtCallout: number | null;
  targetPriceUsd: number | null;
  stopPriceUsd: number | null;
  horizon: string | null;
  thesis: string;
  tags: string[];
  txHash: string | null;
  walletAddress: string | null;
  verification: CalloutRecord["verification"];
  visibility: CalloutRecord["visibility"];
  createdAt: string;
  closedAt: string | null;
  closedPriceUsd: number | null;
  edited: boolean;
  author: CalloutAuthor;
  likes: number;
  comments: number;
  liked: boolean;
  bookmarked: boolean;
  currentPriceUsd: number | null;
  currentMarketCapUsd: number | null;
  performance: CalloutPerformance;
  imageUrl: string | null;
}

const authorOf = (profile: ProfileRecord | null): CalloutAuthor =>
  profile
    ? {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        role: profile.role,
      }
    : { id: "unknown", username: "unknown", displayName: "Unknown trader", avatarUrl: null, role: "user" };

export async function viewCallouts(
  store: CloudStore,
  callouts: CalloutRecord[],
  viewerId: string | null,
): Promise<CalloutView[]> {
  if (callouts.length === 0) return [];
  const ids = callouts.map((c) => c.id);
  const authorIds = [...new Set(callouts.map((c) => c.userId))];

  const [profiles, likes, comments, liked, bookmarked, prices] = await Promise.all([
    Promise.all(authorIds.map((id) => store.getProfileById(id))),
    store.countLikes(ids),
    Promise.all(ids.map((id) => store.listComments(id, 1000))),
    viewerId ? store.listLikedByUser(viewerId, ids) : Promise.resolve([]),
    viewerId ? store.listBookmarks(viewerId) : Promise.resolve([]),
    dexTokenPrices([...new Set(callouts.map((c) => c.tokenAddress))]),
  ]);

  const profileMap = new Map<string, ProfileRecord | null>();
  authorIds.forEach((id, index) => profileMap.set(id, profiles[index]));
  const commentCounts = new Map<string, number>();
  callouts.forEach((callout, index) => commentCounts.set(callout.id, comments[index]?.length ?? 0));
  const likedSet = new Set(liked);
  const bookmarkedSet = new Set(bookmarked);

  return callouts.map((callout) => {
    const price = prices[callout.tokenAddress] ?? null;
    const currentPriceUsd = callout.closedPriceUsd ?? price?.priceUsd ?? null;
    const performance = computeCalloutPerformance({
      direction: callout.direction,
      entryPriceUsd: callout.entryPriceUsd,
      currentPriceUsd,
      highestPriceUsd: null,
      lowestPriceUsd: null,
      targetPriceUsd: callout.targetPriceUsd,
      stopPriceUsd: callout.stopPriceUsd,
      publishedAt: callout.createdAt,
      closedAt: callout.closedAt,
    });
    return {
      id: callout.id,
      chain: callout.chain,
      tokenAddress: callout.tokenAddress,
      tokenSymbol: callout.tokenSymbol,
      tokenName: callout.tokenName,
      direction: callout.direction,
      entryPriceUsd: callout.entryPriceUsd,
      marketCapUsdAtCallout: callout.marketCapUsdAtCallout,
      targetPriceUsd: callout.targetPriceUsd,
      stopPriceUsd: callout.stopPriceUsd,
      horizon: callout.horizon,
      thesis: callout.thesis,
      tags: callout.tags,
      txHash: callout.txHash,
      walletAddress: callout.walletAddress,
      verification: callout.verification,
      visibility: callout.visibility,
      createdAt: callout.createdAt,
      closedAt: callout.closedAt,
      closedPriceUsd: callout.closedPriceUsd,
      edited: callout.edited,
      author: authorOf(profileMap.get(callout.userId) ?? null),
      likes: likes[callout.id] ?? 0,
      comments: commentCounts.get(callout.id) ?? 0,
      liked: likedSet.has(callout.id),
      bookmarked: bookmarkedSet.has(callout.id),
      currentPriceUsd,
      currentMarketCapUsd: price?.marketCapUsd ?? null,
      performance,
      imageUrl: price?.imageUrl ?? null,
    };
  });
}

export interface TraderStats {
  callouts: number;
  scored: number;
  wins: number;
  winRate: number | null;
  avgReturnBps: number | null;
  bestReturnBps: number | null;
  followers: number;
  following: number;
  outcomes: Record<CalloutOutcome, number>;
}

export async function traderStats(store: CloudStore, userId: string, views: CalloutView[]): Promise<TraderStats> {
  const [count, counts] = await Promise.all([store.countCallouts(userId), store.followCounts(userId)]);
  const outcomes: Record<CalloutOutcome, number> = {
    not_applicable: 0,
    awaiting_price: 0,
    active: 0,
    target_reached: 0,
    stop_reached: 0,
    both_levels_touched: 0,
    closed: 0,
  };
  let scored = 0;
  let wins = 0;
  let sum = 0;
  let counted = 0;
  let best: number | null = null;
  for (const view of views) {
    outcomes[view.performance.outcome] += 1;
    if (view.performance.outcome === "target_reached" || view.performance.outcome === "stop_reached" || view.performance.outcome === "closed") {
      scored += 1;
      if (view.performance.outcome === "target_reached") wins += 1;
    }
    if (view.performance.returnBps != null) {
      sum += view.performance.returnBps;
      counted += 1;
      if (best == null || view.performance.returnBps > best) best = view.performance.returnBps;
    }
  }
  return {
    callouts: count,
    scored,
    wins,
    winRate: scored > 0 ? wins / scored : null,
    avgReturnBps: counted > 0 ? Math.round(sum / counted) : null,
    bestReturnBps: best,
    followers: counts.followers,
    following: counts.following,
    outcomes,
  };
}
