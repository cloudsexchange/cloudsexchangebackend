import { CHAINS, mobulaBlockchain, shortAddress } from "@clouds/core";
import { birdeyeConfigured, birdeyePrices, birdeyeTokenOverview, birdeyeTrending, connectBirdeyeWs, type BirdeyeWsEvent } from "@/lib/birdeye";
import { startSolanaIndexer } from "@/lib/indexer/solana";
import { startRemoteSolanaIndexer } from "@/lib/market/remote-solana";
import { startPumpPortalFeed } from "@/lib/market/pumpportal";
import { publishEvmTrade, publishLiveEvents, startLiveBusConsumer } from "@/lib/market/live-bus";
import { startEvmIndexer, WRAPPED_NATIVE } from "@/lib/indexer/evm";
import { tokenPrices } from "@/lib/market/prices";
import { cached, cacheGet, cacheSet } from "@/lib/cache";
import { feedLeadership } from "@/lib/redis-leader";
import { dexDiscoveryPools, dexPairsForToken, dexTokenImages, dexTokenPrices } from "@/lib/market/dexscreener";
import { pumpFunCoinMeta } from "@/lib/market/pumpfun";
import { enqueueMobulaMeta, enqueueMobulaPrices, MOBULA_PRIORITY, readMobulaPrice, readMobulaStatsMeta } from "@/lib/market/mobula";
import { jupiterSolanaPrices } from "@/lib/market/jupiter";
import { UNISWAP_MAX_TOPICS, UniswapStreamFeed, uniswapTopic } from "@/lib/market/uniswap-stream";
import { geckoPools } from "@/lib/market/gecko";
import type { IntervalStats, DiscoveryInterval } from "@/lib/market/intervals";
import type { MarketPool, MarketToken, TokenDetail } from "@/lib/market/types";
import { displayMarketCap } from "@/lib/market/plausible";
import {
  hasValidMarketSignal,
  isMarketListEligible,
  isTrendingEligible,
  MAX_TRENDING_AGE_MS,
  sanitizeToken,
  trendingScore,
} from "@/lib/market/sanitize";

/**
 * Live market ingestion engine.
 *
 * One module-level store per server process. Sources:
 *  - Birdeye WebSocket (new pairs / new listings / price) when BIRDEYE_API_KEY set
 *  - Birdeye trending REST poll
 *  - DexScreener token profiles + boosts poll (new project announcements)
 *  - GeckoTerminal new_pools poll per chain (backfill + createdAt)
 *
 * Events are normalized into LiveToken, deduplicated by chain:address, and
 * fanned out to SSE subscribers in ~300ms batches. The store is best-effort:
 * provider failures degrade gracefully and never throw to callers.
 */

export interface LiveToken {
  chain: string;
  tokenAddress: string;
  poolAddress: string | null;
  dex: string | null;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  /** Token units (UI). When known, MC/FDV are recomputed on every live price
   * tick instead of only when a provider poll lands. */
  circulatingSupply?: number | null;
  totalSupply?: number | null;
  liquidityUsd: number | null;
  volume: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  change: { m5: number | null; m15: number | null; m30: number | null; h1: number | null; h6: number | null; h24: number | null };
  txns: { m5: { buys: number; sells: number }; h1: { buys: number; sells: number }; h24: { buys: number; sells: number } };
  createdAt: string | null;
  discoveredAt: string;
  updatedAt: string;
  source: string;
  boosted: boolean;
  holders: number | null;
  launchpad: string | null;
  /** Recent price ticks (oldest→newest, capped) powering live sparklines. */
  priceHistory?: number[];
  /** Trade-buffer-derived stats for provider-missing intervals (attached at emit time). */
  intervals?: IntervalStats;
  /** Sanitizer verdict: verified = price+valuation+flow; partial = some data; unverified = none. */
  dataQuality?: "verified" | "partial" | "unverified";
  /** Names of provider fields rejected during sanitization (never raw values). */
  qualityFlags?: string[];
}

/** A single observed swap, decoded from a chain-level indexer event. */
export interface LiveTrade {
  chain: string;
  tokenAddress: string;
  poolAddress: string | null;
  txHash: string;
  side: "buy" | "sell";
  priceUsd: number | null;
  volumeUsd: number | null;
  baseAmount: number | null;
  quoteAmount: number | null;
  wallet: string | null;
  /** Provider/chain event time (ISO). */
  timestamp: string;
  /** When our ingestion pipeline received it (ISO). */
  ingestedAt: string;
}

export interface LiveEvent {
  type: "upsert" | "remove" | "stats" | "trade";
  token?: LiveToken;
  trade?: LiveTrade;
  stats?: { tokens: number; providers: Record<string, string>; counters?: LiveCounters };
}

export interface LiveCounters {
  chainEvents: number;
  tradesEmitted: number;
  duplicateTrades: number;
  indexerErrors: number;
  /** Price ticks accepted into the store (any source). */
  priceUpdates: number;
  /** Store merges where the computed market cap actually changed. */
  marketCapUpdates: number;
  lastChainEventAt: string | null;
  avgIngestMs: number | null;
}

export interface ProviderStatus {
  name: string;
  configured: boolean;
  status: "connecting" | "open" | "polling" | "error" | "off";
  lastEventAt: string | null;
  detail?: string;
}

const MAX_TOKENS = 2500;
/**
 * Provider feature flags (MARKET_DATA_*). All default ON except Helius,
 * which is OFF: it burned ~1M credits/day and PumpPortal/Mobula cover its
 * role. Set MARKET_DATA_DISABLE_HELIUS=false only with a funded plan.
 */
const MARKET_FLAGS = {
  // Helius is OFF unless explicitly re-enabled — same rule as the worker's
  // SOLANA_INDEXER_RPC_ENABLED. MARKET_DATA_DISABLE_HELIUS=true forces off.
  disableHelius:
    process.env.SOLANA_INDEXER_RPC_ENABLED !== "true" ||
    ["1", "true", "yes", "on"].includes((process.env.MARKET_DATA_DISABLE_HELIUS ?? "").trim().toLowerCase()),
  enableMobula: process.env.MARKET_DATA_ENABLE_MOBULA !== "false",
  enablePumpportal: process.env.MARKET_DATA_ENABLE_PUMPPORTAL !== "false",
  enableUniswap: process.env.MARKET_DATA_ENABLE_UNISWAP !== "false",
  enableJupiter: process.env.MARKET_DATA_ENABLE_JUPITER !== "false",
};
const FLUSH_MS = Math.max(100, Math.min(2_000, Number(process.env.MARKET_DATA_SSE_FLUSH_MS) || 300));

/**
 * Activity tiers — derived from real swap flow, never page views.
 *
 *  hot:  ≥3 swaps in the trailing 60s          → ~1s effective freshness
 *  warm: a swap within the last 10 minutes     → seconds-level freshness
 *  cold: everything else                       → minute-level freshness
 *
 * Tiers gate provider enrichment cooldowns and are reported in liveStats so
 * the cost report can show the hot/warm/cold split. They never remove a
 * token from discovery — every token stays in the store and snapshot.
 */
export type ActivityTier = "hot" | "warm" | "cold";

interface ActivityWindow {
  /** Epoch ms when the current 60s counting window started. */
  windowStart: number;
  count: number;
  lastTradeAt: number;
}

const ACTIVITY_WINDOW_MS = 60_000;
const WARM_ACTIVITY_MS = 10 * 60_000;
const HOT_MIN_SWAPS = 3;
const MAX_ACTIVITY_KEYS = 4_000;
const activity = new Map<string, ActivityWindow>();

function noteTokenActivity(key: string, at = Date.now()): void {
  const entry = activity.get(key);
  if (!entry || at - entry.windowStart >= ACTIVITY_WINDOW_MS) {
    activity.set(key, { windowStart: at, count: 1, lastTradeAt: at });
  } else {
    entry.count += 1;
    entry.lastTradeAt = at;
  }
  if (activity.size > MAX_ACTIVITY_KEYS) {
    const cutoff = at - WARM_ACTIVITY_MS;
    for (const [k, v] of activity) if (v.lastTradeAt < cutoff) activity.delete(k);
  }
}

export function activityTier(key: string, at = Date.now()): ActivityTier {
  const entry = activity.get(key);
  if (!entry) return "cold";
  if (entry.count >= HOT_MIN_SWAPS && at - entry.windowStart < ACTIVITY_WINDOW_MS) return "hot";
  if (at - entry.lastTradeAt <= WARM_ACTIVITY_MS) return "warm";
  return "cold";
}

export function activityTiers(): { hot: number; warm: number; cold: number } {
  const now = Date.now();
  const tiers = { hot: 0, warm: 0, cold: 0 };
  for (const key of store.keys()) tiers[activityTier(key, now)] += 1;
  return tiers;
}

const store = new Map<string, LiveToken>();
const listeners = new Set<(events: LiveEvent[]) => void>();
/** Feed-leadership handle, set by ensureLiveFeed — the bus publisher gate. */
let leaderHandle: { isLeader: () => boolean } | null = null;
const pending = new Map<string, LiveToken>();
const pendingTrades: LiveTrade[] = [];
/** Recent trades per token key — powers instant trade feeds and dedupe. */
const tradeBuffer = new Map<string, LiveTrade[]>();
const MAX_TRADES_PER_TOKEN = 60;
const MAX_TRADE_BUFFER_KEYS = 800;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
let statsTimer: ReturnType<typeof setInterval> | null = null;
/** In-flight warm-snapshot read; lets cold API requests wait briefly for it. */
let seedPromise: Promise<void> | null = null;

const counters: LiveCounters = {
  chainEvents: 0,
  tradesEmitted: 0,
  duplicateTrades: 0,
  indexerErrors: 0,
  priceUpdates: 0,
  marketCapUpdates: 0,
  lastChainEventAt: null,
  avgIngestMs: null,
};

export interface ProviderMetrics {
  requests: number;
  errors: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastLatencyMs: number | null;
}

/** Per-provider upstream call outcomes — feeds the public providers health route. */
const providerMetrics = new Map<string, ProviderMetrics>();

export function noteProviderRequest(name: string, ok: boolean, latencyMs?: number | null): void {
  const entry = providerMetrics.get(name) ?? {
    requests: 0,
    errors: 0,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastLatencyMs: null,
  };
  entry.requests += 1;
  if (ok) {
    entry.lastSuccessAt = new Date().toISOString();
    if (latencyMs != null && Number.isFinite(latencyMs)) entry.lastLatencyMs = Math.round(latencyMs);
  } else {
    entry.errors += 1;
    entry.lastErrorAt = new Date().toISOString();
  }
  providerMetrics.set(name, entry);
}

