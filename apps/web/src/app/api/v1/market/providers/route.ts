import { NextRequest } from "next/server";
import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import {
  ensureLiveFeedReady,
  liveQualitySummary,
  liveStats,
  providerMetricsSnapshot,
  providerStatuses,
} from "@/lib/market/live";
import { readWorkerHealth } from "@/lib/market/remote-solana";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Public market-data provider health.
 *
 * Reports measured per-provider request/error counts, connection state, and
 * the worker's feed liveness (PumpPortal / Mobula / Solana RPC). Fields are
 * picked explicitly — no API keys, wallet addresses, or endpoint URLs are
 * ever included. `helius.enabled` reflects whether the indexer still has an
 * RPC subscription configured; the worker's own counters show real usage.
 */
export const GET = withApi(async (req: NextRequest, meta) => {
  await enforceRateLimit(`market:providers:${clientIp(req)}`, 30, 60, meta);
  await ensureLiveFeedReady();

  const stats = liveStats();
  const quality = liveQualitySummary();
  const metrics = providerMetricsSnapshot();
  const statuses = providerStatuses();
  const worker = await readWorkerHealth();
  const health = worker.health;
  const mobula = health?.mobula ?? null;

  const providers: Record<string, unknown> = {};
  for (const status of statuses) {
    const key = status.name.toLowerCase();
    const metric = metrics[key] ?? null;
    providers[key] = {
      configured: status.configured,
      status: status.status,
      detail: status.detail ?? null,
      lastEventAt: status.lastEventAt,
      requests: metric?.requests ?? 0,
      errors: metric?.errors ?? 0,
      lastSuccessAt: metric?.lastSuccessAt ?? null,
      lastErrorAt: metric?.lastErrorAt ?? null,
      lastLatencyMs: metric?.lastLatencyMs ?? null,
    };
  }

  // Worker-side feeds: measured connection state and counters from the
  // Railway indexer heartbeat. Missing heartbeat → connected: null (unknown),
  // never a fabricated true.
  providers.pumpportal = {
    ...(providers.pumpportal as Record<string, unknown>),
    connected: health?.feeds?.pumpportal ?? null,
    tradesReceived: health?.counters?.tradesEmitted ?? null,
    lastTradeAt: health?.lastTradeAt ?? null,
    apiKeyConfigured: health?.pumpportalKeyConfigured ?? null,
    tradeWatchBlocked: health?.pumppointerTradeBlocked ?? null,
  };
  providers.helius = {
    ...(providers.helius as Record<string, unknown>),
    connected: health?.feeds?.helius ?? null,
    subscriptionsAcknowledged: health?.subscriptions?.acknowledged ?? null,
  };
  providers.mobula = {
    enabled: mobula != null,
    requests: mobula?.requests ?? 0,
    creditsUsed: mobula?.dailyRequests ?? null,
    ok: mobula?.ok ?? null,
    failed: mobula?.failed ?? null,
    ratelimited: mobula?.ratelimited ?? null,
    queueDepth: mobula?.queueDepth ?? null,
    lastError: mobula?.lastError ?? null,
    lastLatencyMs: mobula?.lastLatencyMs ?? null,
    workerAlive: worker.fresh,
  };

  return json(
    {
      providers,
      marketData: {
        tokensTracked: stats.tokens,
        livePriceUpdates: stats.counters?.priceUpdates ?? 0,
        liveMarketCapUpdates: stats.counters?.marketCapUpdates ?? 0,
        liveTradesEmitted: stats.counters?.tradesEmitted ?? 0,
        staleTokens: quality.stale,
        verifiedTokens: quality.verified,
      },
      worker: {
        configured: worker.configured,
        fresh: worker.fresh,
        heartbeatAgeMs: worker.ageMs,
        solPriceUsd: health?.solPriceUsd ?? null,
      },
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
