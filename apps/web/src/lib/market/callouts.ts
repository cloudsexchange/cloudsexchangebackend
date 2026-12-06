import { cached } from "@/lib/cache";
import { dexLatestBoosts, dexLatestTokenProfiles, dexRecentTokenProfiles, dexTopBoosts } from "./dexscreener";

/**
 * External callouts / signals feed.
 *
 * Aggregates public DexScreener events — paid boosts, newly published token
 * profiles and recent profile updates (community takeovers) — into one
 * normalized feed. Every entry keeps its source platform and timestamp; we
 * never claim a social mention when only a profile or ad was detected.
 */

export type CalloutType =
  | "token_boosted"
  | "token_profile_created"
  | "token_profile_updated"
  | "community_takeover";

export interface MarketCallout {
  id: string;
  chain: string;
  tokenAddress: string;
  type: CalloutType;
  source: "dexscreener";
  sourceLabel: string;
  timestamp: string;
  url: string | null;
  detail: string | null;
}

const DEX_PROFILE_URL = "https://dexscreener.com";

function profileUrl(chain: string, address: string) {
  const chainId = chain === "solana" ? "solana" : chain;
  return `${DEX_PROFILE_URL}/${chainId}/${address}`;
}

export async function listCallouts(limit = 100): Promise<MarketCallout[]> {
  const result = await cached("market:callouts:v1", 45, async () => {
    const [latestBoosts, topBoosts, latestProfiles, recentProfiles] = await Promise.all([
      dexLatestBoosts(),
      dexTopBoosts(),
      dexLatestTokenProfiles(),
      dexRecentTokenProfiles(),
    ]);

    const seen = new Set<string>();
    const out: MarketCallout[] = [];
    const push = (c: MarketCallout) => {
      if (seen.has(c.id)) return;
      seen.add(c.id);
      out.push(c);
    };

    for (const boost of [...latestBoosts, ...topBoosts]) {
      push({
        id: `boost:${boost.chain}:${boost.tokenAddress}`,
        chain: boost.chain,
        tokenAddress: boost.tokenAddress,
        type: "token_boosted",
        source: "dexscreener",
        sourceLabel: "DexScreener Boost",
        timestamp: new Date().toISOString(),
        url: profileUrl(boost.chain, boost.tokenAddress),
        detail: boost.totalAmount != null ? `Boost total: ${boost.totalAmount}` : boost.amount != null ? `Boost amount: ${boost.amount}` : null,
      });
    }

    for (const profile of latestProfiles) {
      push({
        id: `profile:${profile.chain}:${profile.tokenAddress}`,
        chain: profile.chain,
        tokenAddress: profile.tokenAddress,
        type: "token_profile_created",
        source: "dexscreener",
        sourceLabel: "DexScreener Profile",
        timestamp: new Date().toISOString(),
        url: profileUrl(profile.chain, profile.tokenAddress),
        detail: profile.description?.slice(0, 140) ?? null,
      });
    }

    for (const profile of recentProfiles) {
      const isTakeover = /takeover|community/i.test(profile.description ?? "") || profile.links.some((l) => /twitter|x\.com|telegram/i.test(l.url));
      push({
        id: `update:${profile.chain}:${profile.tokenAddress}`,
        chain: profile.chain,
        tokenAddress: profile.tokenAddress,
        type: isTakeover ? "community_takeover" : "token_profile_updated",
        source: "dexscreener",
        sourceLabel: isTakeover ? "Community Takeover" : "DexScreener Update",
        timestamp: new Date().toISOString(),
        url: profileUrl(profile.chain, profile.tokenAddress),
        detail: profile.description?.slice(0, 140) ?? null,
      });
    }

    return out;
  }, 45);
  return result.value.slice(0, limit);
}