export function providerMetricsSnapshot(): Record<string, ProviderMetrics> {
  return Object.fromEntries(providerMetrics);
}
const ingestSamples: number[] = [];
/** Solana swaps are produced by the standalone Railway worker, not this process. */
const externalSolanaIndexer = process.env.SOLANA_INDEXER_MODE === "external";
function noteChainEvent(ingestMs?: number) {
  counters.chainEvents += 1;
  counters.lastChainEventAt = new Date().toISOString();
  if (ingestMs != null && Number.isFinite(ingestMs)) {
    ingestSamples.push(ingestMs);
    if (ingestSamples.length > 200) ingestSamples.shift();
    counters.avgIngestMs = Math.round(ingestSamples.reduce((a, b) => a + b, 0) / ingestSamples.length);
  }
}
export function noteIndexerError() {
  counters.indexerErrors += 1;
}

const providers = new Map<string, ProviderStatus>([
  ["birdeye", { name: "Birdeye", configured: birdeyeConfigured(), status: "off", lastEventAt: null }],
  ["dexscreener", { name: "DexScreener", configured: true, status: "polling", lastEventAt: null }],
  ["geckoterminal", { name: "GeckoTerminal", configured: true, status: "polling", lastEventAt: null }],
  ["helius", { name: "Helius", configured: externalSolanaIndexer || Boolean(process.env.HELIUS_API_KEY), status: "off", lastEventAt: null }],
  ["pumpportal", { name: "PumpPortal", configured: true, status: "off", lastEventAt: null }],
  ["alchemy", { name: "Alchemy", configured: Boolean(process.env.ALCHEMY_API_KEY), status: "off", lastEventAt: null }],
  ["uniswap", { name: "Uniswap", configured: Boolean(process.env.UNISWAP_API_KEY?.trim()), status: "off", lastEventAt: null }],
  ["jupiter", { name: "Jupiter", configured: true, status: "off", lastEventAt: null }],
]);

function keyOf(chain: string, address: string) {
  return `${chain}:${address.toLowerCase()}`;
}

function emptyVolume() {
  return { m5: null, h1: null, h6: null, h24: null } as LiveToken["volume"];
}
function emptyChange() {
  return { m5: null, m15: null, m30: null, h1: null, h6: null, h24: null } as LiveToken["change"];
}
function emptyTxns() {
  return {
    m5: { buys: 0, sells: 0 },
    h1: { buys: 0, sells: 0 },
    h24: { buys: 0, sells: 0 },
  } as LiveToken["txns"];
}

function poolToLive(pool: MarketPool, source: string): LiveToken {
  // Sanitize at the provider boundary: pool payloads enter the store from here.
  return sanitizeToken({
    chain: pool.chain,
    tokenAddress: pool.baseToken.address,
    poolAddress: pool.poolAddress,
    dex: pool.dex,
    name: pool.baseToken.name,
    symbol: pool.baseToken.symbol,
    imageUrl: pool.imageUrl ?? null,
    priceUsd: pool.priceUsd,
    marketCapUsd: pool.marketCapUsd,
    fdvUsd: pool.fdvUsd,
    liquidityUsd: pool.liquidityUsd,
    volume: pool.volume,
    change: pool.change,
    txns: pool.txns,
    createdAt: pool.createdAt,
    discoveredAt: pool.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source,
    boosted: false,
    holders: null,
    launchpad: null,
  });
}

function definedEntries(source: object | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!source) return out;
  for (const [key, value] of Object.entries(source)) {
    if (value != null) out[key] = value as number;
  }
  return out;
}

function merge(existing: LiveToken | undefined, incoming: Partial<LiveToken> & { chain: string; tokenAddress: string }): LiveToken {
  const now = new Date().toISOString();
  const base: LiveToken = existing ?? {
    chain: incoming.chain,
    tokenAddress: incoming.tokenAddress,
    poolAddress: null,
    dex: null,
    name: incoming.symbol ?? incoming.tokenAddress.slice(0, 6),
    symbol: incoming.symbol ?? "?",
    imageUrl: null,
    priceUsd: null,
    marketCapUsd: null,
    fdvUsd: null,
    liquidityUsd: null,
    volume: emptyVolume(),
    change: emptyChange(),
    txns: emptyTxns(),
    createdAt: null,
    discoveredAt: now,
    updatedAt: now,
    source: incoming.source ?? "unknown",
    boosted: false,
    holders: null,
    launchpad: null,
  };
  // Never let an older/emptier payload wipe fresher fields: only overwrite
  // non-null incoming values, and prefer the provider with the richer record.
  const pick = <T>(next: T | null | undefined, prev: T | null | undefined) => (next != null ? next : prev ?? null);
  // Placeholder metadata ("?", empty) must never overwrite a real symbol/name
  // learned from another provider — that is how unrelated tickers used to win.
  const meta = (v: string | null | undefined): string | null =>
    v == null || v.trim() === "" || v.trim() === "?" ? null : v;
  // Validate incoming market fields BEFORE they can displace verified values.
  // The candidate overlays incoming values on the base so cross-field checks
  // (market cap vs FDV) still work; a rejected incoming value falls back to
  // the last verified base value instead of nulling both.
  const candidate = sanitizeToken({
    ...base,
    priceUsd: incoming.priceUsd ?? base.priceUsd,
    marketCapUsd: incoming.marketCapUsd ?? base.marketCapUsd,
    fdvUsd: incoming.fdvUsd ?? base.fdvUsd,
    liquidityUsd: incoming.liquidityUsd ?? base.liquidityUsd,
    volume: { ...base.volume, ...definedEntries(incoming.volume) } as LiveToken["volume"],
    change: { ...base.change, ...definedEntries(incoming.change) } as LiveToken["change"],
    txns: incoming.txns ?? base.txns,
  });
  const priceUsd = incoming.priceUsd != null ? candidate.priceUsd ?? base.priceUsd : base.priceUsd;
  // Market cap and FDV must move with EVERY price tick — Birdeye WS ticks and
  // on-chain swaps only carry priceUsd, so deriving the valuation here is what
  // makes MC update per trade instead of waiting for the next provider poll.
  // Supply comes from provider metadata when known, otherwise implied from the
  // last verified valuation (mc / oldPrice). An explicit provider marketCapUsd
  // still wins — it is the authoritative pair figure.
  const circSupplyForMc = pick(incoming.circulatingSupply, base.circulatingSupply);
  const totalSupplyForFdv = pick(incoming.totalSupply, base.totalSupply);
  const impliedMcSupply =
    base.marketCapUsd != null && base.priceUsd != null && base.priceUsd > 0
      ? base.marketCapUsd / base.priceUsd
      : null;
  const impliedFdvSupply =
    base.fdvUsd != null && base.priceUsd != null && base.priceUsd > 0
      ? base.fdvUsd / base.priceUsd
      : null;
  const mcSupply = circSupplyForMc != null && circSupplyForMc > 0 ? circSupplyForMc : impliedMcSupply;
  const fdvSupply = totalSupplyForFdv != null && totalSupplyForFdv > 0 ? totalSupplyForFdv : impliedFdvSupply;
  const derivedMarketCap =
    mcSupply != null && priceUsd != null && priceUsd > 0 ? mcSupply * priceUsd : null;
  const derivedFdv =
    fdvSupply != null && priceUsd != null && priceUsd > 0 ? fdvSupply * priceUsd : null;
  // When a verified supply is known, price × supply is the authoritative MC.
  // Provider marketCapUsd snapshots lag by their poll cadence (~30-45s) and
  // used to overwrite the live-derived figure on every enrich, producing the
  // 30-second sawtooth. Provider MC remains the fallback for tokens whose
  // supply is still unknown (only implied supply available).
  const verifiedCircSupply = circSupplyForMc != null && circSupplyForMc > 0;
  const verifiedTotalSupply = totalSupplyForFdv != null && totalSupplyForFdv > 0;
  const marketCapUsd =
    verifiedCircSupply && derivedMarketCap != null
      ? derivedMarketCap
      : incoming.marketCapUsd != null
        ? candidate.marketCapUsd ?? derivedMarketCap ?? base.marketCapUsd
        : derivedMarketCap ?? base.marketCapUsd;
  const fdvUsd =
    verifiedTotalSupply && derivedFdv != null
      ? derivedFdv
      : incoming.fdvUsd != null
        ? candidate.fdvUsd ?? derivedFdv ?? base.fdvUsd
        : derivedFdv ?? base.fdvUsd;
  if (incoming.priceUsd != null && priceUsd !== base.priceUsd) counters.priceUpdates += 1;
  if (marketCapUsd !== base.marketCapUsd) counters.marketCapUpdates += 1;
  const liquidityUsd = incoming.liquidityUsd != null ? candidate.liquidityUsd ?? base.liquidityUsd : base.liquidityUsd;

  const volume = { ...base.volume };
  for (const key of Object.keys(volume) as (keyof LiveToken["volume"])[]) {
    if (incoming.volume?.[key] != null) volume[key] = candidate.volume[key] ?? base.volume[key];
  }
  const change = { ...base.change };
  for (const key of Object.keys(change) as (keyof LiveToken["change"])[]) {
    if (incoming.change?.[key] != null) change[key] = candidate.change[key] ?? base.change[key];
  }

  // Append validated price ticks to a capped history for live sparklines.
  let priceHistory = base.priceHistory;
  const nextPrice = incoming.priceUsd != null ? candidate.priceUsd : null;
  if (nextPrice != null) {
    const last = priceHistory?.[priceHistory.length - 1];
    if (last == null || Math.abs(nextPrice - last) / last > 0.0005) {
      priceHistory = [...(priceHistory ?? []), nextPrice].slice(-40);
    }
  }

  // Freshness tracks verified market data, not merely any provider touch:
  // a corrupt payload that gets rejected must not make a stale row look fresh.
  const marketRefreshed =
    (incoming.priceUsd != null && candidate.priceUsd != null) ||
    (incoming.marketCapUsd != null && candidate.marketCapUsd != null) ||
    (incoming.fdvUsd != null && candidate.fdvUsd != null);

  const merged = sanitizeToken({
    ...base,
    poolAddress: pick(incoming.poolAddress, base.poolAddress),
    dex: pick(incoming.dex, base.dex),
    name: meta(pick(incoming.name, base.name)) ?? base.name,
    symbol: meta(pick(incoming.symbol, base.symbol)) ?? base.symbol,
    imageUrl: pick(incoming.imageUrl, base.imageUrl),
    priceUsd,
    marketCapUsd,
    fdvUsd,
    circulatingSupply: pick(incoming.circulatingSupply, base.circulatingSupply),
    totalSupply: pick(incoming.totalSupply, base.totalSupply),
    liquidityUsd,
    volume,
    change,
    txns: incoming.txns != null ? candidate.txns : base.txns,
    createdAt: pick(incoming.createdAt, base.createdAt),
    discoveredAt: base.discoveredAt,
    updatedAt: existing == null || marketRefreshed ? now : base.updatedAt,
    source: incoming.source ?? base.source,
    boosted: base.boosted || incoming.boosted === true,
    holders: pick(incoming.holders, base.holders),
    launchpad: pick(incoming.launchpad, base.launchpad),
    priceHistory,
  });
  // The final record holds only validated fields, so re-deriving flags from it
  // would always be empty. Carry the flags raised while validating this touch
  // (with the sanitized final verdict) so diagnostics and snapshots can tell
  // which rows had provider fields rejected.
  return candidate.qualityFlags?.length
    ? { ...merged, qualityFlags: [...new Set([...candidate.qualityFlags, ...merged.qualityFlags])] }
    : merged;
}

