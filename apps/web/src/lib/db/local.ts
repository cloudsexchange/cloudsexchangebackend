import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AuditRecord,
  BookmarkRecord,
  CalloutRecord,
  CloudStore,
  CommentRecord,
  CopyEventRecord,
  CopyStrategyRecord,
  FeeRecord,
  FollowRecord,
  LikeRecord,
  NotificationRecord,
  OrderRecord,
  ProfileRecord,
  ReferralAttributionRecord,
  ReferralCodeRecord,
  ReferralProgram,
  FeeRateRecord,
  TradeExecutionRecord,
  TradingFeeRecord,
  TreasuryTransferRecord,
  TreasuryWalletRecord,
  ReferralRewardRecord,
  ReportRecord,
  StoreShape,
  TradeRecord,
  WalletRecord,
  WatchRecord,
  WatchlistListRecord,
  WatchAlertRecord,
  WatchAlertEventRecord,
  PnlCardRecord,
  TrackerRecord,
  TrackerEventRecord,
  PortfolioSnapshotRecord,
} from "./types";

const DATA_DIR = process.env.LOCAL_DATA_DIR ?? path.join(process.cwd(), ".data");
const FILE = path.join(DATA_DIR, "store.json");

const now = () => new Date().toISOString();

function emptyStore(): StoreShape {
  return {
    version: 1,
    profiles: [],
    callouts: [],
    comments: [],
    follows: [],
    likes: [],
    bookmarks: [],
    watches: [],
    watchlistLists: [],
    watchAlerts: [],
    watchAlertEvents: [],
    pnlCards: [],
    trackers: [],
    trackerEvents: [],
    portfolioSnapshots: [],
    wallets: [],
    orders: [],
    copyStrategies: [],
    copyEvents: [],
    notifications: [],
    referralCodes: [],
    referralAttributions: [],
    referralRewards: [],
    referralProgram: {
      rewardBps: 2000,
      durationDays: 365,
      minFeeUsdCents: "0",
      payoutThresholdCents: "5000",
      updatedAt: now(),
    },
    trades: [],
    fees: [],
    treasuryWallets: [],
    feeRates: [],
    tradeExecutions: [],
    tradingFees: [],
    treasuryTransfers: [],
    reports: [],
    audit: [],
  };
}

/**
 * File-backed store used only when Supabase is not configured (local
 * development / preview). Production converges on Supabase via the same
 * interface. Writes are serialized and atomic to avoid torn JSON.
 */
export class LocalStore implements CloudStore {
  readonly mode = "local" as const;
  private data: StoreShape | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private async load(): Promise<StoreShape> {
    if (this.data) return this.data;
    try {
      const raw = await fs.readFile(FILE, "utf8");
      const parsed = JSON.parse(raw) as StoreShape;
      this.data = { ...emptyStore(), ...parsed };
    } catch {
      this.data = emptyStore();
      await this.persist();
    }
    return this.data;
  }

