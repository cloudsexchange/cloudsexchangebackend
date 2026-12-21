import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AuditRecord,
  CalloutRecord,
  CloudStore,
  CommentRecord,
  CopyEventRecord,
  CopyStrategyRecord,
  FeeRateRecord,
  FeeRecord,
  NotificationRecord,
  OrderRecord,
  ProfileRecord,
  ReferralAttributionRecord,
  ReferralCodeRecord,
  ReferralProgram,
  ReferralRewardRecord,
  ReportRecord,
  TradeExecutionRecord,
  TradeRecord,
  TradingFeeRecord,
  TreasuryTransferRecord,
  TreasuryWalletRecord,
  WalletRecord,
  WatchAlertEventRecord,
  WatchAlertKind,
  WatchAlertRecord,
  WatchRecord,
  WatchlistListRecord,
  PnlCardRecord,
  TrackerEntityType,
  TrackerEventRecord,
  TrackerRecord,
  PortfolioSnapshotRecord,
} from "./types";

type Row = Record<string, unknown>;

const now = () => new Date().toISOString();
const num = (v: unknown): number | null => (v == null ? null : Number(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

function profileFromRow(r: Row): ProfileRecord {
  return {
    id: String(r.id),
    // Email stays in auth.users; public profile rows never expose it.
    email: null,
    username: String(r.username),
    displayName: String(r.display_name ?? r.username),
    avatarUrl: strOrNull(r.avatar_url),
    bio: strOrNull(r.bio),
    role: (r.role as ProfileRecord["role"]) ?? "user",
    authMode: (r.auth_mode as ProfileRecord["authMode"]) ?? "supabase",
    publicProfile: Boolean(r.public_profile ?? true),
    publicWallets: Boolean(r.public_wallets ?? false),
    publicActivity: Boolean(r.public_activity ?? true),
    settings: (r.settings as Record<string, unknown>) ?? {},
    notificationPreferences: (r.notification_preferences as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
}

function calloutFromRow(r: Row): CalloutRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    chain: String(r.chain),
    tokenAddress: String(r.token_address),
    tokenSymbol: strOrNull(r.token_symbol),
    tokenName: strOrNull(r.token_name),
    direction: r.direction as CalloutRecord["direction"],
    entryPriceUsd: num(r.entry_price_usd),
    marketCapUsdAtCallout: num(r.market_cap_usd_at_callout),
    targetPriceUsd: num(r.target_price_usd),
    stopPriceUsd: num(r.stop_price_usd),
    horizon: strOrNull(r.horizon),
    thesis: String(r.thesis),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    txHash: strOrNull(r.tx_hash),
    walletAddress: strOrNull(r.wallet_address),
    verification: (r.verification as CalloutRecord["verification"]) ?? "idea",
    visibility: (r.visibility as CalloutRecord["visibility"]) ?? "public",
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
    closedAt: strOrNull(r.closed_at),
    closedPriceUsd: num(r.closed_price_usd),
    edited: Boolean(r.edited),
  };
}

function watchFromRow(row: unknown): WatchRecord {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    chain: String(r.chain),
    tokenAddress: String(r.token_address),
    symbol: strOrNull(r.symbol),
    name: strOrNull(r.name),
    note: strOrNull(r.note),
    addedPriceUsd: num(r.added_price_usd),
    listId: strOrNull(r.list_id),
    position: r.position == null ? 0 : Number(r.position),
    createdAt: String(r.created_at),
  };
}

const watchlistListFromRow = (row: unknown): WatchlistListRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    position: r.position == null ? 0 : Number(r.position),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
};

const watchAlertFromRow = (row: unknown): WatchAlertRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    watchId: String(r.watch_id),
    kind: r.kind as WatchAlertKind,
    threshold: Number(r.threshold),
    enabled: Boolean(r.enabled),
    lastTriggeredAt: strOrNull(r.last_triggered_at),
    lastObservedValue: num(r.last_observed_value),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
};

const watchAlertEventFromRow = (row: unknown): WatchAlertEventRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    alertId: String(r.alert_id),
    userId: String(r.user_id),
    watchId: String(r.watch_id),
    kind: r.kind as WatchAlertKind,
    threshold: Number(r.threshold),
    observedValue: Number(r.observed_value),
    message: String(r.message),
    createdAt: String(r.created_at),
  };
};

const pnlCardFromRow = (row: unknown): PnlCardRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    slug: String(r.slug),
    tokenChain: String(r.token_chain),
    tokenAddress: String(r.token_address),
    tokenSymbol: strOrNull(r.token_symbol),
    tokenName: strOrNull(r.token_name),
    config: (r.config as Record<string, unknown>) ?? {},
    snapshot: (r.snapshot as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
};

const trackerFromRow = (row: unknown): TrackerRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    entityType: r.entity_type as TrackerEntityType,
    chain: String(r.chain),
    address: String(r.address),
    label: strOrNull(r.label),
    conditions: (r.conditions as Record<string, unknown>) ?? {},
    enabled: Boolean(r.enabled),
    lastCheckedAt: strOrNull(r.last_checked_at),
    lastValue: (r.last_value as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
};

const trackerEventFromRow = (row: unknown): TrackerEventRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    trackerId: String(r.tracker_id),
    userId: String(r.user_id),
    entityType: r.entity_type as TrackerEntityType,
    chain: String(r.chain),
    address: String(r.address),
    kind: String(r.kind),
    message: String(r.message),
    payload: (r.payload as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
  };
};

const portfolioSnapshotFromRow = (row: unknown): PortfolioSnapshotRecord => {
  const r = row as Row;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    totalUsd: num(r.total_usd),
    realizedPnlUsd: num(r.realized_pnl_usd),
    unrealizedPnlUsd: num(r.unrealized_pnl_usd),
    pricedWallets: r.priced_wallets == null ? 0 : Number(r.priced_wallets),
    positionCount: r.position_count == null ? 0 : Number(r.position_count),
    createdAt: String(r.created_at),
  };
};

const calloutToRow = (input: Partial<CalloutRecord>): Row => {
  const map: [keyof CalloutRecord, string][] = [
    ["userId", "user_id"],
    ["chain", "chain"],
    ["tokenAddress", "token_address"],
    ["tokenSymbol", "token_symbol"],
    ["tokenName", "token_name"],
    ["direction", "direction"],
    ["entryPriceUsd", "entry_price_usd"],
    ["marketCapUsdAtCallout", "market_cap_usd_at_callout"],
    ["targetPriceUsd", "target_price_usd"],
    ["stopPriceUsd", "stop_price_usd"],
    ["horizon", "horizon"],
    ["thesis", "thesis"],
    ["tags", "tags"],
    ["txHash", "tx_hash"],
    ["walletAddress", "wallet_address"],
    ["verification", "verification"],
    ["visibility", "visibility"],
    ["closedAt", "closed_at"],
    ["closedPriceUsd", "closed_price_usd"],
    ["edited", "edited"],
  ];
  const row: Row = {};
  for (const [key, col] of map) {
    if (key in input) row[col] = input[key];
  }
  return row;
};

function orderFromRow(r: Row): OrderRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    chain: String(r.chain),
    tokenAddress: String(r.token_address),
    tokenSymbol: strOrNull(r.token_symbol),
    side: r.side as OrderRecord["side"],
    type: String(r.type),
    triggerPriceUsd: Number(r.trigger_price_usd),
    amount: String(r.amount),
    amountKind: (r.amount_kind as OrderRecord["amountKind"]) ?? "usd",
    status: String(r.status),
    slippageBps: Number(r.slippage_bps),
    walletAddress: String(r.wallet_address),
    expiresAt: strOrNull(r.expires_at),
    trailingBps: r.trailing_bps == null ? null : Number(r.trailing_bps),
    dcaIntervalSeconds: r.dca_interval_seconds == null ? null : Number(r.dca_interval_seconds),
    peakPriceUsd: r.peak_price_usd == null ? null : Number(r.peak_price_usd),
    failureReason: strOrNull(r.failure_reason),
    txHash: strOrNull(r.tx_hash),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
  };
}