function enqueue(token: LiveToken) {
  store.set(keyOf(token.chain, token.tokenAddress), token);
  pending.set(keyOf(token.chain, token.tokenAddress), token);
  prune();
  scheduleFlush();
}

function prune() {
  if (store.size <= MAX_TOKENS) return;
  // Drop oldest-updated entries beyond the cap.
  const entries = [...store.entries()].sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
  for (const [key] of entries.slice(0, store.size - MAX_TOKENS)) {
    store.delete(key);
    pending.delete(key);
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (pending.size === 0 && pendingTrades.length === 0) return;
    const events: LiveEvent[] = [
      ...[...pending.values()].map((token) => ({
        type: "upsert" as const,
        token: { ...token, intervals: liveIntervalStats(token.chain, token.tokenAddress) },
      })),
      ...pendingTrades.splice(0).map((trade) => ({ type: "trade" as const, trade })),
    ];
    pending.clear();
    // Fan the batch out to the shared Redis stream so SSE subscribers on
    // non-leader instances receive the same live events. The local store is
    // already warm via enqueue(); this only replicates the notification.
    if (leaderHandle?.isLeader()) publishLiveEvents(events);
    if (listeners.size === 0) return;
    for (const listener of listeners) {
      try { listener(events); } catch { /* subscriber error must not break ingestion */ }
    }
  }, FLUSH_MS);
}

/**
 * Record an observed on-chain swap. Updates the token's price/txn counters,
 * buffers the print for SSE subscribers, and returns the stored trade.
 * Idempotent per (chain, txHash, token, side) within the buffer window.
 */
export function recordLiveTrade(trade: LiveTrade, options: { aggregate?: boolean } = {}): LiveTrade | null {
  const aggregate = options.aggregate !== false;
  const key = keyOf(trade.chain, trade.tokenAddress);
  noteTokenActivity(key);
  const list = tradeBuffer.get(key) ?? [];
  if (list.some((t) => t.txHash === trade.txHash && t.side === trade.side && t.timestamp === trade.timestamp)) {
    counters.duplicateTrades += 1;
    return null;
  }
  list.unshift(trade);
  if (list.length > MAX_TRADES_PER_TOKEN) list.length = MAX_TRADES_PER_TOKEN;
  tradeBuffer.set(key, list);
  if (tradeBuffer.size > MAX_TRADE_BUFFER_KEYS) {
    const oldest = [...tradeBuffer.keys()].slice(0, tradeBuffer.size - MAX_TRADE_BUFFER_KEYS);
    for (const k of oldest) tradeBuffer.delete(k);
  }

  // Bus-replayed trades arrive alongside the leader's upsert, which already
  // carries the aggregated price/volume/txn/MC state. Re-aggregating here
  // would double-count every window on non-leader instances, so only the
  // trade tape is updated for those.
  if (!aggregate) {
    pendingTrades.push(trade);
    counters.tradesEmitted += 1;
    scheduleFlush();
    return trade;
  }

  // Locally ingested EVM prints are mirrored to Redis so REST routes on
  // sibling instances see the same live tail (Solana uses the worker's own
  // per-mint lists instead).
  publishEvmTrade(trade);

  // Keep the aggregate token state roughly in sync with observed flow.
  const existing = store.get(key);
  if (existing) {
    // Every observed swap counts toward each trailing window the provider
    // reports. Provider polls overwrite these windows with authoritative
    // values; between polls the counters reflect real on-chain activity.
    const inc = (window: { buys: number; sells: number }) => ({
      buys: window.buys + (trade.side === "buy" ? 1 : 0),
      sells: window.sells + (trade.side === "sell" ? 1 : 0),
    });
    const txns = {
      m5: inc(existing.txns.m5),
      h1: inc(existing.txns.h1),
      h24: inc(existing.txns.h24),
    };
    const vol = trade.volumeUsd;
    const volume = vol != null && Number.isFinite(vol)
      ? {
          m5: (existing.volume.m5 ?? 0) + vol,
          h1: (existing.volume.h1 ?? 0) + vol,
          h6: (existing.volume.h6 ?? 0) + vol,
          h24: (existing.volume.h24 ?? 0) + vol,
        }
      : existing.volume;
    // Market cap and FDV move with price. Prefer real token supplies learned
    // from provider metadata (MC = circSupply × price, FDV = totalSupply ×
    // price); when supplies are unknown, imply them from the last provider
    // snapshot (marketCap / price). Both keep the value real without
    // inventing a supply.
    const nextPrice = trade.priceUsd ?? existing.priceUsd;
    const circSupply =
      existing.circulatingSupply != null && Number.isFinite(existing.circulatingSupply) && existing.circulatingSupply > 0
        ? existing.circulatingSupply
        : null;
    const totalSupply =
      existing.totalSupply != null && Number.isFinite(existing.totalSupply) && existing.totalSupply > 0
        ? existing.totalSupply
        : null;
    const impliedSupply =
      circSupply == null && existing.marketCapUsd != null && existing.priceUsd != null && existing.priceUsd > 0
        ? existing.marketCapUsd / existing.priceUsd
        : null;
    const impliedFdvSupply =
      totalSupply == null && existing.fdvUsd != null && existing.priceUsd != null && existing.priceUsd > 0
        ? existing.fdvUsd / existing.priceUsd
        : null;
    const mcSupply = circSupply ?? impliedSupply;
    const fdvTokenSupply = totalSupply ?? impliedFdvSupply;
    const marketCapUsd =
      mcSupply != null && nextPrice != null ? mcSupply * nextPrice : undefined;
    const fdvUsd =
      fdvTokenSupply != null && nextPrice != null ? fdvTokenSupply * nextPrice : undefined;
    enqueue(merge(existing, {
      chain: trade.chain,
      tokenAddress: trade.tokenAddress,
      priceUsd: trade.priceUsd ?? existing.priceUsd ?? undefined,
      marketCapUsd,
      fdvUsd,
      poolAddress: trade.poolAddress ?? undefined,
      volume,
      txns,
      source: "chain",
    }));
  } else {
    // Unknown token — seed a stub so it appears in feeds and gets enriched.
    // Carry the observed print's price/size so the row ticks immediately
    // instead of waiting for the provider enrichment round-trip.
    enqueue(merge(undefined, {
      chain: trade.chain,
      tokenAddress: trade.tokenAddress,
      poolAddress: trade.poolAddress ?? undefined,
      priceUsd: trade.priceUsd ?? undefined,
      source: "chain",
    }));
  }

  pendingTrades.push(trade);
  counters.tradesEmitted += 1;
  scheduleFlush();
  return trade;
}

/**
 * Seed a token/pool discovered by a chain-level indexer before provider
 * metadata exists. The row is immediately visible in the discovery feeds with
 * the real on-chain creation time and pool address; `enrichAndStore` fills in
 * name, symbol, artwork, liquidity, and provider stats asynchronously.
 */
/**
 * Merge provider-resolved identity fields (name/symbol/logo/pool) into an
 * existing live-store entry. Called when the token detail route resolves
 * richer metadata than the feed had — this is what makes list avatars and
 * names update after a user opens a coin instead of staying blank.
 */
export function mergeLiveTokenMeta(chain: string, address: string, meta: Partial<LiveToken>): void {
  const key = keyOf(chain, address);
  const existing = store.get(key);
  if (!existing) return;
  enqueue(merge(existing, { ...meta, chain, tokenAddress: address }));
}

export function recordLiveDiscovery(input: {
  chain: string;
  tokenAddress: string;
  poolAddress: string | null;
  createdAt: string | null;
  source: string;
}): void {
  if (!input.tokenAddress) return;
  const key = keyOf(input.chain, input.tokenAddress);
  const existing = store.get(key);
  enqueue(merge(existing, {
    chain: input.chain,
    tokenAddress: input.tokenAddress,
    poolAddress: input.poolAddress ?? undefined,
    createdAt: input.createdAt ?? undefined,
    source: input.source,
  }));
  counters.chainEvents += 1;
  counters.lastChainEventAt = new Date().toISOString();
}

const INTERVAL_WINDOWS: { id: DiscoveryInterval; ms: number }[] = [
  { id: "1m", ms: 60_000 },
  { id: "5m", ms: 300_000 },
  { id: "30m", ms: 1_800_000 },
  { id: "1h", ms: 3_600_000 },
  { id: "24h", ms: 86_400_000 },
];

/**
 * Real per-interval metrics computed from the observed trade buffer. Used
 * for windows the market providers do not expose (1m everything, 30m
 * volume/txns). Returns {} when the token has no buffered trades.
 */