  private async persist(): Promise<void> {
    if (!this.data) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.data, null, 2), "utf8");
    await fs.rename(tmp, FILE);
  }

  private async read<T>(fn: (d: StoreShape) => T): Promise<T> {
    const data = await this.load();
    return fn(data);
  }

  private mutate<T>(fn: (d: StoreShape) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const result = fn(data);
      await this.persist();
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async getProfileById(id: string) {
    return this.read((d) => d.profiles.find((p) => p.id === id) ?? null);
  }
  async getProfileByUsername(username: string) {
    const u = username.toLowerCase();
    return this.read((d) => d.profiles.find((p) => p.username === u) ?? null);
  }
  async getProfileByEmail(email: string) {
    const e = email.toLowerCase();
    return this.read((d) => d.profiles.find((p) => p.email?.toLowerCase() === e) ?? null);
  }

  async getProfileByPrivyDid(privyDid: string) {
    return this.read((d) => d.profiles.find((p) => p.settings?.privyDid === privyDid) ?? null);
  }

  async createProfile(input: {
    id?: string;
    username: string;
    displayName: string;
    email?: string | null;
    avatarUrl?: string | null;
    authMode: "supabase" | "local";
    role?: "user" | "admin" | "moderator";
    settings?: Record<string, unknown>;
  }): Promise<ProfileRecord> {
    return this.mutate((d) => {
      const username = input.username.toLowerCase();
      if (d.profiles.some((p) => p.username === username)) {
        throw new Error("That username is already taken.");
      }
      const profile: ProfileRecord = {
        id: input.id ?? randomUUID(),
        email: input.email ?? null,
        username,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl ?? null,
        bio: null,
        role: input.role ?? "user",
        authMode: input.authMode,
        publicProfile: true,
        publicWallets: false,
        publicActivity: true,
        settings: input.settings ?? {},
        notificationPreferences: {},
        createdAt: now(),
        updatedAt: now(),
      };
      d.profiles.push(profile);
      return profile;
    });
  }

  async updateProfile(id: string, patch: Partial<ProfileRecord>) {
    return this.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      if (!p) throw new Error("Profile not found.");
      Object.assign(p, patch, { id: p.id, updatedAt: now() });
      return p;
    });
  }

  async deleteAccount(userId: string) {
    await this.mutate((d) => {
      d.profiles = d.profiles.filter((p) => p.id !== userId);
      d.callouts = d.callouts.filter((c) => c.userId !== userId);
      d.comments = d.comments.filter((c) => c.userId !== userId);
      d.follows = d.follows.filter((f) => f.followerId !== userId && f.followingId !== userId);
      d.likes = d.likes.filter((l) => l.userId !== userId);
      d.bookmarks = d.bookmarks.filter((b) => b.userId !== userId);
      d.watches = d.watches.filter((w) => w.userId !== userId);
      d.wallets = d.wallets.filter((w) => w.userId !== userId);
      d.orders = d.orders.filter((o) => o.userId !== userId);
      d.copyStrategies = d.copyStrategies.filter((s) => s.userId !== userId);
      d.copyEvents = d.copyEvents.filter((e) => e.userId !== userId);
      d.notifications = d.notifications.filter((n) => n.userId !== userId);
      d.referralCodes = d.referralCodes.filter((c) => c.userId !== userId);
      d.referralAttributions = d.referralAttributions.filter(
        (a) => a.referrerId !== userId && a.referredUserId !== userId,
      );
      d.referralRewards = d.referralRewards.filter((r) => r.referrerId !== userId);
      d.trades = d.trades.filter((t) => t.userId !== userId);
      d.fees = d.fees.filter((f) => f.userId !== userId);
      d.tradeExecutions = d.tradeExecutions.filter((t) => t.userId !== userId);
      d.tradingFees = d.tradingFees.filter((t) => t.userId !== userId);
      d.reports = d.reports.filter((r) => r.reporterId !== userId);
      d.audit = d.audit.map((a) => (a.actorId === userId ? { ...a, actorId: null } : a));
    });
  }

  async listPublicProfiles(limit: number) {
    return this.read((d) =>
      [...d.profiles]
        .filter((p) => p.publicProfile)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async listProfiles(limit: number) {
    return this.read((d) =>
      [...d.profiles].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    );
  }

  async counts() {
    return this.read((d) => ({
      profiles: d.profiles.length,
      callouts: d.callouts.length,
      trades: d.trades.length,
      fees: d.fees.length,
      orders: d.orders.length,
      strategies: d.copyStrategies.length,
      reports: d.reports.length,
    }));
  }

  async createCallout(input: Omit<CalloutRecord, "id" | "createdAt" | "updatedAt" | "edited">) {
    return this.mutate((d) => {
      const record: CalloutRecord = {
        ...input,
        id: randomUUID(),
        createdAt: now(),
        updatedAt: now(),
        edited: false,
      };
      d.callouts.unshift(record);
      return record;
    });
  }

  async getCallout(id: string) {
    return this.read((d) => d.callouts.find((c) => c.id === id) ?? null);
  }

  async listCallouts(opts: {
    userId?: string;
    followingOf?: string;
    chain?: string;
    tokenAddress?: string;
    username?: string;
    limit: number;
    offset?: number;
    direction?: "bullish" | "bearish" | "informational";
  }) {
    return this.read((d) => {
      let list = [...d.callouts];
      if (opts.userId) list = list.filter((c) => c.userId === opts.userId);
      if (opts.username) {
        const profile = d.profiles.find((p) => p.username === opts.username?.toLowerCase());
        list = list.filter((c) => c.userId === profile?.id);
      }
      if (opts.followingOf) {
        const ids = new Set(d.follows.filter((f) => f.followerId === opts.followingOf).map((f) => f.followingId));
        list = list.filter((c) => ids.has(c.userId) || c.userId === opts.followingOf);
      }
      if (opts.chain) list = list.filter((c) => c.chain === opts.chain);
      if (opts.tokenAddress) {
        list = list.filter((c) => c.tokenAddress.toLowerCase() === opts.tokenAddress!.toLowerCase());
      }
      if (opts.direction) list = list.filter((c) => c.direction === opts.direction);
      const offset = opts.offset ?? 0;
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + opts.limit);
    });
  }

  async countCallouts(userId: string) {
    return this.read((d) => d.callouts.filter((c) => c.userId === userId).length);
  }

  async updateCallout(id: string, patch: Partial<CalloutRecord>) {
    return this.mutate((d) => {
      const c = d.callouts.find((x) => x.id === id);
      if (!c) return null;
      Object.assign(c, patch, { id: c.id, userId: c.userId, updatedAt: now() });
      return c;
    });
  }

  async toggleLike(userId: string, calloutId: string) {
    return this.mutate((d) => {
      const idx = d.likes.findIndex((l) => l.userId === userId && l.calloutId === calloutId);
      if (idx >= 0) {
        d.likes.splice(idx, 1);
        return false;
      }
      d.likes.push({ userId, calloutId, createdAt: now() });
      return true;
    });
  }

  async listLikedByUser(userId: string, calloutIds: string[]) {
    return this.read((d) => {
      const set = new Set(calloutIds);
      return d.likes.filter((l) => l.userId === userId && set.has(l.calloutId)).map((l) => l.calloutId);
    });
  }

  async countLikes(calloutIds: string[]) {
    return this.read((d) => {
      const counts: Record<string, number> = {};
      for (const id of calloutIds) counts[id] = 0;
      for (const like of d.likes) {
        if (like.calloutId in counts) counts[like.calloutId] += 1;
      }
      return counts;
    });
  }

  async addComment(input: Omit<CommentRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const record: CommentRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.comments.push(record);
      return record;
    });
  }

  async listComments(calloutId: string, limit: number) {
    return this.read((d) =>
      d.comments
        .filter((c) => c.calloutId === calloutId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit),
    );
  }

  async toggleFollow(followerId: string, followingId: string) {
    return this.mutate((d) => {
      const idx = d.follows.findIndex((f) => f.followerId === followerId && f.followingId === followingId);
      if (idx >= 0) {
        d.follows.splice(idx, 1);
        return false;
      }
      d.follows.push({ followerId, followingId, createdAt: now() });
      return true;
    });
  }

  async isFollowing(followerId: string, followingId: string) {
    return this.read((d) => d.follows.some((f) => f.followerId === followerId && f.followingId === followingId));
  }

  async listFollowing(followerId: string) {
    return this.read((d) => d.follows.filter((f) => f.followerId === followerId).map((f) => f.followingId));
  }

  async listFollowers(userId: string) {
    return this.read((d) => d.follows.filter((f) => f.followingId === userId).map((f) => f.followerId));
  }

  async followCounts(userId: string) {
    return this.read((d) => ({
      followers: d.follows.filter((f) => f.followingId === userId).length,
      following: d.follows.filter((f) => f.followerId === userId).length,
    }));
  }

  async toggleBookmark(userId: string, calloutId: string) {
    return this.mutate((d) => {
      const idx = d.bookmarks.findIndex((b) => b.userId === userId && b.calloutId === calloutId);
      if (idx >= 0) {
        d.bookmarks.splice(idx, 1);
        return false;
      }
      d.bookmarks.push({ userId, calloutId, createdAt: now() });
      return true;
    });
  }

  async listBookmarks(userId: string) {
    return this.read((d) => d.bookmarks.filter((b) => b.userId === userId).map((b) => b.calloutId));
  }

  async listWatches(userId: string) {
    return this.read((d) =>
      d.watches
        .filter((w) => w.userId === userId)
        .sort(
          (a, b) =>
            (a.position ?? 0) - (b.position ?? 0) ||
            b.createdAt.localeCompare(a.createdAt),
        ),
    );
  }

  async getWatch(id: string) {
    return this.read((d) => d.watches.find((w) => w.id === id) ?? null);
  }

  async addWatch(input: Omit<WatchRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.watches.find(
        (w) =>
          w.userId === input.userId &&
          w.chain === input.chain &&
          w.tokenAddress.toLowerCase() === input.tokenAddress.toLowerCase(),
      );
      if (existing) {
        if (input.listId !== undefined || input.position !== undefined) {
          if (input.listId !== undefined) existing.listId = input.listId;
          if (input.position !== undefined) existing.position = input.position;
        }
        return existing;
      }
      const record: WatchRecord = {
        ...input,
        listId: input.listId ?? null,
        position: input.position ?? 0,
        id: randomUUID(),
        createdAt: now(),
      };
      d.watches.unshift(record);
      return record;
    });
  }

  async updateWatch(
    userId: string,
    id: string,
    patch: Partial<Pick<WatchRecord, "note" | "listId" | "position" | "symbol" | "name">>,
  ) {
    return this.mutate((d) => {
      const w = d.watches.find((x) => x.userId === userId && x.id === id);
      if (!w) return null;
      Object.assign(w, patch, { id: w.id, userId: w.userId });
      return w;
    });
  }

  async removeWatch(userId: string, id: string) {
    await this.mutate((d) => {
      const idx = d.watches.findIndex((w) => w.userId === userId && w.id === id);
      if (idx >= 0) d.watches.splice(idx, 1);
      d.watchAlerts = d.watchAlerts.filter((a) => a.watchId !== id);
    });
  }

  async reorderWatches(userId: string, updates: { id: string; listId?: string | null; position: number }[]) {
    await this.mutate((d) => {
      for (const update of updates) {
        const w = d.watches.find((x) => x.userId === userId && x.id === update.id);
        if (!w) continue;
        w.position = update.position;
        if (update.listId !== undefined) w.listId = update.listId;
      }
    });
  }

  async listWatchlistLists(userId: string) {
    return this.read((d) =>
      d.watchlistLists
        .filter((l) => l.userId === userId)
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
    );
  }

  async createWatchlistList(input: { userId: string; name: string; position?: number }) {
    return this.mutate((d) => {
      const siblings = d.watchlistLists.filter((l) => l.userId === input.userId);
      const record: WatchlistListRecord = {
        id: randomUUID(),
        userId: input.userId,
        name: input.name,
        position: input.position ?? siblings.length,
        createdAt: now(),
        updatedAt: now(),
      };
      d.watchlistLists.push(record);
      return record;
    });
  }

  async updateWatchlistList(
    userId: string,
    id: string,
    patch: Partial<Pick<WatchlistListRecord, "name" | "position">>,
  ) {
    return this.mutate((d) => {
      const list = d.watchlistLists.find((l) => l.userId === userId && l.id === id);
      if (!list) return null;
      Object.assign(list, patch, { updatedAt: now() });
      return list;
    });
  }

  async deleteWatchlistList(userId: string, id: string) {
    await this.mutate((d) => {
      d.watchlistLists = d.watchlistLists.filter((l) => !(l.userId === userId && l.id === id));
      for (const w of d.watches) {
        if (w.userId === userId && w.listId === id) w.listId = null;
      }
    });
  }

  async listWatchAlerts(userId: string) {
    return this.read((d) =>
      d.watchAlerts
        .filter((a) => a.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async getWatchAlert(id: string) {
    return this.read((d) => d.watchAlerts.find((a) => a.id === id) ?? null);
  }

  async createWatchAlert(
    input: Omit<WatchAlertRecord, "id" | "createdAt" | "updatedAt" | "lastTriggeredAt" | "lastObservedValue">,
  ) {
    return this.mutate((d) => {
      const record: WatchAlertRecord = {
        ...input,
        id: randomUUID(),
        lastTriggeredAt: null,
        lastObservedValue: null,
        createdAt: now(),
        updatedAt: now(),
      };
      d.watchAlerts.unshift(record);
      return record;
    });
  }

  async updateWatchAlert(
    userId: string,
    id: string,
    patch: Partial<Pick<WatchAlertRecord, "threshold" | "enabled" | "lastTriggeredAt" | "lastObservedValue" | "kind">>,
  ) {
    return this.mutate((d) => {
      const alert = d.watchAlerts.find((a) => a.userId === userId && a.id === id);
      if (!alert) return null;
      Object.assign(alert, patch, { updatedAt: now() });
      return alert;
    });
  }

  async deleteWatchAlert(userId: string, id: string) {
    await this.mutate((d) => {
      d.watchAlerts = d.watchAlerts.filter((a) => !(a.userId === userId && a.id === id));
    });
  }

  async listActiveWatchAlerts(limit: number) {
    return this.read((d) => {
      const out: { alert: WatchAlertRecord; watch: WatchRecord }[] = [];
      for (const alert of d.watchAlerts) {
        if (!alert.enabled) continue;
        const watch = d.watches.find((w) => w.id === alert.watchId);
        if (!watch) continue;
        out.push({ alert, watch });
        if (out.length >= limit) break;
      }
      return out;
    });
  }

  async listWatchAlertEvents(userId: string, limit: number) {
    return this.read((d) =>
      d.watchAlertEvents.filter((e) => e.userId === userId).slice(0, limit),
    );
  }

  async createWatchAlertEvent(input: Omit<WatchAlertEventRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const record: WatchAlertEventRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.watchAlertEvents.unshift(record);
      if (d.watchAlertEvents.length > 5000) d.watchAlertEvents.length = 5000;
      return record;
    });
  }

  async listPnlCards(userId: string) {
    return this.read((d) =>
      d.pnlCards.filter((c) => c.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async createPnlCard(input: Omit<PnlCardRecord, "id" | "createdAt" | "updatedAt">) {
    return this.mutate((d) => {
      const record: PnlCardRecord = { ...input, id: randomUUID(), createdAt: now(), updatedAt: now() };
      d.pnlCards.unshift(record);
      return record;
    });
  }

  async getPnlCardBySlug(slug: string) {
    return this.read((d) => d.pnlCards.find((c) => c.slug === slug) ?? null);
  }

  async deletePnlCard(userId: string, id: string) {
    await this.mutate((d) => {
      d.pnlCards = d.pnlCards.filter((c) => !(c.userId === userId && c.id === id));
    });
  }

  async listTrackers(userId: string) {
    return this.read((d) =>
      d.trackers.filter((t) => t.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async createTracker(
    input: Omit<TrackerRecord, "id" | "createdAt" | "updatedAt" | "lastCheckedAt" | "lastValue">,
  ) {
    return this.mutate((d) => {
      const existing = d.trackers.find(
        (t) =>
          t.userId === input.userId &&
          t.entityType === input.entityType &&
          t.chain === input.chain &&
          t.address.toLowerCase() === input.address.toLowerCase(),
      );
      if (existing) {
        Object.assign(existing, {
          label: input.label ?? existing.label,
          conditions: input.conditions,
          enabled: input.enabled,
          updatedAt: now(),
        });
        return existing;
      }
      const record: TrackerRecord = {
        ...input,
        id: randomUUID(),
        lastCheckedAt: null,
        lastValue: {},
        createdAt: now(),
        updatedAt: now(),
      };
      d.trackers.unshift(record);
      return record;
    });
  }

  async updateTracker(
    userId: string,
    id: string,
    patch: Partial<Pick<TrackerRecord, "label" | "conditions" | "enabled" | "lastCheckedAt" | "lastValue">>,
  ) {
    return this.mutate((d) => {
      const t = d.trackers.find((x) => x.userId === userId && x.id === id);
      if (!t) return null;
      Object.assign(t, patch, { updatedAt: now() });
      return t;
    });
  }

  async deleteTracker(userId: string, id: string) {
    await this.mutate((d) => {
      d.trackers = d.trackers.filter((t) => !(t.userId === userId && t.id === id));
      d.trackerEvents = d.trackerEvents.filter((e) => e.trackerId !== id);
    });
  }

  async listEnabledTrackers(limit: number) {
    return this.read((d) =>
      d.trackers
        .filter((t) => t.enabled)
        .sort((a, b) => (a.lastCheckedAt ?? "").localeCompare(b.lastCheckedAt ?? ""))
        .slice(0, limit),
    );
  }

  async listTrackerEvents(userId: string, limit: number) {
    return this.read((d) => d.trackerEvents.filter((e) => e.userId === userId).slice(0, limit));
  }

  async createTrackerEvent(input: Omit<TrackerEventRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const record: TrackerEventRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.trackerEvents.unshift(record);
      if (d.trackerEvents.length > 5000) d.trackerEvents.length = 5000;
      return record;
    });
  }

  async createPortfolioSnapshot(input: Omit<PortfolioSnapshotRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const record: PortfolioSnapshotRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.portfolioSnapshots.unshift(record);
      const mine = d.portfolioSnapshots.filter((s) => s.userId === input.userId);
      if (mine.length > 2000) {
        const keep = new Set(mine.slice(0, 2000).map((s) => s.id));
        d.portfolioSnapshots = d.portfolioSnapshots.filter((s) => s.userId !== input.userId || keep.has(s.id));
      }
      return record;
    });
  }

  async listPortfolioSnapshots(userId: string, sinceIso: string | null, limit: number) {
    return this.read((d) =>
      d.portfolioSnapshots
        .filter((s) => s.userId === userId && (!sinceIso || s.createdAt >= sinceIso))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async listWalletUserIds(limit: number) {
    return this.read((d) => [...new Set(d.wallets.map((w) => w.userId))].slice(0, limit));
  }

  async listWallets(userId: string) {
    return this.read((d) =>
      d.wallets.filter((w) => w.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }

  async upsertWallet(input: Omit<WalletRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.wallets.find(
        (w) => w.userId === input.userId && w.chain === input.chain && w.address === input.address,
      );
      if (existing) {
        Object.assign(existing, input);
        if (input.isPrimary) {
          for (const w of d.wallets) if (w.userId === input.userId) w.isPrimary = w.id === existing.id;
        }
        return existing;
      }
      const record: WalletRecord = { ...input, id: randomUUID(), createdAt: now() };
      if (record.isPrimary) {
        for (const w of d.wallets) if (w.userId === input.userId) w.isPrimary = false;
      }
      d.wallets.push(record);
      return record;
    });
  }

  async removeWallet(userId: string, id: string) {
    await this.mutate((d) => {
      const idx = d.wallets.findIndex((w) => w.userId === userId && w.id === id);
      if (idx >= 0) d.wallets.splice(idx, 1);
    });
  }

  async listOrders(userId: string) {
    return this.read((d) =>
      d.orders.filter((o) => o.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async listActiveOrders(limit: number) {
    return this.read((d) =>
      d.orders
        .filter((o) => o.status === "active")
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(0, limit),
    );
  }

  async createOrder(input: Omit<OrderRecord, "id" | "createdAt" | "updatedAt">) {
    return this.mutate((d) => {
      const record: OrderRecord = { ...input, id: randomUUID(), createdAt: now(), updatedAt: now() };
      d.orders.unshift(record);
      return record;
    });
  }

  async updateOrder(userId: string, id: string, patch: Partial<OrderRecord>) {
    return this.mutate((d) => {
      const o = d.orders.find((x) => x.id === id && x.userId === userId);
      if (!o) return null;
      Object.assign(o, patch, { id: o.id, userId: o.userId, updatedAt: now() });
      return o;
    });
  }

  async getOrder(id: string) {
    return this.read((d) => d.orders.find((o) => o.id === id) ?? null);
  }

  async listStrategies(userId: string) {
    return this.read((d) =>
      d.copyStrategies.filter((s) => s.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async listActiveStrategies(limit: number) {
    return this.read((d) =>
      d.copyStrategies
        .filter((s) => s.status === "active")
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(0, limit),
    );
  }

  async createStrategy(input: Omit<CopyStrategyRecord, "id" | "createdAt" | "updatedAt" | "lastEventAt">) {
    return this.mutate((d) => {
      const record: CopyStrategyRecord = {
        ...input,
        id: randomUUID(),
        createdAt: now(),
        updatedAt: now(),
        lastEventAt: null,
      };
      d.copyStrategies.unshift(record);
      return record;
    });
  }

  async updateStrategy(userId: string, id: string, patch: Partial<CopyStrategyRecord>) {
    return this.mutate((d) => {
      const s = d.copyStrategies.find((x) => x.id === id && x.userId === userId);
      if (!s) return null;
      Object.assign(s, patch, { id: s.id, userId: s.userId, updatedAt: now() });
      return s;
    });
  }

  async listCopyEvents(userId: string, limit: number) {
    return this.read((d) =>
      d.copyEvents
        .filter((e) => e.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async createCopyEvent(input: Omit<CopyEventRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.copyEvents.find(
        (e) => e.strategyId === input.strategyId && e.sourceTxHash === input.sourceTxHash,
      );
      if (existing) return existing;
      const record: CopyEventRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.copyEvents.unshift(record);
      return record;
    });
  }

  async listNotifications(userId: string, limit: number) {
    return this.read((d) =>
      d.notifications
        .filter((n) => n.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async createNotification(input: Omit<NotificationRecord, "id" | "createdAt" | "read">) {
    return this.mutate((d) => {
      const record: NotificationRecord = { ...input, id: randomUUID(), read: false, createdAt: now() };
      d.notifications.unshift(record);
      return record;
    });
  }

  async markNotificationsRead(userId: string) {
    await this.mutate((d) => {
      for (const n of d.notifications) if (n.userId === userId) n.read = true;
    });
  }

  async getOrCreateReferralCode(userId: string, preferred?: string) {
    return this.mutate((d) => {
      const existing = d.referralCodes.find((r) => r.userId === userId);
      if (existing) return existing;
      let code = (preferred ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
      if (!code) {
        const profile = d.profiles.find((p) => p.id === userId);
        code = `${(profile?.username ?? "clouds").slice(0, 6).toUpperCase()}${Math.random()
          .toString(36)
          .slice(2, 6)
          .toUpperCase()}`;
      }
      let final = code;
      let attempt = 1;
      while (d.referralCodes.some((r) => r.code === final)) {
        final = `${code.slice(0, 12)}${attempt++}`;
      }
      const record: ReferralCodeRecord = { code: final, userId, active: true, createdAt: now() };
      d.referralCodes.push(record);
      return record;
    });
  }

  async getReferralByCode(code: string) {
    return this.read((d) => d.referralCodes.find((r) => r.code === code.toUpperCase()) ?? null);
  }

  async createAttribution(input: Omit<ReferralAttributionRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      if (d.referralAttributions.some((a) => a.referredUserId === input.referredUserId)) {
        const existing = d.referralAttributions.find((a) => a.referredUserId === input.referredUserId)!;
        return existing;
      }
      const record: ReferralAttributionRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.referralAttributions.push(record);
      return record;
    });
  }

  async listAttributions(referrerId: string) {
    return this.read((d) => d.referralAttributions.filter((a) => a.referrerId === referrerId));
  }

  async getAttributionByReferredUser(userId: string) {
    return this.read((d) => d.referralAttributions.find((a) => a.referredUserId === userId) ?? null);
  }

  async updateAttribution(id: string, patch: Partial<ReferralAttributionRecord>) {
    return this.mutate((d) => {
      const attribution = d.referralAttributions.find((a) => a.id === id);
      if (!attribution) return null;
      Object.assign(attribution, patch, { id: attribution.id });
      return attribution;
    });
  }

  async getReferralProgram() {
    return this.read((d) => d.referralProgram);
  }

  async updateReferralProgram(patch: Partial<ReferralProgram>) {
    return this.mutate((d) => {
      d.referralProgram = { ...d.referralProgram, ...patch, updatedAt: now() };
      return d.referralProgram;
    });
  }

  async listReferralRewards(referrerId: string) {
    return this.read((d) => d.referralRewards.filter((r) => r.referrerId === referrerId));
  }

  async listReferralRewardsForFee(feeId: string) {
    return this.read((d) => d.referralRewards.filter((r) => r.feeId === feeId));
  }

  async createReferralReward(input: Omit<ReferralRewardRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.referralRewards.find((r) => r.feeId === input.feeId);
      if (existing) return existing;
      const record: ReferralRewardRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.referralRewards.unshift(record);
      return record;
    });
  }

  async createTrade(input: Omit<TradeRecord, "id" | "createdAt" | "confirmedAt">) {
    return this.mutate((d) => {
      const existing = d.trades.find((t) => t.userId === input.userId && t.txHash === input.txHash);
      if (existing) return existing;
      const record: TradeRecord = { ...input, id: randomUUID(), createdAt: now(), confirmedAt: null };
      d.trades.unshift(record);
      return record;
    });
  }

  async updateTrade(id: string, patch: Partial<TradeRecord>) {
    return this.mutate((d) => {
      const t = d.trades.find((x) => x.id === id);
      if (!t) return null;
      Object.assign(t, patch, { id: t.id });
      return t;
    });
  }

  async getTradeByTx(userId: string, txHash: string) {
    return this.read((d) => d.trades.find((t) => t.userId === userId && t.txHash === txHash) ?? null);
  }

  async listTrades(userId: string, limit: number) {
    return this.read((d) =>
      d.trades.filter((t) => t.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    );
  }

  async recordFee(input: Omit<FeeRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.fees.find((f) => f.userId === input.userId && f.txHash === input.txHash);
      if (existing) return existing;
      const record: FeeRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.fees.unshift(record);
      return record;
    });
  }

  async listFees(userId: string, limit: number) {
    return this.read((d) =>
      d.fees.filter((f) => f.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    );
  }

  async listAllFees(limit: number) {
    return this.read((d) => [...d.fees].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
  }

  async listPendingTrades(limit: number) {
    return this.read((d) =>
      d.trades
        .filter((t) => t.status === "pending")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit),
    );
  }

  async listTreasuryWallets() {
    return this.read((d) => [...d.treasuryWallets].sort((a, b) => a.chainId.localeCompare(b.chainId)));
  }

  async upsertTreasuryWallet(input: Omit<TreasuryWalletRecord, "id" | "createdAt"> & { id?: string }) {
    return this.mutate((d) => {
      const existing = input.id
        ? d.treasuryWallets.find((w) => w.id === input.id)
        : d.treasuryWallets.find((w) => w.chainId === input.chainId && w.address === input.address && w.asset === input.asset);
      if (existing) {
        Object.assign(existing, {
          chainName: input.chainName,
          status: input.status,
        });
        return existing;
      }
      const record: TreasuryWalletRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.treasuryWallets.unshift(record);
      return record;
    });
  }

  async getFeeRate(feeType: string) {
    return this.read((d) => {
      const rates = d.feeRates
        .filter((r) => r.feeType === feeType)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
      return rates[0] ?? null;
    });
  }

  async setFeeRate(input: Omit<FeeRateRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const record: FeeRateRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.feeRates.unshift(record);
      return record;
    });
  }

  async recordTradeExecution(input: Omit<TradeExecutionRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = d.tradeExecutions.find(
        (e) => e.chainId === input.chainId && e.transactionHash === input.transactionHash,
      );
      if (existing) return existing;
      const record: TradeExecutionRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.tradeExecutions.unshift(record);
      return record;
    });
  }

  async listTradeExecutions(limit: number) {
    return this.read((d) => [...d.tradeExecutions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
  }

  async recordTradingFee(input: Omit<TradingFeeRecord, "id" | "createdAt" | "confirmedAt">) {
    return this.mutate((d) => {
      const existing = d.tradingFees.find(
        (f) => f.chainId === input.chainId && f.transactionHash === input.transactionHash && f.feeTokenAddress === input.feeTokenAddress,
      );
      if (existing) {
        // Reconciliation may upgrade a pending estimate to the verified
        // on-chain amount; never overwrite a confirmed or void record.
        if (existing.status !== "confirmed" && existing.status !== "void") {
          Object.assign(existing, input, {
            confirmedAt: input.status === "confirmed" ? now() : existing.confirmedAt,
          });
        }
        return existing;
      }
      const record: TradingFeeRecord = { ...input, id: randomUUID(), createdAt: now(), confirmedAt: null };
      d.tradingFees.unshift(record);
      return record;
    });
  }

  async listTradingFees(limit: number, chainId?: string) {
    return this.read((d) =>
      d.tradingFees
        .filter((f) => !chainId || f.chainId === chainId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async listUserTradingFees(userId: string, limit: number) {
    return this.read((d) =>
      d.tradingFees.filter((f) => f.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    );
  }

  async recordTreasuryTransfer(input: Omit<TreasuryTransferRecord, "id" | "createdAt">) {
    return this.mutate((d) => {
      const existing = input.transactionHash
        ? d.treasuryTransfers.find((t) => t.chainId === input.chainId && t.transactionHash === input.transactionHash)
        : null;
      if (existing) return existing;
      const record: TreasuryTransferRecord = { ...input, id: randomUUID(), createdAt: now() };
      d.treasuryTransfers.unshift(record);
      return record;
    });
  }

  async listTreasuryTransfers(limit: number) {
    return this.read((d) => [...d.treasuryTransfers].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
  }

  async createReport(input: Omit<ReportRecord, "id" | "createdAt" | "status">) {
    return this.mutate((d) => {
      const record: ReportRecord = { ...input, id: randomUUID(), createdAt: now(), status: "open" };
      d.reports.unshift(record);
      return record;
    });
  }

  async listReports(status?: string) {
    return this.read((d) => (status ? d.reports.filter((r) => r.status === status) : [...d.reports]));
  }

  async updateReport(id: string, patch: Partial<ReportRecord>) {
    await this.mutate((d) => {
      const r = d.reports.find((x) => x.id === id);
      if (r) Object.assign(r, patch, { id: r.id });
    });
  }

  async appendAudit(input: Omit<AuditRecord, "id" | "createdAt">) {
    await this.mutate((d) => {
      d.audit.unshift({ ...input, id: randomUUID(), createdAt: now() });
      if (d.audit.length > 2000) d.audit.length = 2000;
    });
  }

  async listAudit(limit: number) {
    return this.read((d) => d.audit.slice(0, limit));
  }

  async rawSnapshot() {
    return this.read((d) => ({
      profiles: d.profiles.length,
      callouts: d.callouts.length,
      trades: d.trades.length,
      fees: d.fees.length,
      orders: d.orders.length,
      copyStrategies: d.copyStrategies.length,
      reports: d.reports.length,
    }));
  }
}