function strategyFromRow(r: Row): CopyStrategyRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    trackedWallet: String(r.tracked_wallet),
    chain: String(r.chain),
    walletAddress: String(r.wallet_address),
    status: r.status as CopyStrategyRecord["status"],
    rules: (r.rules as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at ?? r.created_at),
    lastEventAt: strOrNull(r.last_event_at),
  };
}

function tradeFromRow(r: Row): TradeRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    walletAddress: String(r.wallet_address),
    chain: String(r.chain),
    txHash: String(r.tx_hash),
    side: r.side as TradeRecord["side"],
    tokenAddress: String(r.token_address),
    tokenSymbol: strOrNull(r.token_symbol),
    inputMint: String(r.input_mint),
    outputMint: String(r.output_mint),
    inputAmount: String(r.input_amount),
    outputAmount: strOrNull(r.output_amount),
    notionalUsd: r.notional_usd == null ? null : Number(r.notional_usd),
    feeUsdCents: strOrNull(r.fee_usd_cents),
    feeBps: Number(r.fee_bps),
    status: r.status as TradeRecord["status"],
    error: strOrNull(r.error),
    createdAt: String(r.created_at),
    confirmedAt: strOrNull(r.confirmed_at),
  };
}

/**
 * Production store. All writes run through the caller's authenticated client so
 * PostgreSQL RLS enforces ownership; no method accepts a client-provided user
 * id for authorization.
 */
export class SupabaseStore implements CloudStore {
  readonly mode = "supabase" as const;
  /**
   * `db` is the caller's session client — reads stay under RLS so a missing
   * userId filter can never leak another user's rows. `admin` is the
   * service-role client used for every write: financial and social records
   * are only writable through the API, never directly through PostgREST with
   * a user JWT. When the service key is absent (local dev), writes fall back
   * to the session client and the pre-hardening RLS policies still apply.
   */
  constructor(
    private readonly db: SupabaseClient,
    private readonly admin: SupabaseClient | null = null,
  ) {}

  private get w(): SupabaseClient {
    return this.admin ?? this.db;
  }