export function liveIntervalStats(chain: string, tokenAddress: string): IntervalStats {
  const trades = tradeBuffer.get(keyOf(chain, tokenAddress));
  if (!trades || trades.length === 0) return {};
  const now = Date.now();
  const partial = trades.length >= MAX_TRADES_PER_TOKEN;
  // Parse each timestamp once — this runs per token per /live response and
  // per SSE resync, so re-parsing inside every window loop was measurable.
  const stamped = trades.map((t) => ({ trade: t, ms: new Date(t.timestamp).getTime() }));
  const out: IntervalStats = {};
  for (const { id, ms: windowMs } of INTERVAL_WINDOWS) {
    const cutoff = now - windowMs;
    const inWindow = stamped.filter((s) => s.ms >= cutoff);
    if (inWindow.length === 0) continue;
    // Buffer is newest-first; first/last priced trade bracket the window move.
    const priced = inWindow.filter((s) => s.trade.priceUsd != null && s.trade.priceUsd > 0);
    let changePct: number | null = null;
    if (priced.length >= 2) {
      const newest = priced[0].trade.priceUsd!;
      const oldest = priced[priced.length - 1].trade.priceUsd!;
      if (oldest > 0) changePct = ((newest - oldest) / oldest) * 100;
    }
    const hasVolume = inWindow.some((s) => s.trade.volumeUsd != null);
    out[id] = {
      changePct,
      volumeUsd: hasVolume ? inWindow.reduce((sum, s) => sum + (s.trade.volumeUsd ?? 0), 0) : null,
      buys: inWindow.filter((s) => s.trade.side === "buy").length,
      sells: inWindow.filter((s) => s.trade.side === "sell").length,
      trades: inWindow.length,
      partial,
    };
  }
  return out;
}

/**
 * Minimal TokenDetail synthesized from the live ingestion store for tokens
 * the indexer observed on-chain but providers have not indexed yet. Without
 * this fallback the token route 404s and the terminal (chart included) never
 * renders for fresh launches. Returns null when the token is unknown so the
 * caller keeps its normal 404 behavior.
 */
export function liveTokenDetail(chain: string, address: string): TokenDetail | null {
  const stored = store.get(keyOf(chain, address));
  if (!stored) return null;
  const token = sanitizeToken(stored);
  const symbol = token.symbol && token.symbol !== "?" ? token.symbol : shortAddress(token.tokenAddress, 4, 4);
  const name = token.name && token.name !== "?" && token.name !== token.tokenAddress.slice(0, token.name.length)
    ? token.name
    : "Unnamed token";
  const marketToken: MarketToken = {
    chain,
    address: token.tokenAddress,
    name,
    symbol,
    decimals: null,
    imageUrl: token.imageUrl,
    priceUsd: token.priceUsd,
    fdvUsd: token.fdvUsd,
    marketCapUsd: token.marketCapUsd,
    liquidityUsd: token.liquidityUsd,
    volume24hUsd: token.volume.h24,
    totalSupply: token.totalSupply != null ? String(token.totalSupply) : null,
    coingeckoId: null,
  };
  const pool: MarketPool | null = token.poolAddress
    ? {
        chain,
        poolAddress: token.poolAddress,
        name: `${symbol} pool`,
        dex: token.dex ?? "onchain",
        baseToken: { address: token.tokenAddress, name, symbol },
        quoteToken: { address: "", name: "Quote asset", symbol: "QUOTE" },
        priceUsd: token.priceUsd,
        priceQuote: null,
        liquidityUsd: token.liquidityUsd,
        fdvUsd: token.fdvUsd,
        marketCapUsd: token.marketCapUsd,
        createdAt: token.createdAt,
        volume: token.volume,
        change: token.change,
        txns: token.txns,
        source: "dexscreener",
        imageUrl: token.imageUrl,
      }
    : null;
  return {
    token: marketToken,
    pools: pool ? [pool] : [],
    primaryPool: pool,
    pairs: pool ? [pool] : [],
    socials: [],
    websites: [],
    description: null,
    source: "Live chain feed",
  };
}

/** Recent buffered trades for a token (newest first) — REST backstop for SSE. */
export function recentTrades(chain: string, tokenAddress: string, limit = 50): LiveTrade[] {
  return (tradeBuffer.get(keyOf(chain, tokenAddress)) ?? []).slice(0, limit);
}

function setProvider(name: string, status: ProviderStatus["status"], detail?: string) {
  const existing = providers.get(name);
  if (existing) {
    existing.status = status;
    if (detail !== undefined) existing.detail = detail;
    if (status === "open" || status === "polling") existing.lastEventAt = new Date().toISOString();
  }
}

/** Subscribe to batched live events. Returns an unsubscribe function. */
export function subscribeLive(listener: (events: LiveEvent[]) => void): () => void {
  listeners.add(listener);
  ensureLiveFeed();
  // Send a stats snapshot immediately so clients know provider health.
  try {
    listener([{ type: "stats", stats: liveStats() }]);
  } catch { /* ignore */ }
  return () => { listeners.delete(listener); };
}

/**
 * Instant lookup inside the live ingestion store. Matches symbol, name,
 * token address, and pool address. Used by search so tokens discovered
 * seconds ago are findable before DexScreener indexes them.
 */
export function searchLive(query: string, limit = 20): LiveToken[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const exact = q.length >= 20;
  const out: LiveToken[] = [];
  for (const token of store.values()) {
    if (exact) {
      if (
        token.tokenAddress.toLowerCase() === q ||
        token.poolAddress?.toLowerCase() === q
      ) {
        out.push(token);
        if (out.length >= limit) break;
      }
      continue;
    }
    if (
      token.symbol.toLowerCase().includes(q) ||
      token.name.toLowerCase().includes(q)
    ) {
      out.push(token);
      if (out.length >= limit) break;
    }
  }
  // Most recently updated first.
  out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Never hand an out-of-band record (pre-fix snapshot or bus payload) to a
  // caller without the same validation the live snapshot applies.
  return out.slice(0, limit).map((t) => sanitizeToken(t));
}

export function liveStats() {
  return {
    tokens: store.size,
    trades: [...tradeBuffer.values()].reduce((sum, list) => sum + list.length, 0),
    listeners: listeners.size,
    activityTiers: activityTiers(),
    counters: { ...counters },
    providers: Object.fromEntries([...providers.values()].map((p) => [p.name.toLowerCase(), `${p.status}${p.detail ? `:${p.detail}` : ""}`])),
  };
}

export function providerStatuses(): ProviderStatus[] {
  return [...providers.values()];
}

/**
 * Operationally useful quality counters computed from the live store, so
 * health checks can distinguish "rows exist" from "rows are trustworthy and
 * fresh" without exposing any provider secrets. Computed on demand; the store
 * is capped at MAX_TOKENS and sanitizeToken is cheap.
 */
export function liveQualitySummary(now = Date.now()) {
  let verified = 0;
  let partial = 0;
  let unverified = 0;
  let stale = 0;
  let quarantined = 0;
  for (const raw of store.values()) {
    const token = sanitizeToken(raw, { preserveFlags: true });
    if (token.dataQuality === "verified") verified += 1;
    else if (token.dataQuality === "partial") partial += 1;
    else unverified += 1;
    if ((token.qualityFlags?.length ?? 0) > 0) quarantined += 1;
    const updated = new Date(token.updatedAt).getTime();
    if (!Number.isFinite(updated) || now - updated > MAX_TRENDING_AGE_MS) stale += 1;
  }
  return { total: store.size, verified, partial, unverified, stale, quarantined };
}

/**
 * Established majors (SOL/USDT/AVAX-style blue chips) enter the store through
 * provider polls but are not launches — on a trenches terminal they drown the
 * feeds. A token counts as established when its cap is huge AND it is old
 * enough that no launch-window view could legitimately contain it. Fresh
 * runners that moon past the cap inside the window stay visible.
 */
const MAJOR_MC_USD = 250_000_000;
const LAUNCH_WINDOW_MS = 7 * 24 * 3600_000;

function isEstablishedMajor(t: {
  marketCapUsd: number | null;
  fdvUsd: number | null;
  createdAt: string | null;
}): boolean {
  const cap = displayMarketCap(t.marketCapUsd, t.fdvUsd)?.value ?? null;
  if (cap == null || cap <= MAJOR_MC_USD) return false;
  const ms = t.createdAt ? new Date(t.createdAt).getTime() : NaN;
  // Unknown age cannot be proven a launch — big caps default to established.
  if (!Number.isFinite(ms)) return true;
  return Date.now() - ms > LAUNCH_WINDOW_MS;
}

