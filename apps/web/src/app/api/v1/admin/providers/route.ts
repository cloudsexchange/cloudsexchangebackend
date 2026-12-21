import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { assertAdmin, requireSessionUser } from "@/lib/auth/session";
import { ensureLiveFeed, liveQualitySummary, liveStats, providerMetricsSnapshot, providerStatuses } from "@/lib/market/live";
import { mobulaQueueHealth } from "@/lib/market/mobula";
import { readWorkerHealth } from "@/lib/market/remote-solana";
import { candleStats } from "@/lib/market/candle-stats";
import { redisOpsSnapshot } from "@/lib/redis-ops";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Admin-only market-data provider diagnostics. Aggregates the public
 * providers endpoint data plus queue depths, candle stats and Redis command
 * counters. Session + admin role required; still contains no secrets.
 */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:providers:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);

  ensureLiveFeed();
  const stats = liveStats();
  const quality = liveQualitySummary();
  const worker = await readWorkerHealth();
  const health = worker.health;

  const metricSnapshot = providerMetricsSnapshot();
  const providers: Record<string, unknown> = {};
  for (const status of providerStatuses()) {
    const key = status.name.toLowerCase();
    providers[key] = {
      ...status,
      metrics: metricSnapshot[key] ?? null,
    };
  }
  providers.pumpportal = {
    ...(providers.pumpportal as Record<string, unknown>),
    connected: health?.feeds?.pumpportal ?? null,
    workerStatus: health?.pumpportal ?? null,
    tradesReceived: health?.counters?.tradesEmitted ?? null,
    lastTradeAt: health?.lastTradeAt ?? null,
    apiKeyConfigured: health?.pumpportalKeyConfigured ?? null,
    tradeWatchBlocked: health?.pumppointerTradeBlocked ?? null,
    lastReject: health?.pumpportalLastReject ?? null,
  };
  providers.helius = {
    ...(providers.helius as Record<string, unknown>),
    connected: health?.feeds?.helius ?? null,
    rpcEnabled: health != null ? health.feeds?.helius === true : null,
    subscriptions: health?.subscriptions ?? null,
  };
  providers.mobula = {
    enabled: health?.mobula != null,
    ...(health?.mobula ?? {}),
    queueHealth: await mobulaQueueHealth(),
  };
  providers.uniswap = providers.uniswap ?? { configured: Boolean(process.env.UNISWAP_API_KEY?.trim()), status: "off" };
  providers.jupiter = providers.jupiter ?? { configured: true, status: "off" };

  return json(
    {
      providers,
      marketData: {
        tokensTracked: stats.tokens,
        listeners: stats.listeners,
        liveTradesEmitted: stats.counters?.tradesEmitted ?? 0,
        livePriceUpdates: stats.counters?.priceUpdates ?? 0,
        liveMarketCapUpdates: stats.counters?.marketCapUpdates ?? 0,
        duplicateTrades: stats.counters?.duplicateTrades ?? 0,
        indexerErrors: stats.counters?.indexerErrors ?? 0,
        avgIngestMs: stats.counters?.avgIngestMs ?? null,
        lastChainEventAt: stats.counters?.lastChainEventAt ?? null,
        staleTokens: quality.stale,
        verifiedTokens: quality.verified,
        activityTiers: stats.activityTiers,
      },
      worker: {
        configured: worker.configured,
        fresh: worker.fresh,
        heartbeatAgeMs: worker.ageMs,
        uptimeSec: health?.uptimeSec ?? null,
        solPriceUsd: health?.solPriceUsd ?? null,
        queue: health?.queue ?? null,
        latency: health?.latency ?? null,
        lastEventAt: health?.lastEventAt ?? null,
      },
      candles: candleStats(),
      redisOps: redisOpsSnapshot(),
      flags: {
        heliusDisabled: process.env.SOLANA_INDEXER_RPC_ENABLED !== "true" || process.env.MARKET_DATA_DISABLE_HELIUS === "true",
        mobula: process.env.MARKET_DATA_ENABLE_MOBULA !== "false",
        uniswap: process.env.MARKET_DATA_ENABLE_UNISWAP !== "false",
        jupiter: process.env.MARKET_DATA_ENABLE_JUPITER !== "false",
        pumpportal: process.env.MARKET_DATA_ENABLE_PUMPPORTAL !== "false",
        keys: {
          uniswap: Boolean(process.env.UNISWAP_API_KEY?.trim()),
          mobulaWorker: "see worker heartbeat",
          helius: Boolean(process.env.HELIUS_API_KEY?.trim()),
          pumpportal: Boolean(process.env.PUMPPORTAL_API_KEY?.trim()),
        },
      },
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