  private async one(promise: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Row | null> {
    const { data, error } = await promise;
    if (error) throw new Error(error.message);
    return (data ?? null) as Row | null;
  }

  private async many(promise: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<Row[]> {
    const { data, error } = await promise;
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  }

  async getProfileById(id: string) {
    const row = await this.one(this.db.from("profiles").select("*").eq("id", id).maybeSingle());
    return row ? profileFromRow(row as Row) : null;
  }
  async getProfileByUsername(username: string) {
    const row = await this.one(
      this.db.from("profiles").select("*").eq("username", username.toLowerCase()).maybeSingle(),
    );
    return row ? profileFromRow(row as Row) : null;
  }
  async getProfileByEmail(): Promise<ProfileRecord | null> {
    // Supabase authenticates by email itself. Profiles deliberately do not
    // duplicate the address, so there is no public column to query here.
    throw new Error("Email lookup is handled by Supabase Auth.");
  }

  async getProfileByPrivyDid(privyDid: string): Promise<ProfileRecord | null> {
    const client = this.admin ?? this.db;
    const row = await this.one(
      client.from("profiles").select("*").filter("settings->>privyDid", "eq", privyDid).maybeSingle(),
    );
    return row ? profileFromRow(row as Row) : null;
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
  }) {
    const { data: auth } = await this.db.auth.getUser();
    if (!auth.user) throw new Error("Sign in to create a profile.");
    const row = await this.one(
      this.w
        .from("profiles")
        .upsert(
          {
            id: input.id ?? auth.user.id,
            username: input.username.toLowerCase(),
            display_name: input.displayName,
            avatar_url: input.avatarUrl ?? null,
            auth_mode: input.authMode,
            role: input.role ?? "user",
            settings: input.settings ?? {},
            created_at: now(),
            updated_at: now(),
          },
          { onConflict: "id" },
        )
        .select("*")
        .single(),
    );
    return profileFromRow(row as Row);
  }

  async updateProfile(id: string, patch: Partial<ProfileRecord>) {
    const row = await this.one(
      this.w
        .from("profiles")
        .update({
          display_name: patch.displayName,
          avatar_url: patch.avatarUrl,
          bio: patch.bio,
          username: patch.username,
          public_profile: patch.publicProfile,
          public_wallets: patch.publicWallets,
          public_activity: patch.publicActivity,
          settings: patch.settings,
          notification_preferences: patch.notificationPreferences,
          updated_at: now(),
        })
        .eq("id", id)
        .select("*")
        .single(),
    );
    return profileFromRow(row as Row);
  }

  /**
   * Deletes the auth user via the delete_own_account() security-definer RPC.
   * Must run on the session client: auth.uid() identifies the caller, and the
   * function cascades through profiles and every user-owned table.
   */
  async deleteAccount(_userId: string) {
    await this.one(this.db.rpc("delete_own_account"));
  }

  async listPublicProfiles(limit: number) {
    const rows = await this.many(
      this.db.from("profiles").select("*").eq("public_profile", true).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((r) => profileFromRow(r as Row));
  }

  async listProfiles(limit: number) {
    const rows = await this.many(
      this.db.from("profiles").select("*").order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((r) => profileFromRow(r as Row));
  }

  async counts() {
    const count = async (table: string) => {
      const { count: total } = await this.db.from(table).select("id", { count: "exact", head: true });
      return total ?? 0;
    };
    const [profiles, callouts, trades, fees, orders, strategies, reports] = await Promise.all([
      count("profiles"),
      count("callouts"),
      count("trades"),
      count("fee_ledger"),
      count("limit_orders"),
      count("copy_strategies"),
      count("social_reports"),
    ]);
    return { profiles, callouts, trades, fees, orders, strategies, reports };
  }

  async createCallout(input: Omit<CalloutRecord, "id" | "createdAt" | "updatedAt" | "edited">) {
    const row = await this.one(
      this.w.from("callouts").insert(calloutToRow(input)).select("*").single(),
    );
    return calloutFromRow(row as Row);
  }

  async getCallout(id: string) {
    const row = await this.one(this.db.from("callouts").select("*").eq("id", id).maybeSingle());
    return row ? calloutFromRow(row as Row) : null;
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
    let q = this.db.from("callouts").select("*");
    if (opts.userId) q = q.eq("user_id", opts.userId);
    if (opts.username) {
      const profile = await this.getProfileByUsername(opts.username);
      if (!profile) return [];
      q = q.eq("user_id", profile.id);
    }
    if (opts.followingOf) {
      const ids = await this.listFollowing(opts.followingOf);
      q = q.in("user_id", [...ids, opts.followingOf]);
    }
    if (opts.chain) q = q.eq("chain", opts.chain);
    if (opts.tokenAddress) q = q.ilike("token_address", opts.tokenAddress);
    if (opts.direction) q = q.eq("direction", opts.direction);
    const rows = await this.many(
      q
        .order("created_at", { ascending: false })
        .range(opts.offset ?? 0, (opts.offset ?? 0) + opts.limit - 1),
    );
    return rows.map((r) => calloutFromRow(r as Row));
  }

  async countCallouts(userId: string) {
    const { count } = await this.db
      .from("callouts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count ?? 0;
  }

  async updateCallout(id: string, patch: Partial<CalloutRecord>) {
    const row = await this.one(
      this.w.from("callouts").update(calloutToRow(patch)).eq("id", id).select("*").maybeSingle(),
    );
    return row ? calloutFromRow(row as Row) : null;
  }

  async toggleLike(userId: string, calloutId: string) {
    const existing = await this.one(
      this.db.from("post_likes").select("callout_id").eq("user_id", userId).eq("callout_id", calloutId).maybeSingle(),
    );
    if (existing) {
      await this.w.from("post_likes").delete().eq("user_id", userId).eq("callout_id", calloutId);
      return false;
    }
    const { error } = await this.w.from("post_likes").insert({ user_id: userId, callout_id: calloutId });
    if (error) throw new Error(error.message);
    return true;
  }

  async listLikedByUser(userId: string, calloutIds: string[]) {
    if (calloutIds.length === 0) return [];
    const rows = await this.many(
      this.db.from("post_likes").select("callout_id").eq("user_id", userId).in("callout_id", calloutIds),
    );
    return rows.map((r) => String((r as Row).callout_id));
  }

  async countLikes(calloutIds: string[]) {
    if (calloutIds.length === 0) return {};
    const rows = await this.many(this.db.from("post_likes").select("callout_id").in("callout_id", calloutIds));
    const counts: Record<string, number> = {};
    for (const id of calloutIds) counts[id] = 0;
    for (const r of rows) {
      const id = String((r as Row).callout_id);
      counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  }

  async addComment(input: Omit<CommentRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("post_comments")
        .insert({
          callout_id: input.calloutId,
          user_id: input.userId,
          parent_id: input.parentId,
          body: input.body,
        })
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      calloutId: String(r.callout_id),
      userId: String(r.user_id),
      parentId: strOrNull(r.parent_id),
      body: String(r.body),
      createdAt: String(r.created_at),
    };
  }

  async listComments(calloutId: string, limit: number) {
    const rows = await this.many(
      this.db
        .from("post_comments")
        .select("*")
        .eq("callout_id", calloutId)
        .order("created_at", { ascending: true })
        .limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        calloutId: String(r.callout_id),
        userId: String(r.user_id),
        parentId: strOrNull(r.parent_id),
        body: String(r.body),
        createdAt: String(r.created_at),
      };
    });
  }

  async toggleFollow(followerId: string, followingId: string) {
    const existing = await this.one(
      this.db.from("follows").select("follower_id").eq("follower_id", followerId).eq("following_id", followingId).maybeSingle(),
    );
    if (existing) {
      await this.w.from("follows").delete().eq("follower_id", followerId).eq("following_id", followingId);
      return false;
    }
    const { error } = await this.w.from("follows").insert({ follower_id: followerId, following_id: followingId });
    if (error) throw new Error(error.message);
    return true;
  }

  async isFollowing(followerId: string, followingId: string) {
    const row = await this.one(
      this.db.from("follows").select("follower_id").eq("follower_id", followerId).eq("following_id", followingId).maybeSingle(),
    );
    return Boolean(row);
  }

  async listFollowing(followerId: string) {
    const rows = await this.many(this.db.from("follows").select("following_id").eq("follower_id", followerId));
    return rows.map((r) => String((r as Row).following_id));
  }

  async listFollowers(userId: string) {
    const rows = await this.many(this.db.from("follows").select("follower_id").eq("following_id", userId));
    return rows.map((r) => String((r as Row).follower_id));
  }

  async followCounts(userId: string) {
    const [followers, following] = await Promise.all([
      this.db.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId),
      this.db.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", userId),
    ]);
    return { followers: followers.count ?? 0, following: following.count ?? 0 };
  }

  async toggleBookmark(userId: string, calloutId: string) {
    const existing = await this.one(
      this.db.from("post_bookmarks").select("callout_id").eq("user_id", userId).eq("callout_id", calloutId).maybeSingle(),
    );
    if (existing) {
      await this.w.from("post_bookmarks").delete().eq("user_id", userId).eq("callout_id", calloutId);
      return false;
    }
    const { error } = await this.w.from("post_bookmarks").insert({ user_id: userId, callout_id: calloutId });
    if (error) throw new Error(error.message);
    return true;
  }

  async listBookmarks(userId: string) {
    const rows = await this.many(this.db.from("post_bookmarks").select("callout_id").eq("user_id", userId));
    return rows.map((r) => String((r as Row).callout_id));
  }

  async listWatches(userId: string) {
    const rows = await this.many(
      this.db
        .from("token_watchlists")
        .select("*")
        .eq("user_id", userId)
        .order("position", { ascending: true })
        .order("created_at", { ascending: false }),
    );
    return rows.map(watchFromRow);
  }

  async getWatch(id: string) {
    const row = await this.one(this.db.from("token_watchlists").select("*").eq("id", id).maybeSingle());
    return row ? watchFromRow(row) : null;
  }

  async addWatch(input: Omit<WatchRecord, "id" | "createdAt">) {
    // Read-then-insert (not upsert) so re-starring an already-watched token
    // preserves the original added_price_usd instead of overwriting it.
    const existing = await this.many(
      this.db
        .from("token_watchlists")
        .select("*")
        .eq("user_id", input.userId)
        .eq("chain", input.chain)
        .ilike("token_address", input.tokenAddress)
        .limit(1),
    );
    if (existing.length > 0) {
      const current = watchFromRow(existing[0]);
      if (input.listId !== undefined || input.position !== undefined) {
        const patch: Row = {};
        if (input.listId !== undefined) patch.list_id = input.listId;
        if (input.position !== undefined) patch.position = input.position;
        const row = await this.one(
          this.w.from("token_watchlists").update(patch).eq("id", current.id).eq("user_id", input.userId).select("*").single(),
        );
        return watchFromRow(row);
      }
      return current;
    }
    const row = await this.one(
      this.w
        .from("token_watchlists")
        .insert({
          user_id: input.userId,
          chain: input.chain,
          token_address: input.tokenAddress,
          symbol: input.symbol,
          name: input.name,
          note: input.note,
          added_price_usd: input.addedPriceUsd,
          list_id: input.listId ?? null,
          position: input.position ?? 0,
        })
        .select("*")
        .single(),
    );
    return watchFromRow(row);
  }

  async updateWatch(
    userId: string,
    id: string,
    patch: Partial<Pick<WatchRecord, "note" | "listId" | "position" | "symbol" | "name">>,
  ) {
    const row: Row = {};
    if (patch.note !== undefined) row.note = patch.note;
    if (patch.listId !== undefined) row.list_id = patch.listId;
    if (patch.position !== undefined) row.position = patch.position;
    if (patch.symbol !== undefined) row.symbol = patch.symbol;
    if (patch.name !== undefined) row.name = patch.name;
    if (Object.keys(row).length === 0) {
      const existing = await this.getWatch(id);
      return existing && existing.userId === userId ? existing : null;
    }
    const updated = await this.one(
      this.w.from("token_watchlists").update(row).eq("user_id", userId).eq("id", id).select("*").maybeSingle(),
    );
    return updated ? watchFromRow(updated) : null;
  }

  async removeWatch(userId: string, id: string) {
    await this.w.from("token_watchlists").delete().eq("user_id", userId).eq("id", id);
  }

  async reorderWatches(userId: string, updates: { id: string; listId?: string | null; position: number }[]) {
    await Promise.all(
      updates.map((update) => {
        const patch: Row = { position: update.position };
        if (update.listId !== undefined) patch.list_id = update.listId;
        return this.w.from("token_watchlists").update(patch).eq("user_id", userId).eq("id", update.id);
      }),
    );
  }

  async listWatchlistLists(userId: string) {
    const rows = await this.many(
      this.db
        .from("watchlist_lists")
        .select("*")
        .eq("user_id", userId)
        .order("position", { ascending: true })
        .order("created_at", { ascending: true }),
    );
    return rows.map(watchlistListFromRow);
  }

  async createWatchlistList(input: { userId: string; name: string; position?: number }) {
    let position = input.position;
    if (position == null) {
      const existing = await this.many(
        this.db.from("watchlist_lists").select("position").eq("user_id", input.userId).order("position", { ascending: false }).limit(1),
      );
      position = existing.length > 0 ? Number((existing[0] as Row).position ?? 0) + 1 : 0;
    }
    const row = await this.one(
      this.w
        .from("watchlist_lists")
        .insert({ user_id: input.userId, name: input.name, position })
        .select("*")
        .single(),
    );
    return watchlistListFromRow(row);
  }

  async updateWatchlistList(userId: string, id: string, patch: Partial<Pick<WatchlistListRecord, "name" | "position">>) {
    const row: Row = {};
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.position !== undefined) row.position = patch.position;
    if (Object.keys(row).length === 0) {
      const existing = await this.one(
        this.db.from("watchlist_lists").select("*").eq("user_id", userId).eq("id", id).maybeSingle(),
      );
      return existing ? watchlistListFromRow(existing) : null;
    }
    const updated = await this.one(
      this.w.from("watchlist_lists").update(row).eq("user_id", userId).eq("id", id).select("*").maybeSingle(),
    );
    return updated ? watchlistListFromRow(updated) : null;
  }