/** Snapshot for initial page load. */
export function liveSnapshot(view: "new-pairs" | "new-pools" | "new-tokens" | "trenches" | "trending" | "callouts" | "all", limit = 200): LiveToken[] {
  const now = Date.now();
  // Final guard: even an old snapshot or an out-of-band write is cleaned
  // before it can reach an API response. Sanitization is idempotent.
  const all = [...store.values()]
    .map((t) => sanitizeToken(t, { preserveFlags: true }))
    .filter((t) => !isEstablishedMajor(t));
  // "New" views only cover pairs actually created recently. Established
  // blue chips stay in All/Trending instead of polluting launch feeds.
  const newCutoff = now - LAUNCH_WINDOW_MS;
  const createdAtMs = (token: LiveToken) => {
    const raw = token.createdAt ?? token.discoveredAt;
    const ms = raw ? new Date(raw).getTime() : NaN;
    return Number.isFinite(ms) ? ms : 0;
  };
  const verifiedLaunch = (token: LiveToken) =>
    token.poolAddress != null &&
    token.createdAt != null &&
    createdAtMs(token) >= newCutoff &&
    token.priceUsd != null &&
    token.dataQuality !== "unverified";
  const byNewest = (a: LiveToken, b: LiveToken) => createdAtMs(b) - createdAtMs(a);
  switch (view) {
    case "new-pairs":
      // A pair exists only when a poolAddress, an on-chain creation time and
      // a validated price were resolved. Unverified/ghost rows stay out.
      return all.filter(verifiedLaunch).sort(byNewest).slice(0, limit);
    case "new-pools":
      // Strictly the last 24 hours, so this stays a "just opened" view even
      // while the wider New Pairs feed covers a week.
      return all
        .filter((t) => verifiedLaunch(t) && createdAtMs(t) >= now - 24 * 3600_000)
        .sort(byNewest)
        .slice(0, limit);
    case "new-tokens":
      // Token launches — ranked by on-chain creation time. Announcements
      // without a verifiable creation time or validated price stay out.
      return all
        .filter((t) => t.createdAt != null && createdAtMs(t) >= newCutoff && t.priceUsd != null && t.dataQuality !== "unverified")
        .sort(byNewest)
        .slice(0, limit);
    case "all":
      // A general market list still requires a real, tradable pool. Rows
      // whose valuation arrived without any liquidity (e.g. a Gecko FDV-only
      // attachment with a null pool) stay out of rankings instead of topping
      // them; partial FDV rows with a live pool remain, labelled as FDV.
      return all
        .filter(isMarketListEligible)
        .sort((a, b) => (displayMarketCap(b.marketCapUsd, b.fdvUsd)?.value ?? 0) - (displayMarketCap(a.marketCapUsd, a.fdvUsd)?.value ?? 0))
        .slice(0, limit);
    case "trenches": {
      const fresh = all
        .filter((t) => t.priceUsd != null && t.dataQuality !== "unverified" && now - new Date(t.discoveredAt).getTime() < 2 * 3600_000)
        .sort(byNewest);
      const tradable = all.filter((t) => isTrendingEligible(t, now));
      const hot = [...tradable].sort((a, b) => (b.volume.h1 ?? 0) - (a.volume.h1 ?? 0)).slice(0, Math.floor(limit / 3));
      const gainers = [...tradable]
        .filter((t) => (t.change.h1 ?? 0) > 0)
        .sort((a, b) => (b.change.h1 ?? 0) - (a.change.h1 ?? 0))
        .slice(0, Math.floor(limit / 3));
      const seen = new Set<string>();
      return [...fresh, ...hot, ...gainers].filter((t) => {
        const k = keyOf(t.chain, t.tokenAddress);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).slice(0, limit);
    }
    case "callouts":
      return all
        .filter((t) => t.boosted && hasValidMarketSignal(t))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit);
    case "trending":
    default:
      return all
        .filter((t) => isTrendingEligible(t, now))
        .map((t) => ({ t, score: trendingScore(t) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((x) => x.t);
  }
}

/**
 * Ensure the live store has had a chance to hydrate from the shared snapshot
 * before serving a first response. Serverless instances are created cold and
 * the snapshot read is asynchronous; without this await a cold request can
 * return an empty list even while a warm snapshot exists, which renders as an
 * intermittent blank market page. Bounded so a slow Redis never stalls an API
 * request, and a no-op once this instance has any rows.
 */
export async function ensureLiveFeedReady(maxWaitMs = 1_500): Promise<void> {
  ensureLiveFeed();
  if (store.size > 0 || !seedPromise) return;
  await Promise.race([
    seedPromise,
    new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
  ]);
}

/* ------------------------------------------------------------------ */
/* Shared warm snapshot                                                */
/* ------------------------------------------------------------------ */

/**
 * Serverless instances each keep a private in-memory store, so a cold
 * instance used to render empty Trenches/Discover tables until polls and
 * enrichment repopulated it. Every instance periodically publishes the
 * union of its ranked views to Redis; cold instances hydrate their store
 * from that snapshot on boot so first paint already has real rows.
 * Volatile fields (priceHistory, intervals) are stripped — they are
 * recomputed locally and would bloat the payload.
 */
const SNAPSHOT_KEY = "marketsnapshot:v1";
const SNAPSHOT_TTL_S = 120;
const SNAPSHOT_WRITE_MS = 45_000;
const SNAPSHOT_MIN_TOKENS = 80;
const SNAPSHOT_VIEWS = ["all", "trenches", "trending", "new-pairs", "new-pools", "new-tokens", "callouts"] as const;

function snapshotTokens(): LiveToken[] {
  const seen = new Set<string>();
  const out: LiveToken[] = [];
  for (const view of SNAPSHOT_VIEWS) {
    for (const token of liveSnapshot(view, 250)) {
      const k = keyOf(token.chain, token.tokenAddress);
      if (seen.has(k)) continue;
      seen.add(k);
      const { priceHistory: _ph, intervals: _iv, ...rest } = token;
      out.push(rest as LiveToken);
    }
  }
  return out;
}

function hydrateFromSnapshot(tokens: LiveToken[]) {
  let added = 0;
  for (const raw of tokens) {
    // Snapshots persist for 120s across deploys: sanitize on the way in so a
    // pre-fix snapshot can never reintroduce corrupt values after release.
    // Already-recorded rejection flags are preserved for diagnostics.
    const token = sanitizeToken(raw, { preserveFlags: true });
    const k = keyOf(token.chain, token.tokenAddress);
    const existing = store.get(k);
    // Never let a stale snapshot overwrite fresher local state.
    if (existing && existing.updatedAt >= token.updatedAt) continue;
    store.set(k, token);
    added += 1;
  }
  if (added > 0) prune();
}

/**
 * Apply a batch relayed from the feed leader through the Redis event bus.
 * Upserts re-merge into the local store (idempotent — merge prefers
 * non-null provider fields); trades go through recordLiveTrade so buffer
 * dedupe and counter updates behave identically to locally ingested prints.
 */
function applyBusBatch(events: LiveEvent[]) {
  for (const event of events) {
    if (event.type === "upsert" && event.token) {
      const t = event.token;
      enqueue(merge(store.get(keyOf(t.chain, t.tokenAddress)), t));
    } else if (event.type === "trade" && event.trade) {
      // The paired upsert in the same batch already carries the leader's
      // aggregated state — buffer the print for the tape without recounting.
      recordLiveTrade(event.trade, { aggregate: false });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Feed orchestration                                                  */
/* ------------------------------------------------------------------ */

const FEED_CHAINS = CHAINS.filter((c) => c.marketNetwork !== null && c.status !== "coming_soon").map((c) => c.id);
const WS_CHAINS = ["solana", "base", "ethereum"];

function extractAddress(raw: Record<string, unknown>): string | null {
  for (const key of ["address", "mint", "tokenAddress", "baseAddress", "token_address", "contractAddress"]) {
    const value = raw[key];
    if (typeof value === "string" && value.length >= 20) return value;
  }
  const nested = raw.data ?? raw.token ?? raw.pair;
  if (nested && typeof nested === "object") return extractAddress(nested as Record<string, unknown>);
  return null;
}

/** In-flight and recent enrichment attempts — one lookup per token at a time. */
const enrichInflight = new Map<string, Promise<void>>();
const enrichLastTry = new Map<string, number>();
const ENRICH_COOLDOWN_MS = 10_000;

export async function enrichAndStore(chain: string, address: string, source: string, hint?: Partial<LiveToken>) {
  if (!address || address.length < 20) return;
  const key = keyOf(chain, address);
  const existing = store.get(key);
  if (existing && existing.priceUsd != null && Date.now() - new Date(existing.updatedAt).getTime() < 20_000) return;
  // A burst of trades/discovery events for the same token must not fan out
  // into parallel provider lookups — dedupe in-flight work and cool down
  // retries for tokens providers have not priced yet.
  const inflight = enrichInflight.get(key);
  if (inflight) return inflight;
  // Activity-aware cooldown: hot tokens re-enrich every few seconds, warm
  // every ~12s, and already-priced cold tokens only every ~45s. Tokens with
  // no price yet always get the fast path so new launches resolve quickly.
  const tier = activityTier(key);
  const cooldownMs =
    tier === "hot" ? 4_000 : tier === "warm" ? 12_000 : existing?.priceUsd != null ? 45_000 : ENRICH_COOLDOWN_MS;
  const lastTry = enrichLastTry.get(key) ?? 0;
  if (Date.now() - lastTry < cooldownMs) return;
  enrichLastTry.set(key, Date.now());
  if (enrichLastTry.size > 5_000) {
    const cutoff = Date.now() - ENRICH_COOLDOWN_MS * 10;
    for (const [k, at] of enrichLastTry) if (at < cutoff) enrichLastTry.delete(k);
  }
  const promise = (async () => {
  const addressKey = address.toLowerCase();
  // Fetch the pair list once: the metadata loader and the volatile-stats merge
  // below both need it, and calling dexPairsForToken twice per enrichment
  // doubled DexScreener traffic on the hottest path.
  const dexStarted = Date.now();
  const dexPairs = await dexPairsForToken(address)
    .then((pairs) => {
      noteProviderRequest("dexscreener", true, Date.now() - dexStarted);
      return pairs;
    })
    .catch((error) => {
      noteProviderRequest("dexscreener", false, Date.now() - dexStarted);
      throw error;
    })
    .catch(() => []);
  const wanted = addressKey;
  const dexPool =
    dexPairs.find(
      (p) => p.chain === chain && p.baseToken.address.toLowerCase() === wanted,
    ) ?? null;
  // Worker-written batch price snapshot (~90s refresh for tracked tokens).
  // Fetched outside the 120s metadata cache — price must stay fresh. Only
  // used when newer than the stored record so it never regresses a live price.
  const mobulaPricePromise = MARKET_FLAGS.enableMobula
    ? readMobulaPrice(chain, address).catch(() => null)
    : Promise.resolve(null);
  // Stable identity metadata (name/symbol/logo/pool/holders/launchpad) is
  // cached in Redis so every serverless instance shares one provider lookup
  // instead of each re-calling Birdeye/DexScreener — this is what made new
  // tokens take minutes to show names and logos. Volatile market stats are
  // deliberately excluded and always read from the freshest pair lookup.
  const [meta, mobulaPrice] = await Promise.all([
    cached(
    `enrichmeta:${chain}:${addressKey}`,
    120,
    async () => {
      const birdeyeStarted = Date.now();
      const [overview, mobulaMeta, pumpFun] = await Promise.all([
        birdeyeConfigured()
          ? birdeyeTokenOverview(chain, address)
              .then((value) => {
                noteProviderRequest("birdeye", true, Date.now() - birdeyeStarted);
                return value;
              })
              .catch(() => {
                noteProviderRequest("birdeye", false, Date.now() - birdeyeStarted);
                return null;
              })
          : Promise.resolve(null),
        // Redis read of worker-written Mobula data — not an API call, so it is
        // deliberately not counted in provider request metrics. Real Mobula
        // API usage is reported by the worker heartbeat instead.
        readMobulaStatsMeta(chain, address).catch(() => null),
        // pump.fun's own record + IPFS metadata is the authoritative identity
        // source for bonding-curve launches — providers index them minutes
        // later, which is why pfps/names used to lag or never resolve.
        chain === "solana"
          ? pumpFunCoinMeta(address)
              .then((value) => {
                noteProviderRequest("pumpfun", value != null);
                return value;
              })
              .catch(() => {
                noteProviderRequest("pumpfun", false);
                return null;
              })
          : Promise.resolve(null),
      ]);
      // DexScreener's token-pairs endpoint returns pairs where the tracked token
      // can sit on either side. Only trust pairs where it is the base token —
      // otherwise baseToken.name/symbol describe a different asset entirely
      // (every row collapsing to the quote asset, e.g. AVAX/POL/WETH).
      return {
        name: pumpFun?.name ?? overview?.name ?? dexPool?.baseToken.name ?? mobulaMeta?.name ?? null,
        symbol: pumpFun?.symbol ?? overview?.symbol ?? dexPool?.baseToken.symbol ?? mobulaMeta?.symbol ?? null,
        imageUrl: pumpFun?.imageUrl ?? overview?.logo ?? dexPool?.imageUrl ?? mobulaMeta?.imageUrl ?? null,
        poolAddress: dexPool?.poolAddress ?? mobulaMeta?.poolAddress ?? null,
        dex: dexPool?.dex ?? null,
        createdAt: pumpFun?.createdAt ?? overview?.createdAt ?? dexPool?.createdAt ?? mobulaMeta?.createdAt ?? null,
        launchpad: overview?.launchpad ?? mobulaMeta?.launchpad ?? (pumpFun ? "pump.fun" : null),
        holders: overview?.holderCount ?? mobulaMeta?.holders ?? null,
        marketCapUsd: overview?.marketCapUsd ?? dexPool?.marketCapUsd ?? mobulaMeta?.marketCapUsd ?? null,
        fdvUsd: overview?.fdvUsd ?? dexPool?.fdvUsd ?? mobulaMeta?.fdvUsd ?? null,
        circulatingSupply: overview?.supply.circulating ?? null,
        totalSupply: overview?.supply.total ?? null,
        liquidityUsd: overview?.liquidityUsd ?? dexPool?.liquidityUsd ?? mobulaMeta?.liquidityUsd ?? null,
      };
    },
    600,
    ).catch(() => null),
    mobulaPricePromise,
  ]);
  const m = meta?.value ?? null;
  // pump.fun mints have a canonical fixed supply of 1B tokens. Seeding it as
  // soon as the launchpad is known lets MC/FDV track the live price from the
  // first swap instead of showing "—" until provider metadata lands.
  const launchSignal = `${m?.launchpad ?? ""} ${dexPool?.dex ?? ""} ${hint?.dex ?? ""} ${existing?.launchpad ?? ""}`.toLowerCase();
  const pumpFunSupply =
    chain === "solana" && /pump/.test(launchSignal) ? 1_000_000_000 : null;
  // Mobula batch price counts only when its observation is newer than the
  // stored record's last update — otherwise the live trade price wins.
  const mobulaFresh =
    mobulaPrice != null &&
    (existing?.updatedAt == null || mobulaPrice.at > existing.updatedAt)
      ? mobulaPrice
      : null;
  const incoming: Partial<LiveToken> & { chain: string; tokenAddress: string } = {
    chain,
    tokenAddress: address,
    source,
    poolAddress: hint?.poolAddress ?? m?.poolAddress ?? dexPool?.poolAddress ?? existing?.poolAddress ?? null,
    dex: hint?.dex ?? m?.dex ?? dexPool?.dex ?? existing?.dex ?? null,
    name: m?.name ?? dexPool?.baseToken.name ?? existing?.name,
    symbol: m?.symbol ?? dexPool?.baseToken.symbol ?? existing?.symbol,
    imageUrl: m?.imageUrl ?? dexPool?.imageUrl ?? existing?.imageUrl ?? null,
    priceUsd: dexPool?.priceUsd ?? mobulaFresh?.priceUsd ?? existing?.priceUsd ?? null,
    marketCapUsd: dexPool?.marketCapUsd ?? m?.marketCapUsd ?? mobulaFresh?.marketCapUsd ?? existing?.marketCapUsd ?? null,
    fdvUsd: dexPool?.fdvUsd ?? m?.fdvUsd ?? mobulaFresh?.fdvUsd ?? existing?.fdvUsd ?? null,
    circulatingSupply: m?.circulatingSupply ?? pumpFunSupply ?? existing?.circulatingSupply ?? null,
    totalSupply: m?.totalSupply ?? pumpFunSupply ?? existing?.totalSupply ?? null,
    liquidityUsd: dexPool?.liquidityUsd ?? m?.liquidityUsd ?? mobulaFresh?.liquidityUsd ?? existing?.liquidityUsd ?? null,
    volume: dexPool ? dexPool.volume : existing?.volume,
    change: dexPool ? dexPool.change : existing?.change,
    txns: dexPool ? dexPool.txns : existing?.txns,
    createdAt: m?.createdAt ?? dexPool?.createdAt ?? existing?.createdAt ?? null,
    boosted: hint?.boosted ?? existing?.boosted ?? false,
    holders: m?.holders ?? existing?.holders ?? null,
    launchpad: m?.launchpad ?? existing?.launchpad ?? null,
  };
  const merged = merge(existing, incoming);
  // If providers still can't identify this token, queue a background Mobula
  // enrichment — never blocks the feed; the result lands in Redis and is
  // picked up on the next enrichmeta refresh.
  const metaPlaceholder =
    merged.symbol === "?" ||
    merged.imageUrl == null ||
    merged.name === merged.symbol ||
    merged.name === merged.tokenAddress.slice(0, 6);
  if (metaPlaceholder) {
    void enqueueMobulaMeta(chain, address, MOBULA_PRIORITY.missingMeta).catch(() => undefined);
  }
  enqueue(merged);
  })().finally(() => {
    enrichInflight.delete(key);
  });
  enrichInflight.set(key, promise);
  return promise;
}

function priceFromRaw(raw: Record<string, unknown>): number | null {
  for (const key of ["price", "priceUsd", "value", "usdPrice", "price_usd"]) {
    const value = raw[key];
    const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
  }
  const nested = raw.data ?? raw.token ?? raw.price;
  if (nested && typeof nested === "object") return priceFromRaw(nested as Record<string, unknown>);
  return null;
}

function onBirdeyeEvent(event: BirdeyeWsEvent) {
  const p = providers.get("birdeye");
  if (p) p.lastEventAt = new Date().toISOString();
  const address = extractAddress(event.raw);
  if (!address) return;
  // Price ticks update the stored record directly — no REST enrichment.
  if (event.kind === "price") {
    const price = priceFromRaw(event.raw);
    if (price == null) return;
    const existing = store.get(keyOf(event.chain, address));
    if (!existing) return;
    enqueue(merge(existing, { chain: event.chain, tokenAddress: address, priceUsd: price, source: "birdeye" }));
    return;
  }
  void enrichAndStore(event.chain, address, "birdeye", { dex: "birdeye" });
}

async function pollDexProfiles() {
  try {
    // One batched, cached read of announced/boosted tokens already carries
    // their best pair (price, volume, liquidity, artwork). No per-token calls.
    const dexStarted = Date.now();
    const pools = await dexDiscoveryPools()
      .then((value) => {
        noteProviderRequest("dexscreener", true, Date.now() - dexStarted);
        return value;
      })
      .catch((error) => {
        noteProviderRequest("dexscreener", false, Date.now() - dexStarted);
        throw error;
      });
    for (const pool of pools) {
      // Boosted/profiled lists include blue chips — they are not launches and
      // would dominate MC-sorted views, so they never enter the store.
      if (isEstablishedMajor({
        marketCapUsd: pool.marketCapUsd,
        fdvUsd: pool.fdvUsd,
        createdAt: pool.createdAt,
      })) continue;
      const key = keyOf(pool.chain, pool.baseToken.address);
      const existing = store.get(key);
      enqueue(merge(existing, {
        ...poolToLive(pool, "dexscreener"),
        boosted: pool.boosted === true,
      }));
    }
    setProvider("dexscreener", "polling", pools.length ? `${pools.length} tokens` : "no new profiles");
  } catch (error) {
    setProvider("dexscreener", "error", error instanceof Error ? error.message.slice(0, 80) : "poll failed");
  }
}

async function pollBirdeyeTrending() {
  if (!birdeyeConfigured()) { setProvider("birdeye", "off"); return; }
  try {
    const birdeyeStarted = Date.now();
    const tokens = await birdeyeTrending(100)
      .then((value) => {
        noteProviderRequest("birdeye", true, Date.now() - birdeyeStarted);
        return value;
      })
      .catch((error) => {
        noteProviderRequest("birdeye", false, Date.now() - birdeyeStarted);
        throw error;
      });
    for (const t of tokens) {
      if (!t.address) continue;
      // Birdeye trending is dominated by majors — skip established caps so
      // launch feeds stay launches.
      if (isEstablishedMajor({
        marketCapUsd: t.marketCapUsd ?? null,
        fdvUsd: t.fdvUsd ?? null,
        // Trending rows carry no creation time — big caps count as established.
        createdAt: null,
      })) continue;
      enqueue(merge(store.get(keyOf(t.chain, t.address)), {
        chain: t.chain,
        tokenAddress: t.address,
        source: "birdeye",
        name: t.name ?? undefined,
        symbol: t.symbol ?? undefined,
        imageUrl: t.logo ?? undefined,
        priceUsd: t.priceUsd,
        marketCapUsd: t.marketCapUsd,
        fdvUsd: t.fdvUsd,
        liquidityUsd: t.liquidityUsd,
        volume: { ...emptyVolume(), h24: t.volume24hUsd },
        change: { ...emptyChange(), h24: t.priceChange24h },
        txns: {
          ...emptyTxns(),
          h24: { buys: t.buys24h ?? 0, sells: t.sells24h ?? 0 },
        },
      }));
    }
    setProvider("birdeye", "polling");
  } catch (error) {
    setProvider("birdeye", "error", error instanceof Error ? error.message.slice(0, 80) : "poll failed");
  }
}

// New-pool polling rotates through chains so the free tier is never burst.
// Every chain is covered within a few minutes; DexScreener fills the gaps
// instantly with announced launches.
let geckoChainCursor = 0;
const GECKO_LIVE_BATCH = 3;
function nextGeckoChains(): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.min(GECKO_LIVE_BATCH, FEED_CHAINS.length); i++) {
    out.push(FEED_CHAINS[geckoChainCursor % FEED_CHAINS.length]);
    geckoChainCursor += 1;
  }
  return out;
}

async function pollGeckoNewPools() {
  try {
    const geckoStarted = Date.now();
    const results = await Promise.allSettled(nextGeckoChains().map((chain) => geckoPools(chain, "new", 1)));
    const geckoOk = results.some((r) => r.status === "fulfilled");
    noteProviderRequest("geckoterminal", geckoOk, Date.now() - geckoStarted);
    const collected: MarketPool[] = [];
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      collected.push(...result.value.slice(0, 40));
    }
    // GeckoTerminal new-pool rows usually have no logo. Resolve missing
    // artwork in one batched DexScreener lookup instead of leaving rows bare.
    const missing = collected.filter((pool) => !pool.imageUrl).slice(0, 90);
    if (missing.length > 0) {
      const images = await dexTokenImages(missing.map((pool) => pool.baseToken.address)).catch(() => []);
      const byKey = new Map(images.map((item) => [`${item.chain}:${item.address.toLowerCase()}`, item.imageUrl]));
      for (const pool of collected) {
        if (pool.imageUrl) continue;
        const image = byKey.get(`${pool.chain}:${pool.baseToken.address.toLowerCase()}`);
        if (image) pool.imageUrl = image;
      }
    }
    for (const pool of collected) enqueue(poolToLive(pool, "geckoterminal"));
    setProvider("geckoterminal", "polling", collected.length ? `${collected.length} pools` : undefined);
  } catch (error) {
    setProvider("geckoterminal", "error", error instanceof Error ? error.message.slice(0, 80) : "poll failed");
  }
}

/** Idempotent feed bootstrap. Safe to call from every request. */
export function ensureLiveFeed() {
  if (started) return;
  started = true;

  // Leader election: exactly one warm instance polls providers and holds
  // the expensive upstream sockets. Everyone else serves the shared
  // snapshot + worker feed, so provider API calls stop multiplying by
  // instance count.
  const feedLeader = feedLeadership((leader) => {
    if (leader) startLeaderFeeds();
    else stopLeaderFeeds();
  });
  leaderHandle = feedLeader;

  // Tail the leader's event stream so this instance's SSE subscribers and
  // store see the same live batches the leader emits locally. The leader
  // skips consumption — it already delivered those events.
  startLiveBusConsumer({
    isLeader: () => feedLeader.isLeader(),
    active: () => listeners.size > 0,
    onBatch: applyBusBatch,
  });

  // Warm start: seed this instance's store from the shared Redis snapshot
  // published by warmer instances, then keep publishing our own view union
  // so the next cold start is never empty either.
  seedPromise = cacheGet<LiveToken[]>(SNAPSHOT_KEY)
    .then((seed) => {
      if (seed?.length) hydrateFromSnapshot(seed);
    })
    .catch(() => undefined);

  // Recurring work every instance performs: publish the warm snapshot and,
  // when this instance is NOT the upstream leader, re-hydrate from it so
  // provider-sourced fields stay fresh without duplicating provider calls.
  const timers: ReturnType<typeof setInterval>[] = [
    setInterval(() => {
      // Only well-populated instances publish — a cold instance must not
      // overwrite a good snapshot with its half-warm store.
      if (store.size < SNAPSHOT_MIN_TOKENS) return;
      void cacheSet(SNAPSHOT_KEY, snapshotTokens(), SNAPSHOT_TTL_S).catch(() => undefined);
    }, SNAPSHOT_WRITE_MS),
    setInterval(() => {
      if (feedLeader.isLeader()) return;
      void cacheGet<LiveToken[]>(SNAPSHOT_KEY)
        .then((seed) => { if (seed?.length) hydrateFromSnapshot(seed); })
        .catch(() => undefined);
    }, 60_000),
  ];

  // Chain-level indexers (best-effort, auto-reconnect inside each adapter).
  // Helius streams Solana DEX transactions -> decoded swap prints + new mints.
  // Alchemy streams EVM factory PairCreated logs -> new pool detection.
  // In external mode the Railway worker owns the Helius socket and this process
  // only consumes its Redis feed, so the same swap is never ingested twice.
  if (externalSolanaIndexer) {
    startRemoteSolanaIndexer({
      active: () => listeners.size > 0,
      onTrade: (trade) => {
        // ingestedAt is the worker's publish timestamp — this measures
        // Redis publish -> this instance receiving the event.
        const publishedMs = trade.ingestedAt ? new Date(trade.ingestedAt).getTime() : NaN;
        noteChainEvent(Number.isFinite(publishedMs) ? Date.now() - publishedMs : undefined);
        recordLiveTrade(trade);
      },
      onToken: (chain, address, source) => void enrichAndStore(chain, address, source),
      onDiscovery: (event) => {
        recordLiveDiscovery({
          chain: event.chain,
          tokenAddress: event.tokenAddress,
          poolAddress: event.poolAddress,
          createdAt: event.at != null ? new Date(event.at).toISOString() : null,
          source: `helius-worker:${event.type.toLowerCase()}`,
        });
        void enrichAndStore("solana", event.tokenAddress, "helius-worker");
      },
      onStatus: (status, detail) => {
        if (status === "open") setProvider("helius", "open", detail);
        else if (status === "connecting") setProvider("helius", "connecting", detail);
        else if (status === "error") setProvider("helius", "error", detail);
        else setProvider("helius", "polling", detail ?? "external worker");
      },
      onWorkerHealth: (health, fresh) => {
        // The worker owns the PumpPortal socket in external mode, so this
        // process must surface the worker's feed state instead of reporting
        // "off" just because no local key is configured.
        if (!fresh || !health) {
          setProvider("pumpportal", "error", "external worker heartbeat unavailable");
          return;
        }
        const note = health.pumpportal ?? "";
        const configured =
          typeof health.pumpportalKeyConfigured === "boolean"
            ? health.pumpportalKeyConfigured
            : note.length > 0;
        const blocked =
          typeof health.pumppointerTradeBlocked === "boolean"
            ? health.pumppointerTradeBlocked
            : /blocked|funded|>= ?0\.02/i.test(note);
        if (health.feeds?.pumpportal === true) {
          setProvider(
            "pumpportal",
            "open",
            !configured
              ? "external worker feed — discovery live; PUMPPORTAL_API_KEY not set on the worker (trade stream off)"
              : blocked
                ? "external worker feed — discovery live; trade-watch blocked (linked wallet unfunded or key invalid)"
                : "external worker feed — live",
          );
        } else if (health.feeds?.pumpportal === false) {
          setProvider("pumpportal", "error", note ? `external worker: ${note.slice(0, 100)}` : "external worker feed down");
        }
      },
    });
  } else if (!MARKET_FLAGS.disableHelius) {
    startSolanaIndexer({
      onTrade: (trade) => {
        noteChainEvent();
        recordLiveTrade(trade);
      },
      onToken: (chain, address, source) => void enrichAndStore(chain, address, source),
      onDiscovery: (event) => {
        recordLiveDiscovery({
          chain: event.chain,
          tokenAddress: event.tokenAddress,
          poolAddress: event.poolAddress,
          createdAt: event.at != null ? new Date(event.at).toISOString() : null,
          source: `helius:${event.type.toLowerCase()}`,
        });
        void enrichAndStore("solana", event.tokenAddress, "helius");
      },
      onError: () => noteIndexerError(),
      onStatus: (status, detail) => {
        if (status === "open") setProvider("helius", "open");
        else if (status === "connecting") setProvider("helius", "connecting");
        else if (status === "error") setProvider("helius", "error", detail);
        else setProvider("helius", "polling", detail ?? "reconnecting");
      },
    }, async () => {
      const SOL = "So11111111111111111111111111111111111111112";
      const prices: Record<string, { usd?: number | null }> = await tokenPrices([SOL]).catch(() => ({}));
      return prices[SOL]?.usd ?? null;
    });
  } else {
    setProvider("helius", "off", "disabled (MARKET_DATA_DISABLE_HELIUS / SOLANA_INDEXER_RPC_ENABLED)");
  }

  // Pump Portal provides instant pump.fun real-time trades and new-mint
  // discovery. Runs server-side with the secret PUMPPORTAL_API_KEY; Vercel
  // serverless cannot hold a long-lived WS so this runs in the same process
  // as Helius (Railway worker owns the Pump Portal socket in external mode).
  const pumpPortalApiKey = process.env.PUMPPORTAL_API_KEY ?? null;
  if (pumpPortalApiKey && !externalSolanaIndexer) {
    startPumpPortalFeed({
      onTrade: (trade) => {
        noteChainEvent();
        recordLiveTrade(trade);
      },
      onDiscovery: (event) => {
        recordLiveDiscovery({
          chain: event.chain,
          tokenAddress: event.tokenAddress,
          poolAddress: event.poolAddress,
          createdAt: event.at != null ? new Date(event.at).toISOString() : null,
          source: `pumpportal:${event.type.toLowerCase()}`,
        });
        void enrichAndStore("solana", event.tokenAddress, "pumpportal");
      },
      onStatus: (status, detail) => {
        if (status === "open") setProvider("pumpportal", "open", detail);
        else if (status === "connecting") setProvider("pumpportal", "connecting", detail);
        else if (status === "error") setProvider("pumpportal", "error", detail);
        else if (status === "notice") setProvider("pumpportal", "polling", detail);
        else setProvider("pumpportal", "off", detail ?? "disconnected");
      },
    }, pumpPortalApiKey);
    setProvider("pumpportal", "connecting", "pump.fun real-time feed");
  } else if (!pumpPortalApiKey) {
    if (externalSolanaIndexer) {
      // The Railway worker owns the socket; status arrives via worker health.
      setProvider("pumpportal", "connecting", "external worker feed");
    } else {
      setProvider("pumpportal", "off", "PUMPPORTAL_API_KEY not configured");
    }
  }

  // Seed the EVM swap watch-set with pools we already know about, so
  // established pairs stream trades immediately instead of waiting for the
  // next PairCreated event.
  const evmSeedPairs = () => {
    const perChain = new Map<string, Set<string>>();
    const out: { chain: string; pair: string }[] = [];
    for (const token of store.values()) {
      if (!token.poolAddress || token.chain === "solana") continue;
      const set = perChain.get(token.chain) ?? new Set<string>();
      if (set.size >= 40 || set.has(token.poolAddress)) continue;
      set.add(token.poolAddress);
      perChain.set(token.chain, set);
      out.push({ chain: token.chain, pair: token.poolAddress });
    }
    return out;
  };

  // Leader-only upstream work: provider REST polls plus the expensive
  // sockets (EVM Alchemy indexer + Birdeye WS). Non-leader instances are
  // fed by the shared snapshot hydrate loop and the worker event stream.
  const leaderTimers: ReturnType<typeof setInterval>[] = [];
  const liveSockets: Array<{ stop?: () => void; close?: () => void }> = [];
  let leaderFeedsStarted = false;

  const startLeaderFeeds = () => {
    if (leaderFeedsStarted) return;
    leaderFeedsStarted = true;

    // Initial backfill so a fresh leader's first snapshot is not empty.
    void Promise.allSettled([pollGeckoNewPools(), pollDexProfiles(), pollBirdeyeTrending()]);
    leaderTimers.push(
      setInterval(() => void pollGeckoNewPools(), 60_000),
      setInterval(() => void pollDexProfiles(), 30_000),
      setInterval(() => void pollBirdeyeTrending(), 45_000),
    );

    // Wrapped-native USD reference prices (ETH/BNB/AVAX/MATIC) so EVM swaps
    // quoted in WETH/WBNB produce real priceUsd/volumeUsd instead of null.
    // Refreshed on the leader only; non-leaders inherit via the bus/snapshot.
    const nativePrices = new Map<string, number | null>();
    const refreshNativePrices = async () => {
      await Promise.allSettled(
        Object.entries(WRAPPED_NATIVE).map(async ([chain, wrapped]) => {
          try {
            const nativeStarted = Date.now();
            const birdeye = await birdeyePrices(chain, [wrapped])
              .then((value) => {
                noteProviderRequest("birdeye", true, Date.now() - nativeStarted);
                return value;
              })
              .catch((error) => {
                noteProviderRequest("birdeye", false, Date.now() - nativeStarted);
                throw error;
              });
            const wantedKey = wrapped.toLowerCase();
            const birdeyePrice =
              birdeye[wrapped] ??
              Object.entries(birdeye).find(([key]) => key.toLowerCase() === wantedKey)?.[1] ??
              null;
            if (birdeyePrice != null && birdeyePrice > 0) {
              nativePrices.set(chain, birdeyePrice);
              return;
            }
            const dex = await dexTokenPrices([wrapped]);
            const wanted = wrapped.toLowerCase();
            const dexEntry = dex[wrapped]
              ?? Object.entries(dex).find(([key]) => key.toLowerCase() === wanted)?.[1];
            const dexPrice = dexEntry?.priceUsd ?? null;
            nativePrices.set(chain, dexPrice != null && dexPrice > 0 ? dexPrice : null);
          } catch {
            // Keep the previous value; a stale reference beats none.
          }
        }),
      );
    };
    void refreshNativePrices();
    leaderTimers.push(setInterval(() => void refreshNativePrices(), 60_000));

    // Jupiter batch price reconciliation: one free keyless request prices up
    // to 100 Solana mints, covering tracked tokens with no live trade
    // subscription. Runs every 15s on the freshest 200 Solana tokens.
    if (MARKET_FLAGS.enableJupiter) {
      const pollJupiterPrices = async () => {
        const started = Date.now();
        try {
          const tokens = [...store.values()]
            .filter((t) => t.chain === "solana")
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 200);
          for (let i = 0; i < tokens.length; i += 100) {
            const chunk = tokens.slice(i, i + 100);
            const prices = await jupiterSolanaPrices(chunk.map((t) => t.tokenAddress));
            noteProviderRequest("jupiter", true, Date.now() - started);
            for (const token of chunk) {
              const price = prices[token.tokenAddress];
              if (price == null) continue;
              const existing = store.get(keyOf(token.chain, token.tokenAddress));
              if (!existing) continue;
              enqueue(merge(existing, {
                chain: token.chain,
                tokenAddress: token.tokenAddress,
                priceUsd: price.usdPrice,
                source: "jupiter",
              }));
            }
          }
          if (tokens.length === 0) noteProviderRequest("jupiter", true, Date.now() - started);
          setProvider("jupiter", "polling", `${tokens.length} mints`);
        } catch {
          noteProviderRequest("jupiter", false, Date.now() - started);
          setProvider("jupiter", "error", "price poll failed");
        }
      };
      void pollJupiterPrices();
      leaderTimers.push(setInterval(() => void pollJupiterPrices(), 15_000));
    }

    // Mobula batch price producer: enqueue tracked tokens for the worker's
    // POST /api/2/token/price drain. One Redis command per chain per cycle.
    if (MARKET_FLAGS.enableMobula) {
      const enqueueMobulaPriceSweep = () => {
        const byChain = new Map<string, string[]>();
        for (const token of store.values()) {
          if (!mobulaBlockchain(token.chain)) continue;
          const list = byChain.get(token.chain) ?? [];
          if (list.length < 200) {
            list.push(token.tokenAddress);
            byChain.set(token.chain, list);
          }
        }
        for (const [chain, addresses] of byChain) {
          void enqueueMobulaPrices(chain, addresses).catch(() => undefined);
        }
      };
      enqueueMobulaPriceSweep();
      leaderTimers.push(setInterval(enqueueMobulaPriceSweep, 30_000));
    }

    // Uniswap Stream: live price.token topics for tracked EVM tokens. The
    // API key stays server-side; topics refresh as the store changes.
    const uniswapApiKey = process.env.UNISWAP_API_KEY?.trim();
    if (MARKET_FLAGS.enableUniswap && uniswapApiKey) {
      const evmChainById = new Map<number, string>();
      const evmIdByChain = new Map<string, number>();
      for (const chain of CHAINS) {
        if (chain.evmChainId != null) {
          evmChainById.set(chain.evmChainId, chain.id);
          evmIdByChain.set(chain.id, chain.evmChainId);
        }
      }
      // Stream repeats each price ~30s even when unchanged; only apply a
      // message whose priceTime is newer than the last one applied.
      const lastUniswapPriceTime = new Map<string, number>();
      const uniswapFeed = new UniswapStreamFeed(uniswapApiKey, {
        onPrice: (update) => {
          const chain = evmChainById.get(update.chainId);
          if (!chain) return;
          const dedupeKey = `${chain}:${update.tokenAddress}`;
          const priceTimeMs = Date.parse(update.priceTime);
          const last = lastUniswapPriceTime.get(dedupeKey) ?? 0;
          if (Number.isFinite(priceTimeMs)) {
            if (priceTimeMs <= last) return;
            lastUniswapPriceTime.set(dedupeKey, priceTimeMs);
            if (lastUniswapPriceTime.size > 5_000) lastUniswapPriceTime.clear();
          }
          const existing = store.get(keyOf(chain, update.tokenAddress));
          if (!existing) return;
          enqueue(merge(existing, {
            chain,
            tokenAddress: update.tokenAddress,
            priceUsd: update.priceUsd,
            source: "uniswap",
          }));
        },
        onStatus: (status, detail) => {
          setProvider(
            "uniswap",
            status === "open" ? "open" : status === "connecting" ? "connecting" : status === "error" ? "error" : "polling",
            detail,
          );
        },
      });
      const syncUniswapTopics = () => {
        const topics: string[] = [];
        for (const token of store.values()) {
          const chainId = evmIdByChain.get(token.chain);
          if (chainId == null) continue;
          topics.push(uniswapTopic(chainId, token.tokenAddress));
          if (topics.length >= UNISWAP_MAX_TOPICS) break;
        }
        uniswapFeed.setTopics(topics);
      };
      uniswapFeed.start();
      syncUniswapTopics();
      liveSockets.push({ stop: () => uniswapFeed.stop() });
      leaderTimers.push(setInterval(syncUniswapTopics, 60_000));
    } else {
      setProvider("uniswap", "off", uniswapApiKey ? "disabled by MARKET_DATA_ENABLE_UNISWAP" : "UNISWAP_API_KEY not configured");
    }

    const evmHandle = startEvmIndexer({
      onToken: (chain, address, source, hint) => void enrichAndStore(chain, address, source, hint),
      onTrade: (trade) => {
        noteChainEvent();
        recordLiveTrade(trade);
      },
      onError: () => noteIndexerError(),
      onStatus: (chain, status, detail) => {
        if (status === "open") setProvider("alchemy", "open", chain);
        else if (status === "connecting") setProvider("alchemy", "connecting", chain);
        else if (status === "error") setProvider("alchemy", "error", detail);
        else setProvider("alchemy", "polling", `${chain} reconnecting`);
      },
    }, evmSeedPairs, (chain) => nativePrices.get(chain) ?? null);
    liveSockets.push(evmHandle);

    // WebSocket feeds (best-effort, auto-reconnect inside the adapter).
    if (birdeyeConfigured()) {
      for (const chain of WS_CHAINS) {
        try {
          const handle = connectBirdeyeWs(chain, onBirdeyeEvent, (status, detail) => {
            if (status === "open") setProvider("birdeye", "open");
            else if (status === "error") setProvider("birdeye", "error", detail);
            else if (status === "closed") setProvider("birdeye", "polling", "ws closed, REST fallback active");
          });
          if (handle) {
            liveSockets.push(handle);
            void handle.ready.catch(() => undefined);
          }
        } catch {
          setProvider("birdeye", "error", "ws init failed");
        }
      }
    }
  };

  const stopLeaderFeeds = () => {
    if (!leaderFeedsStarted) return;
    leaderFeedsStarted = false;
    for (const timer of leaderTimers.splice(0)) clearInterval(timer);
    for (const socket of liveSockets.splice(0)) {
      try { socket.stop?.() ?? socket.close?.(); } catch { /* ignore */ }
    }
    setProvider("alchemy", "polling", "standby (non-leader)");
    setProvider("birdeye", "polling", "standby (non-leader)");
    setProvider("geckoterminal", "polling", "standby (non-leader)");
    setProvider("dexscreener", "polling", "standby (non-leader)");
  };

  statsTimer = setInterval(() => {
    if (listeners.size === 0) return;
    for (const listener of listeners) {
      try { listener([{ type: "stats", stats: liveStats() }]); } catch { /* ignore */ }
    }
  }, 15_000);

  // Allow shutdown in tests / hot reload.
  if (typeof process !== "undefined") {
    process.on("beforeExit", () => {
      for (const t of timers) clearInterval(t);
      if (statsTimer) clearInterval(statsTimer);
    });
  }
}
