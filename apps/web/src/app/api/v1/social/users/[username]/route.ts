import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { cached } from "@/lib/cache";
import {
  computeTradeLedger,
  ledgerWinRate,
  sliceLedger,
  tokenLedgerKey,
  type PnlTradeRow,
} from "@/lib/pnl";
import { loadPortfolioSnapshot, PORTFOLIO_NOTES } from "@/lib/portfolio-service";
import { traderStats, viewCallouts } from "@/lib/social-service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ username: string }>;
}

const WINDOWS: { key: "24h" | "7d" | "30d"; ms: number }[] = [
  { key: "24h", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", ms: 30 * 24 * 60 * 60 * 1000 },
];

type PnlTradeRowSanitized = Omit<PnlTradeRow, "walletAddress"> & { walletAddress?: string };

const sanitizeTrade = (row: PnlTradeRow | null, includeWallet: boolean) => {
  if (!row) return null;
  const { walletAddress, ...rest } = row;
  return {
    tokenSymbol: rest.tokenSymbol,
    tokenAddress: rest.tokenAddress,
    chain: rest.chain,
    side: rest.side,
    realizedPnlUsd: rest.realizedPnlUsd,
    realizedPnlPct: rest.realizedPnlPct,
    notionalUsd: rest.notionalUsd,
    ...(includeWallet ? { walletAddress } : {}),
  };
};

type Snapshot = Awaited<ReturnType<typeof loadPortfolioSnapshot>>;

/**
 * Build the public, sanitized trading profile from the same ledger used by
 * Portfolio: realized PNL per rolling window from confirmed trades and
 * unrealized PNL from open lots matched to live balances. Wallet addresses
 * are included only when the trader opted into public wallets; positions and
 * trade history are only included when activity is visible.
 */
function buildProfilePerformance(snapshot: Snapshot, includeWallets: boolean) {
  const ledger = computeTradeLedger(snapshot.trades, snapshot.decimalsMap);
  const now = Date.now();
  const windowFor = (ms: number | null) => {
    const cutoff = ms == null ? null : now - ms;
    const slice = sliceLedger(ledger, cutoff);
    return {
      realizedPnlUsd: slice.realizedPnlUsd,
      realizedPnlPct: slice.realizedPnlPct,
      volumeUsd: slice.volumeUsd,
      tradeCount: slice.tradeCount,
      closedTrades: slice.closedTrades,
      winRate: ledgerWinRate(ledger, cutoff),
    };
  };

  const windows = {
    "24h": windowFor(WINDOWS[0].ms),
    "7d": windowFor(WINDOWS[1].ms),
    "30d": windowFor(WINDOWS[2].ms),
    all: {
      ...windowFor(null),
      unrealizedPnlUsd: snapshot.pnl.unrealizedPnlUsd,
      totalPnlUsd: snapshot.pnl.allTimePnlUsd,
    },
  };

  // Live balance aggregates per chain:token for open positions.
  const balanceByToken = new Map<
    string,
    {
      uiAmount: number;
      valueUsd: number | null;
      priceUsd: number | null;
      symbol: string | null;
      name: string | null;
      imageUrl: string | null;
    }
  >();
  for (const wallet of snapshot.balances) {
    if (wallet.error) continue;
    const tokens = [...(wallet.native ? [wallet.native] : []), ...wallet.tokens];
    for (const token of tokens) {
      if (token.uiAmount <= 0) continue;
      const key = tokenLedgerKey(wallet.chain, token.mint);
      const prev = balanceByToken.get(key);
      const nextValue =
        prev?.valueUsd != null && token.valueUsd != null
          ? prev.valueUsd + token.valueUsd
          : token.valueUsd ?? prev?.valueUsd ?? null;
      balanceByToken.set(key, {
        uiAmount: (prev?.uiAmount ?? 0) + token.uiAmount,
        valueUsd: nextValue,
        priceUsd: prev?.priceUsd ?? token.priceUsd,
        symbol: prev?.symbol ?? token.symbol,
        name: prev?.name ?? token.name,
        imageUrl: prev?.imageUrl ?? token.imageUrl,
      });
    }
  }

  const positions = ledger.openLots.map((lot) => {
    const key = tokenLedgerKey(lot.chain, lot.tokenAddress);
    const position = snapshot.positions[key];
    const live = balanceByToken.get(key);
    return {
      chain: lot.chain,
      tokenAddress: lot.tokenAddress,
      tokenSymbol: lot.tokenSymbol ?? live?.symbol ?? null,
      tokenName: live?.name ?? null,
      imageUrl: live?.imageUrl ?? null,
      quantity: lot.quantity,
      avgEntryUsd: lot.avgEntryUsd,
      costBasisUsd: lot.costBasisUsd,
      liveBalance: live?.uiAmount ?? null,
      livePriceUsd: live?.priceUsd ?? null,
      valueUsd: live?.valueUsd ?? null,
      unrealizedPnlUsd: position?.unrealizedPnlUsd ?? null,
      unrealizedPnlPct: position?.unrealizedPnlPct ?? null,
      firstBuyAt: lot.firstBuyAt,
    };
  });

  const tradeHistory: PnlTradeRowSanitized[] = [...ledger.rows]
    .reverse()
    .slice(0, 60)
    .map((row) => {
      if (includeWallets) return row;
      const { walletAddress: _wallet, ...rest } = row;
      void _wallet;
      return rest;
    });

  return {
    windows,
    totals: {
      realizedPnlUsd: snapshot.pnl.realizedPnlUsd,
      unrealizedPnlUsd: snapshot.pnl.unrealizedPnlUsd,
      allTimePnlUsd: snapshot.pnl.allTimePnlUsd,
      realizedPnlPct: snapshot.pnl.realizedPnlPct,
      volumeUsd: snapshot.pnl.volumeUsd,
      tradeCount: snapshot.pnl.tradeCount,
      buyCount: snapshot.pnl.buyCount,
      sellCount: snapshot.pnl.sellCount,
      totalFeesUsd: snapshot.pnl.totalFeesUsd,
      winRate: snapshot.pnl.winRate,
      closedTrades: snapshot.pnl.closedTrades,
      unmatchedSells: snapshot.pnl.unmatchedSells,
      portfolioValueUsd: snapshot.totalUsd,
      positionsCount: positions.length,
      bestTrade: sanitizeTrade(snapshot.pnl.bestTrade, includeWallets),
      worstTrade: sanitizeTrade(snapshot.pnl.worstTrade, includeWallets),
    },
    positions,
    tradeHistory,
    notes: PORTFOLIO_NOTES,
  };
}

export const GET = withApiContext<Context>(async (req, context, meta) => {
  await enforceRateLimit(`social:user:${clientIp(req)}`, 60, 60, meta);
  const { username } = await context.params;
  const viewer = await getSessionUser();
  const store = await getStore();
  const profile = await store.getProfileByUsername(username.toLowerCase());
  if (!profile) throw new ApiError(404, "not_found", "Trader not found.");
  const isSelf = viewer?.id === profile.id;
  if (!profile.publicProfile && !isSelf) {
    throw new ApiError(403, "private_profile", "This profile is private.");
  }

  const [callouts, isFollowing] = await Promise.all([
    store.listCallouts({ userId: profile.id, limit: 50 }),
    viewer && viewer.id !== profile.id ? store.isFollowing(viewer.id, profile.id) : Promise.resolve(false),
  ]);
  const views = await viewCallouts(store, callouts, viewer?.id ?? null);
  const stats = await traderStats(store, profile.id, views);

  // Trading activity privacy: the owner always sees their own data; others
  // only when the trader enabled public activity. Wallet addresses shown to
  // others only when publicWallets is on; the owner always sees their own.
  const canSeeActivity = isSelf || profile.publicActivity;
  const canSeeWallets = isSelf || profile.publicWallets;

  let pnl: ReturnType<typeof buildProfilePerformance> | null = null;
  let wallets: { chain: string; address: string }[] = [];
  if (canSeeActivity) {
    try {
      const loader = async () => {
        const snapshot = await loadPortfolioSnapshot(store, profile.id, {
          tradeLimit: 400,
          maxWallets: 4,
          includeFees: false,
          resolveDecimals: true,
        });
        return buildProfilePerformance(snapshot, canSeeWallets);
      };
      if (isSelf) {
        pnl = await loader();
      } else {
        const result = await cached(`profile-pnl:${profile.id}:${canSeeWallets ? 1 : 0}`, 30, loader, 120);
        pnl = result.value;
      }
    } catch {
      pnl = null;
    }
  }
  if (canSeeWallets) {
    const userWallets = await store.listWallets(profile.id).catch(() => []);
    wallets = userWallets.map((wallet) => ({ chain: wallet.chain, address: wallet.address }));
  }

  return json(
    {
      profile: {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        bio: profile.bio,
        role: profile.role,
        createdAt: profile.createdAt,
        publicProfile: profile.publicProfile,
        publicWallets: profile.publicWallets,
        publicActivity: profile.publicActivity,
      },
      stats,
      callouts: views,
      isFollowing,
      isSelf,
      activityVisible: canSeeActivity,
      walletsVisible: canSeeWallets,
      wallets,
      pnl,
    },
    meta,
  );
});