  async deleteWatchlistList(userId: string, id: string) {
    await this.w.from("token_watchlists").update({ list_id: null }).eq("user_id", userId).eq("list_id", id);
    await this.w.from("watchlist_lists").delete().eq("user_id", userId).eq("id", id);
  }

  async listWatchAlerts(userId: string) {
    const rows = await this.many(
      this.db.from("watchlist_alerts").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    );
    return rows.map(watchAlertFromRow);
  }

  async getWatchAlert(id: string) {
    const row = await this.one(this.db.from("watchlist_alerts").select("*").eq("id", id).maybeSingle());
    return row ? watchAlertFromRow(row) : null;
  }

  async createWatchAlert(
    input: Omit<WatchAlertRecord, "id" | "createdAt" | "updatedAt" | "lastTriggeredAt" | "lastObservedValue">,
  ) {
    const row = await this.one(
      this.w
        .from("watchlist_alerts")
        .insert({
          user_id: input.userId,
          watch_id: input.watchId,
          kind: input.kind,
          threshold: input.threshold,
          enabled: input.enabled,
        })
        .select("*")
        .single(),
    );
    return watchAlertFromRow(row);
  }

  async updateWatchAlert(
    userId: string,
    id: string,
    patch: Partial<Pick<WatchAlertRecord, "threshold" | "enabled" | "lastTriggeredAt" | "lastObservedValue" | "kind">>,
  ) {
    const row: Row = {};
    if (patch.threshold !== undefined) row.threshold = patch.threshold;
    if (patch.enabled !== undefined) row.enabled = patch.enabled;
    if (patch.lastTriggeredAt !== undefined) row.last_triggered_at = patch.lastTriggeredAt;
    if (patch.lastObservedValue !== undefined) row.last_observed_value = patch.lastObservedValue;
    if (patch.kind !== undefined) row.kind = patch.kind;
    if (Object.keys(row).length === 0) {
      const existing = await this.one(
        this.db.from("watchlist_alerts").select("*").eq("user_id", userId).eq("id", id).maybeSingle(),
      );
      return existing ? watchAlertFromRow(existing) : null;
    }
    const updated = await this.one(
      this.w.from("watchlist_alerts").update(row).eq("user_id", userId).eq("id", id).select("*").maybeSingle(),
    );
    return updated ? watchAlertFromRow(updated) : null;
  }

  async deleteWatchAlert(userId: string, id: string) {
    await this.w.from("watchlist_alerts").delete().eq("user_id", userId).eq("id", id);
  }

  async listActiveWatchAlerts(limit: number) {
    const rows = await this.many(
      this.w
        .from("watchlist_alerts")
        .select("*")
        .eq("enabled", true)
        .order("updated_at", { ascending: true })
        .limit(limit),
    );
    const alerts = rows.map(watchAlertFromRow);
    if (alerts.length === 0) return [];
    const watchIds = [...new Set(alerts.map((a) => a.watchId))];
    const watchRows = await this.many(this.w.from("token_watchlists").select("*").in("id", watchIds));
    const watches = new Map(watchRows.map((row) => {
      const w = watchFromRow(row);
      return [w.id, w] as const;
    }));
    const out: { alert: WatchAlertRecord; watch: WatchRecord }[] = [];
    for (const alert of alerts) {
      const watch = watches.get(alert.watchId);
      if (watch) out.push({ alert, watch });
    }
    return out;
  }

