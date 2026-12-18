import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { traderStats, viewCallouts } from "@/lib/social-service";

export const dynamic = "force-dynamic";

const WINDOWS: Record<string, number | null> = {
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  all: null,
};

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`leaderboard:${clientIp(req)}`, 60, 60, meta);
  const windowKey = req.nextUrl.searchParams.get("window") ?? "all";
  const sortKey = req.nextUrl.searchParams.get("sort") ?? "return";
  const windowMs = WINDOWS[windowKey] ?? null;
  const cutoff = windowMs == null ? null : Date.now() - windowMs;

  const store = await getStore();
  const viewer = await getSessionUser();

  const [profiles, allCallouts] = await Promise.all([
    store.listProfiles(500),
    store.listCallouts({ limit: 500, offset: 0 }),
  ]);

  const visible = profiles.filter((profile) => profile.publicProfile);
  const byUser = new Map<string, typeof allCallouts>();
  for (const callout of allCallouts) {
    if (cutoff != null && new Date(callout.createdAt).getTime() < cutoff) continue;
    const list = byUser.get(callout.userId) ?? [];
    list.push(callout);
    byUser.set(callout.userId, list);
  }

  const views = await viewCallouts(store, allCallouts, viewer?.id ?? null);
  const viewsByUser = new Map<string, typeof views>();
  for (const view of views) {
    if (cutoff != null && new Date(view.createdAt).getTime() < cutoff) continue;
    const list = viewsByUser.get(view.author.id) ?? [];
    list.push(view);
    viewsByUser.set(view.author.id, list);
  }

  const entries = await Promise.all(
    visible
      .filter((profile) => (byUser.get(profile.id)?.length ?? 0) > 0)
      .map(async (profile) => {
        const userViews = viewsByUser.get(profile.id) ?? [];
        const stats = await traderStats(store, profile.id, userViews);
        return {
          id: profile.id,
          username: profile.username,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          bio: profile.bio,
          callouts: stats.callouts,
          scored: stats.scored,
          winRate: stats.winRate,
          avgReturnBps: stats.avgReturnBps,
          bestReturnBps: stats.bestReturnBps,
          followers: stats.followers,
        };
      }),
  );

  entries.sort((a, b) => {
    if (sortKey === "winRate") {
      const aw = a.winRate ?? -1;
      const bw = b.winRate ?? -1;
      if (bw !== aw) return bw - aw;
      return (b.avgReturnBps ?? -Infinity) - (a.avgReturnBps ?? -Infinity);
    }
    if (sortKey === "followers") return b.followers - a.followers;
    if (sortKey === "callouts") return b.callouts - a.callouts;
    const ar = a.avgReturnBps ?? -Infinity;
    const br = b.avgReturnBps ?? -Infinity;
    if (br !== ar) return br - ar;
    return b.callouts - a.callouts;
  });

  return json(
    {
      entries: entries.slice(0, 100),
      window: windowKey,
      sort: sortKey,
      scope: `${entries.length} traders with scored public callouts`,
      note: "Rankings use live callout performance. Traders with no priced history are excluded from averages, not treated as winners.",
    },
    meta,
  );
});