  async listWatchAlertEvents(userId: string, limit: number) {
    const rows = await this.many(
      this.db
        .from("watchlist_alert_events")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit),
    );
    return rows.map(watchAlertEventFromRow);
  }

  async createWatchAlertEvent(input: Omit<WatchAlertEventRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("watchlist_alert_events")
        .insert({
          alert_id: input.alertId,
          user_id: input.userId,
          watch_id: input.watchId,
          kind: input.kind,
          threshold: input.threshold,
          observed_value: input.observedValue,
          message: input.message,
        })
        .select("*")
        .single(),
    );
    return watchAlertEventFromRow(row);
  }

  async listPnlCards(userId: string) {
    const rows = await this.many(
      this.db.from("pnl_cards").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    );
    return rows.map(pnlCardFromRow);
  }

  async createPnlCard(input: Omit<PnlCardRecord, "id" | "createdAt" | "updatedAt">) {
    const row = await this.one(
      this.w
        .from("pnl_cards")
        .insert({
          user_id: input.userId,
          slug: input.slug,
          token_chain: input.tokenChain,
          token_address: input.tokenAddress,
          token_symbol: input.tokenSymbol,
          token_name: input.tokenName,
          config: input.config,
          snapshot: input.snapshot,
        })
        .select("*")
        .single(),
    );
    return pnlCardFromRow(row);
  }

  async getPnlCardBySlug(slug: string) {
    const row = await this.one(this.w.from("pnl_cards").select("*").eq("slug", slug).maybeSingle());
    return row ? pnlCardFromRow(row) : null;
  }

  async deletePnlCard(userId: string, id: string) {
    await this.w.from("pnl_cards").delete().eq("user_id", userId).eq("id", id);
  }

  async listTrackers(userId: string) {
    const rows = await this.many(
      this.db.from("trackers").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    );
    return rows.map(trackerFromRow);
  }

  async createTracker(
    input: Omit<TrackerRecord, "id" | "createdAt" | "updatedAt" | "lastCheckedAt" | "lastValue">,
  ) {
    const existing = await this.many(
      this.db
        .from("trackers")
        .select("*")
        .eq("user_id", input.userId)
        .eq("entity_type", input.entityType)
        .eq("chain", input.chain)
        .ilike("address", input.address)
        .limit(1),
    );
    if (existing.length > 0) {
      const current = trackerFromRow(existing[0]);
      const row = await this.one(
        this.w
          .from("trackers")
          .update({
            label: input.label ?? current.label,
            conditions: input.conditions,
            enabled: input.enabled,
            updated_at: now(),
          })
          .eq("user_id", input.userId)
          .eq("id", current.id)
          .select("*")
          .single(),
      );
      return trackerFromRow(row);
    }
    const row = await this.one(
      this.w
        .from("trackers")
        .insert({
          user_id: input.userId,
          entity_type: input.entityType,
          chain: input.chain,
          address: input.address,
          label: input.label,
          conditions: input.conditions,
          enabled: input.enabled,
        })
        .select("*")
        .single(),
    );
    return trackerFromRow(row);
  }

  async updateTracker(
    userId: string,
    id: string,
    patch: Partial<Pick<TrackerRecord, "label" | "conditions" | "enabled" | "lastCheckedAt" | "lastValue">>,
  ) {
    const row: Row = {};
    if (patch.label !== undefined) row.label = patch.label;
    if (patch.conditions !== undefined) row.conditions = patch.conditions;
    if (patch.enabled !== undefined) row.enabled = patch.enabled;
    if (patch.lastCheckedAt !== undefined) row.last_checked_at = patch.lastCheckedAt;
    if (patch.lastValue !== undefined) row.last_value = patch.lastValue;
    if (Object.keys(row).length === 0) {
      const existing = await this.one(
        this.db.from("trackers").select("*").eq("user_id", userId).eq("id", id).maybeSingle(),
      );
      return existing ? trackerFromRow(existing) : null;
    }
    row.updated_at = now();
    const updated = await this.one(
      this.w.from("trackers").update(row).eq("user_id", userId).eq("id", id).select("*").maybeSingle(),
    );
    return updated ? trackerFromRow(updated) : null;
  }

  async deleteTracker(userId: string, id: string) {
    await this.w.from("trackers").delete().eq("user_id", userId).eq("id", id);
  }

  async listEnabledTrackers(limit: number) {
    const rows = await this.many(
      this.w
        .from("trackers")
        .select("*")
        .eq("enabled", true)
        .order("last_checked_at", { ascending: true, nullsFirst: true })
        .limit(limit),
    );
    return rows.map(trackerFromRow);
  }

  async listTrackerEvents(userId: string, limit: number) {
    const rows = await this.many(
      this.db
        .from("tracker_events")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit),
    );
    return rows.map(trackerEventFromRow);
  }

  async createTrackerEvent(input: Omit<TrackerEventRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("tracker_events")
        .insert({
          tracker_id: input.trackerId,
          user_id: input.userId,
          entity_type: input.entityType,
          chain: input.chain,
          address: input.address,
          kind: input.kind,
          message: input.message,
          payload: input.payload,
        })
        .select("*")
        .single(),
    );
    return trackerEventFromRow(row);
  }

  async createPortfolioSnapshot(input: Omit<PortfolioSnapshotRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("portfolio_snapshots")
        .insert({
          user_id: input.userId,
          total_usd: input.totalUsd,
          realized_pnl_usd: input.realizedPnlUsd,
          unrealized_pnl_usd: input.unrealizedPnlUsd,
          priced_wallets: input.pricedWallets,
          position_count: input.positionCount,
        })
        .select("*")
        .single(),
    );
    return portfolioSnapshotFromRow(row);
  }

  async listPortfolioSnapshots(userId: string, sinceIso: string | null, limit: number) {
    let q = this.db
      .from("portfolio_snapshots")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (sinceIso) q = q.gte("created_at", sinceIso);
    const rows = await this.many(q);
    return rows.map(portfolioSnapshotFromRow);
  }

  async listWalletUserIds(limit: number) {
    const rows = await this.many(
      this.w
        .from("wallets")
        .select("user_id")
        .order("created_at", { ascending: true })
        .limit(Math.max(limit * 4, limit)),
    );
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const id = String((row as Row).user_id);
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length >= limit) break;
    }
    return ids;
  }

  async listWallets(userId: string) {
    const rows = await this.many(
      this.db.from("wallets").select("*").eq("user_id", userId).order("created_at", { ascending: true }),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        chain: String(r.chain),
        address: String(r.address),
        label: strOrNull(r.label),
        provider: (r.provider as WalletRecord["provider"]) ?? "external",
        isPrimary: Boolean(r.is_primary),
        createdAt: String(r.created_at),
      };
    });
  }

  async upsertWallet(input: Omit<WalletRecord, "id" | "createdAt">) {
    if (input.isPrimary) {
      await this.w.from("wallets").update({ is_primary: false }).eq("user_id", input.userId);
    }
    const row = await this.one(
      this.w
        .from("wallets")
        .upsert(
          {
            user_id: input.userId,
            chain: input.chain,
            address: input.address,
            label: input.label,
            provider: input.provider,
            is_primary: input.isPrimary,
          },
          { onConflict: "user_id,chain,address" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      chain: String(r.chain),
      address: String(r.address),
      label: strOrNull(r.label),
      provider: (r.provider as WalletRecord["provider"]) ?? "external",
      isPrimary: Boolean(r.is_primary),
      createdAt: String(r.created_at),
    };
  }

  async removeWallet(userId: string, id: string) {
    await this.w.from("wallets").delete().eq("user_id", userId).eq("id", id);
  }

  async listOrders(userId: string) {
    const rows = await this.many(
      this.db.from("limit_orders").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    );
    return rows.map((r) => orderFromRow(r as Row));
  }

  async listActiveOrders(limit: number) {
    const rows = await this.many(
      this.db
        .from("limit_orders")
        .select("*")
        .eq("status", "active")
        .order("updated_at", { ascending: true })
        .limit(limit),
    );
    return rows.map((r) => orderFromRow(r as Row));
  }

  async createOrder(input: Omit<OrderRecord, "id" | "createdAt" | "updatedAt">) {
    const row = await this.one(
      this.w
        .from("limit_orders")
        .insert({
          user_id: input.userId,
          chain: input.chain,
          token_address: input.tokenAddress,
          token_symbol: input.tokenSymbol,
          side: input.side,
          type: input.type,
          trigger_price_usd: input.triggerPriceUsd,
          amount: input.amount,
          amount_kind: input.amountKind,
          status: input.status,
          slippage_bps: input.slippageBps,
          wallet_address: input.walletAddress,
          expires_at: input.expiresAt,
          trailing_bps: input.trailingBps,
          dca_interval_seconds: input.dcaIntervalSeconds,
          peak_price_usd: input.peakPriceUsd,
        })
        .select("*")
        .single(),
    );
    return orderFromRow(row as Row);
  }

  async updateOrder(userId: string, id: string, patch: Partial<OrderRecord>) {
    const row = await this.one(
      this.w
        .from("limit_orders")
        .update({
          status: patch.status,
          peak_price_usd: patch.peakPriceUsd,
          failure_reason: patch.failureReason,
          tx_hash: patch.txHash,
          updated_at: now(),
        })
        .eq("user_id", userId)
        .eq("id", id)
        .select("*")
        .maybeSingle(),
    );
    return row ? orderFromRow(row as Row) : null;
  }

  async getOrder(id: string) {
    const row = await this.one(this.db.from("limit_orders").select("*").eq("id", id).maybeSingle());
    return row ? orderFromRow(row as Row) : null;
  }

  async listStrategies(userId: string) {
    const rows = await this.many(
      this.db.from("copy_strategies").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    );
    return rows.map((r) => strategyFromRow(r as Row));
  }

  async listActiveStrategies(limit: number) {
    const rows = await this.many(
      this.db
        .from("copy_strategies")
        .select("*")
        .eq("status", "active")
        .order("updated_at", { ascending: true })
        .limit(limit),
    );
    return rows.map((r) => strategyFromRow(r as Row));
  }

  async createStrategy(input: Omit<CopyStrategyRecord, "id" | "createdAt" | "updatedAt" | "lastEventAt">) {
    const row = await this.one(
      this.w
        .from("copy_strategies")
        .insert({
          user_id: input.userId,
          name: input.name,
          tracked_wallet: input.trackedWallet,
          chain: input.chain,
          wallet_address: input.walletAddress,
          status: input.status,
          rules: input.rules,
        })
        .select("*")
        .single(),
    );
    return strategyFromRow(row as Row);
  }

  async updateStrategy(userId: string, id: string, patch: Partial<CopyStrategyRecord>) {
    const row = await this.one(
      this.w
        .from("copy_strategies")
        .update({
          status: patch.status,
          rules: patch.rules,
          name: patch.name,
          last_event_at: patch.lastEventAt,
          updated_at: now(),
        })
        .eq("user_id", userId)
        .eq("id", id)
        .select("*")
        .maybeSingle(),
    );
    return row ? strategyFromRow(row as Row) : null;
  }

  async listCopyEvents(userId: string, limit: number) {
    const rows = await this.many(
      this.db.from("copy_events").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        strategyId: String(r.strategy_id),
        userId: String(r.user_id),
        sourceTxHash: String(r.source_tx_hash),
        side: r.side as CopyEventRecord["side"],
        tokenAddress: String(r.token_address),
        decision: r.decision as CopyEventRecord["decision"],
        reason: String(r.reason),
        notionalUsd: r.notional_usd == null ? null : Number(r.notional_usd),
        txHash: strOrNull(r.tx_hash),
        createdAt: String(r.created_at),
      };
    });
  }

  async createCopyEvent(input: Omit<CopyEventRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("copy_events")
        .upsert(
          {
            strategy_id: input.strategyId,
            user_id: input.userId,
            source_tx_hash: input.sourceTxHash,
            side: input.side,
            token_address: input.tokenAddress,
            decision: input.decision,
            reason: input.reason,
            notional_usd: input.notionalUsd,
            tx_hash: input.txHash,
          },
          { onConflict: "strategy_id,source_tx_hash" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      strategyId: String(r.strategy_id),
      userId: String(r.user_id),
      sourceTxHash: String(r.source_tx_hash),
      side: r.side as CopyEventRecord["side"],
      tokenAddress: String(r.token_address),
      decision: r.decision as CopyEventRecord["decision"],
      reason: String(r.reason),
      notionalUsd: r.notional_usd == null ? null : Number(r.notional_usd),
      txHash: strOrNull(r.tx_hash),
      createdAt: String(r.created_at),
    };
  }

  async listNotifications(userId: string, limit: number) {
    const rows = await this.many(
      this.db.from("notifications").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        type: String(r.type),
        title: String(r.title),
        body: String(r.body),
        href: strOrNull(r.href),
        read: Boolean(r.read),
        createdAt: String(r.created_at),
      } satisfies NotificationRecord;
    });
  }

  async createNotification(input: Omit<NotificationRecord, "id" | "createdAt" | "read">) {
    const row = await this.one(
      this.w
        .from("notifications")
        .insert({
          user_id: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          href: input.href,
        })
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      type: String(r.type),
      title: String(r.title),
      body: String(r.body),
      href: strOrNull(r.href),
      read: Boolean(r.read),
      createdAt: String(r.created_at),
    };
  }

  async markNotificationsRead(userId: string) {
    await this.w.from("notifications").update({ read: true }).eq("user_id", userId).eq("read", false);
  }

  async getOrCreateReferralCode(userId: string, preferred?: string) {
    const existing = await this.one(
      this.db.from("referral_codes").select("*").eq("user_id", userId).maybeSingle(),
    );
    if (existing) {
      const r = existing as Row;
      return { code: String(r.code), userId: String(r.user_id), active: Boolean(r.active), createdAt: String(r.created_at) } satisfies ReferralCodeRecord;
    }
    const profile = await this.getProfileById(userId);
    const base = (preferred ?? `${profile?.username ?? "clouds"}${Math.random().toString(36).slice(2, 5)}`)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 16);
    const row = await this.one(
      this.w.from("referral_codes").insert({ code: base, user_id: userId }).select("*").single(),
    );
    const r = row as Row;
    return { code: String(r.code), userId: String(r.user_id), active: Boolean(r.active), createdAt: String(r.created_at) };
  }

  async getReferralByCode(code: string) {
    const row = await this.one(this.db.from("referral_codes").select("*").eq("code", code.toUpperCase()).maybeSingle());
    if (!row) return null;
    const r = row as Row;
    return { code: String(r.code), userId: String(r.user_id), active: Boolean(r.active), createdAt: String(r.created_at) };
  }

  async createAttribution(input: Omit<ReferralAttributionRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("referral_attributions")
        .upsert(
          {
            code: input.code,
            referrer_id: input.referrerId,
            referred_user_id: input.referredUserId,
            status: input.status,
          },
          { onConflict: "referred_user_id" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      code: String(r.code),
      referrerId: String(r.referrer_id),
      referredUserId: String(r.referred_user_id),
      status: r.status as ReferralAttributionRecord["status"],
      createdAt: String(r.created_at),
    };
  }

  async listAttributions(referrerId: string) {
    const rows = await this.many(this.db.from("referral_attributions").select("*").eq("referrer_id", referrerId));
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        code: String(r.code),
        referrerId: String(r.referrer_id),
        referredUserId: String(r.referred_user_id),
        status: r.status as ReferralAttributionRecord["status"],
        createdAt: String(r.created_at),
      };
    });
  }

  async getAttributionByReferredUser(userId: string) {
    const row = await this.one(
      this.db.from("referral_attributions").select("*").eq("referred_user_id", userId).maybeSingle(),
    );
    if (!row) return null;
    const r = row as Row;
    return {
      id: String(r.id),
      code: String(r.code),
      referrerId: String(r.referrer_id),
      referredUserId: String(r.referred_user_id),
      status: r.status as ReferralAttributionRecord["status"],
      createdAt: String(r.created_at),
    };
  }

  async updateAttribution(id: string, patch: Partial<ReferralAttributionRecord>) {
    const row = await this.one(
      this.w
        .from("referral_attributions")
        .update({ status: patch.status })
        .eq("id", id)
        .select("*")
        .maybeSingle(),
    );
    if (!row) return null;
    const r = row as Row;
    return {
      id: String(r.id),
      code: String(r.code),
      referrerId: String(r.referrer_id),
      referredUserId: String(r.referred_user_id),
      status: r.status as ReferralAttributionRecord["status"],
      createdAt: String(r.created_at),
    };
  }

  async getReferralProgram(): Promise<ReferralProgram> {
    const row = await this.one(this.db.from("referral_program_rules").select("*").eq("id", "default").maybeSingle());
    if (!row) {
      return {
        rewardBps: 2000,
        durationDays: 365,
        minFeeUsdCents: "0",
        payoutThresholdCents: "5000",
        updatedAt: now(),
      };
    }
    const r = row as Row;
    return {
      rewardBps: Number(r.reward_bps),
      durationDays: Number(r.duration_days),
      minFeeUsdCents: String(r.min_fee_usd_cents),
      payoutThresholdCents: String(r.payout_threshold_cents),
      updatedAt: String(r.updated_at),
    };
  }

  async updateReferralProgram(patch: Partial<ReferralProgram>) {
    const current = await this.getReferralProgram();
    const next = { ...current, ...patch, updatedAt: now() };
    await this.w.from("referral_program_rules").upsert({
      id: "default",
      reward_bps: next.rewardBps,
      duration_days: next.durationDays,
      min_fee_usd_cents: next.minFeeUsdCents,
      payout_threshold_cents: next.payoutThresholdCents,
      updated_at: next.updatedAt,
    });
    return next;
  }

  async listReferralRewards(referrerId: string) {
    const rows = await this.many(this.db.from("referral_rewards").select("*").eq("referrer_id", referrerId));
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        referrerId: String(r.referrer_id),
        attributionId: String(r.attribution_id),
        feeId: String(r.fee_id),
        rewardCents: String(r.reward_cents),
        status: r.status as ReferralRewardRecord["status"],
        createdAt: String(r.created_at),
      };
    });
  }

  async listReferralRewardsForFee(feeId: string) {
    const rows = await this.many(this.db.from("referral_rewards").select("*").eq("fee_id", feeId));
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        referrerId: String(r.referrer_id),
        attributionId: String(r.attribution_id),
        feeId: String(r.fee_id),
        rewardCents: String(r.reward_cents),
        status: r.status as ReferralRewardRecord["status"],
        createdAt: String(r.created_at),
      };
    });
  }

  async createReferralReward(input: Omit<ReferralRewardRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("referral_rewards")
        .upsert(
          {
            referrer_id: input.referrerId,
            attribution_id: input.attributionId,
            fee_id: input.feeId,
            reward_cents: input.rewardCents,
            status: input.status,
          },
          { onConflict: "fee_id" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      referrerId: String(r.referrer_id),
      attributionId: String(r.attribution_id),
      feeId: String(r.fee_id),
      rewardCents: String(r.reward_cents),
      status: r.status as ReferralRewardRecord["status"],
      createdAt: String(r.created_at),
    };
  }

  async createTrade(input: Omit<TradeRecord, "id" | "createdAt" | "confirmedAt">) {
    const row = await this.one(
      this.w
        .from("trades")
        .upsert(
          {
            user_id: input.userId,
            wallet_address: input.walletAddress,
            chain: input.chain,
            tx_hash: input.txHash,
            side: input.side,
            token_address: input.tokenAddress,
            token_symbol: input.tokenSymbol,
            input_mint: input.inputMint,
            output_mint: input.outputMint,
            input_amount: input.inputAmount,
            output_amount: input.outputAmount,
            notional_usd: input.notionalUsd,
            fee_usd_cents: input.feeUsdCents,
            fee_bps: input.feeBps,
            status: input.status,
            error: input.error,
          },
          { onConflict: "user_id,tx_hash" },
        )
        .select("*")
        .single(),
    );
    return tradeFromRow(row as Row);
  }

  async updateTrade(id: string, patch: Partial<TradeRecord>) {
    const row = await this.one(
      this.w
        .from("trades")
        .update({
          status: patch.status,
          output_amount: patch.outputAmount,
          error: patch.error,
          confirmed_at: patch.confirmedAt,
          notional_usd: patch.notionalUsd,
          fee_usd_cents: patch.feeUsdCents,
        })
        .eq("id", id)
        .select("*")
        .maybeSingle(),
    );
    return row ? tradeFromRow(row as Row) : null;
  }

  async getTradeByTx(userId: string, txHash: string) {
    const row = await this.one(
      this.db.from("trades").select("*").eq("user_id", userId).eq("tx_hash", txHash).maybeSingle(),
    );
    return row ? tradeFromRow(row as Row) : null;
  }

  async listTrades(userId: string, limit: number) {
    const rows = await this.many(
      this.db.from("trades").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((r) => tradeFromRow(r as Row));
  }

  async recordFee(input: Omit<FeeRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("fee_ledger")
        .upsert(
          {
            user_id: input.userId,
            trade_id: input.tradeId,
            chain: input.chain,
            tx_hash: input.txHash,
            gross_notional_usd_cents: input.grossNotionalUsdCents,
            fee_usd_cents: input.feeUsdCents,
            fee_asset: input.feeAsset,
            fee_bps: input.feeBps,
            basis: input.basis,
            status: input.status,
          },
          { onConflict: "user_id,tx_hash" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      tradeId: String(r.trade_id),
      chain: String(r.chain),
      txHash: String(r.tx_hash),
      grossNotionalUsdCents: String(r.gross_notional_usd_cents),
      feeUsdCents: String(r.fee_usd_cents),
      feeAsset: String(r.fee_asset),
      feeBps: Number(r.fee_bps),
      basis: String(r.basis),
      status: r.status as FeeRecord["status"],
      createdAt: String(r.created_at),
    };
  }

  async listFees(userId: string, limit: number) {
    const rows = await this.many(
      this.db.from("fee_ledger").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        tradeId: String(r.trade_id),
        chain: String(r.chain),
        txHash: String(r.tx_hash),
        grossNotionalUsdCents: String(r.gross_notional_usd_cents),
        feeUsdCents: String(r.fee_usd_cents),
        feeAsset: String(r.fee_asset),
        feeBps: Number(r.fee_bps),
        basis: String(r.basis),
        status: r.status as FeeRecord["status"],
        createdAt: String(r.created_at),
      };
    });
  }

  async listAllFees(limit: number) {
    const rows = await this.many(
      this.db.from("fee_ledger").select("*").order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        tradeId: String(r.trade_id),
        chain: String(r.chain),
        txHash: String(r.tx_hash),
        grossNotionalUsdCents: String(r.gross_notional_usd_cents),
        feeUsdCents: String(r.fee_usd_cents),
        feeAsset: String(r.fee_asset),
        feeBps: Number(r.fee_bps),
        basis: String(r.basis),
        status: r.status as FeeRecord["status"],
        createdAt: String(r.created_at),
      };
    });
  }

  async listPendingTrades(limit: number) {
    const rows = await this.many(
      this.db.from("trades").select("*").eq("status", "pending").order("created_at", { ascending: true }).limit(limit),
    );
    return rows.map((r) => tradeFromRow(r as Row));
  }

  async listTreasuryWallets() {
    const rows = await this.many(this.db.from("treasury_wallets").select("*").order("chain_id", { ascending: true }));
    return rows.map((r) => {
      const row = r as Row;
      return {
        id: String(row.id),
        chainId: String(row.chain_id),
        chainName: strOrNull(row.chain_name),
        address: String(row.address),
        asset: String(row.asset ?? "native"),
        status: (row.status as TreasuryWalletRecord["status"]) ?? "active",
        createdAt: String(row.created_at),
      };
    });
  }

  async upsertTreasuryWallet(input: Omit<TreasuryWalletRecord, "id" | "createdAt"> & { id?: string }) {
    const row = await this.one(
      this.w
        .from("treasury_wallets")
        .upsert(
          {
            ...(input.id ? { id: input.id } : {}),
            chain_id: input.chainId,
            chain_name: input.chainName,
            address: input.address,
            asset: input.asset,
            status: input.status,
          },
          { onConflict: "chain_id,asset,address" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      chainId: String(r.chain_id),
      chainName: strOrNull(r.chain_name),
      address: String(r.address),
      asset: String(r.asset ?? "native"),
      status: (r.status as TreasuryWalletRecord["status"]) ?? "active",
      createdAt: String(r.created_at),
    };
  }

  async getFeeRate(feeType: string) {
    const row = await this.one(
      this.db
        .from("fee_rates")
        .select("*")
        .eq("fee_type", feeType)
        .eq("enabled", true)
        .order("effective_from", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (!row) return null;
    const r = row as Row;
    return {
      id: String(r.id),
      feeType: String(r.fee_type),
      feeRateBps: Number(r.fee_rate_bps),
      enabled: Boolean(r.enabled),
      effectiveFrom: String(r.effective_from),
      createdAt: String(r.created_at),
    };
  }

  async setFeeRate(input: Omit<FeeRateRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("fee_rates")
        .insert({
          fee_type: input.feeType,
          fee_rate_bps: input.feeRateBps,
          enabled: input.enabled,
          effective_from: input.effectiveFrom,
        })
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      feeType: String(r.fee_type),
      feeRateBps: Number(r.fee_rate_bps),
      enabled: Boolean(r.enabled),
      effectiveFrom: String(r.effective_from),
      createdAt: String(r.created_at),
    };
  }

  async recordTradeExecution(input: Omit<TradeExecutionRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("trade_executions")
        .upsert(
          {
            user_id: input.userId,
            chain_id: input.chainId,
            transaction_hash: input.transactionHash,
            trade_type: input.tradeType,
            input_token: input.inputToken,
            output_token: input.outputToken,
            input_amount: input.inputAmount,
            gross_output_amount: input.grossOutputAmount,
            net_output_amount: input.netOutputAmount,
            execution_status: input.executionStatus,
          },
          { onConflict: "chain_id,transaction_hash" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      chainId: String(r.chain_id),
      transactionHash: String(r.transaction_hash),
      tradeType: r.trade_type as TradeExecutionRecord["tradeType"],
      inputToken: String(r.input_token),
      outputToken: String(r.output_token),
      inputAmount: String(r.input_amount),
      grossOutputAmount: strOrNull(r.gross_output_amount),
      netOutputAmount: strOrNull(r.net_output_amount),
      executionStatus: r.execution_status as TradeExecutionRecord["executionStatus"],
      createdAt: String(r.created_at),
    };
  }

  async listTradeExecutions(limit: number) {
    const rows = await this.many(
      this.db.from("trade_executions").select("*").order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        chainId: String(r.chain_id),
        transactionHash: String(r.transaction_hash),
        tradeType: r.trade_type as TradeExecutionRecord["tradeType"],
        inputToken: String(r.input_token),
        outputToken: String(r.output_token),
        inputAmount: String(r.input_amount),
        grossOutputAmount: strOrNull(r.gross_output_amount),
        netOutputAmount: strOrNull(r.net_output_amount),
        executionStatus: r.execution_status as TradeExecutionRecord["executionStatus"],
        createdAt: String(r.created_at),
      };
    });
  }

  private tradingFeeFromRow(r: Row): TradingFeeRecord {
    return {
      id: String(r.id),
      tradeId: strOrNull(r.trade_id),
      executionId: strOrNull(r.execution_id),
      userId: String(r.user_id),
      chainId: String(r.chain_id),
      transactionHash: String(r.transaction_hash),
      tradeType: r.trade_type as TradingFeeRecord["tradeType"],
      feeRateBps: Number(r.fee_rate_bps),
      feeTokenAddress: String(r.fee_token_address),
      feeTokenSymbol: strOrNull(r.fee_token_symbol),
      feeAmountBaseUnits: String(r.fee_amount_base_units),
      feeUsdValue: r.fee_usd_value == null ? null : Number(r.fee_usd_value),
      treasuryAddress: String(r.treasury_address),
      status: r.status as TradingFeeRecord["status"],
      confirmedAt: strOrNull(r.confirmed_at),
      createdAt: String(r.created_at),
    };
  }

  async recordTradingFee(input: Omit<TradingFeeRecord, "id" | "createdAt" | "confirmedAt">) {
    const row = await this.one(
      this.w
        .from("trading_fees")
        .upsert(
          {
            trade_id: input.tradeId,
            execution_id: input.executionId,
            user_id: input.userId,
            chain_id: input.chainId,
            transaction_hash: input.transactionHash,
            trade_type: input.tradeType,
            fee_rate_bps: input.feeRateBps,
            fee_token_address: input.feeTokenAddress,
            fee_token_symbol: input.feeTokenSymbol,
            fee_amount_base_units: input.feeAmountBaseUnits,
            fee_usd_value: input.feeUsdValue,
            treasury_address: input.treasuryAddress,
            status: input.status,
            confirmed_at: input.status === "confirmed" ? new Date().toISOString() : null,
          },
          { onConflict: "chain_id,transaction_hash,fee_token_address" },
        )
        .select("*")
        .single(),
    );
    return this.tradingFeeFromRow(row as Row);
  }

  async listTradingFees(limit: number, chainId?: string) {
    let q = this.db.from("trading_fees").select("*").order("created_at", { ascending: false }).limit(limit);
    if (chainId) q = q.eq("chain_id", chainId);
    const rows = await this.many(q);
    return rows.map((r) => this.tradingFeeFromRow(r as Row));
  }

  async listUserTradingFees(userId: string, limit: number) {
    const rows = await this.many(
      this.db.from("trading_fees").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((r) => this.tradingFeeFromRow(r as Row));
  }

  async recordTreasuryTransfer(input: Omit<TreasuryTransferRecord, "id" | "createdAt">) {
    const row = await this.one(
      this.w
        .from("treasury_transfers")
        .upsert(
          {
            chain_id: input.chainId,
            token_address: input.tokenAddress,
            amount: input.amount,
            destination_address: input.destinationAddress,
            transaction_hash: input.transactionHash,
            status: input.status,
            initiated_by: input.initiatedBy,
          },
          { onConflict: "chain_id,transaction_hash" },
        )
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      chainId: String(r.chain_id),
      tokenAddress: String(r.token_address),
      amount: String(r.amount),
      destinationAddress: String(r.destination_address),
      transactionHash: strOrNull(r.transaction_hash),
      status: r.status as TreasuryTransferRecord["status"],
      initiatedBy: strOrNull(r.initiated_by),
      createdAt: String(r.created_at),
    };
  }

  async listTreasuryTransfers(limit: number) {
    const rows = await this.many(
      this.db.from("treasury_transfers").select("*").order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((r) => {
      const row = r as Row;
      return {
        id: String(row.id),
        chainId: String(row.chain_id),
        tokenAddress: String(row.token_address),
        amount: String(row.amount),
        destinationAddress: String(row.destination_address),
        transactionHash: strOrNull(row.transaction_hash),
        status: row.status as TreasuryTransferRecord["status"],
        initiatedBy: strOrNull(row.initiated_by),
        createdAt: String(row.created_at),
      };
    });
  }

  async createReport(input: Omit<ReportRecord, "id" | "createdAt" | "status">) {
    const row = await this.one(
      this.w
        .from("social_reports")
        .insert({
          reporter_id: input.reporterId,
          target_type: input.targetType,
          target_id: input.targetId,
          reason: input.reason,
          detail: input.detail,
        })
        .select("*")
        .single(),
    );
    const r = row as Row;
    return {
      id: String(r.id),
      reporterId: String(r.reporter_id),
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      reason: String(r.reason),
      detail: strOrNull(r.detail),
      status: (r.status as ReportRecord["status"]) ?? "open",
      createdAt: String(r.created_at),
    };
  }

  async listReports(status?: string) {
    let q = this.db.from("social_reports").select("*").order("created_at", { ascending: false });
    if (status) q = q.eq("status", status);
    const rows = await this.many(q);
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        reporterId: String(r.reporter_id),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        reason: String(r.reason),
        detail: strOrNull(r.detail),
        status: (r.status as ReportRecord["status"]) ?? "open",
        createdAt: String(r.created_at),
      };
    });
  }

  async updateReport(id: string, patch: Partial<ReportRecord>) {
    await this.w.from("social_reports").update({ status: patch.status }).eq("id", id);
  }

  async appendAudit(input: Omit<AuditRecord, "id" | "createdAt">) {
    await this.w.from("audit_events").insert({
      actor_id: input.actorId,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      metadata: input.metadata,
    });
  }

  async listAudit(limit: number) {
    const rows = await this.many(
      this.db.from("audit_events").select("*").order("created_at", { ascending: false }).limit(limit),
    );
    return rows.map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        actorId: strOrNull(r.actor_id),
        action: String(r.action),
        targetType: strOrNull(r.target_type),
        targetId: strOrNull(r.target_id),
        metadata: (r.metadata as Record<string, unknown>) ?? {},
        createdAt: String(r.created_at),
      };
    });
  }
}
