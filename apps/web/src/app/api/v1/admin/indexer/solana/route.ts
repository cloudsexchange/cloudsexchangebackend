import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { assertAdmin, requireSessionUser } from "@/lib/auth/session";
import { liveStats, providerStatuses } from "@/lib/market/live";
import { readWorkerHealth } from "@/lib/market/remote-solana";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Private, admin-only diagnostics for the Helius -> worker -> Redis -> Vercel
 * pipeline.
 *
 * Each stage reports its own status so a failure is localised instead of being
 * collapsed into one "Helius is down" message:
 *
 *   connected -> subscribed -> receiving -> processing -> broadcasting ->
 *   frontend receiving
 *
 * The payload contains no API keys or Redis tokens.
 */

type StageState = "ok" | "degraded" | "down" | "unknown";

interface Stage {
  state: StageState;
  detail: string;
  at: string | null;
}

function ageMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? Date.now() - ms : null;
}

function stage(state: StageState, detail: string, at: string | null = null): Stage {
  return { state, detail, at };
}

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:indexer:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);

  const report = await readWorkerHealth();
  const health = report.health;
  const stats = liveStats();
  const providers = providerStatuses();
  const now = new Date().toISOString();

  const external = process.env.SOLANA_INDEXER_MODE === "external";
  const workerAge = report.ageMs;
  const fresh = report.fresh;

  const requested = health?.subscriptions?.requested ?? 0;
  const acknowledged = health?.subscriptions?.acknowledged ?? 0;
  const counters = health?.counters ?? {};
  const lastEventAge = ageMs(health?.lastEventAt);
  const lastTradeAge = ageMs(health?.lastTradeAt);
  const published = counters.published ?? 0;
  const fetchCompleted = counters.fetchCompleted ?? 0;
  const notifications = counters.notifications ?? 0;
  const queueDrops = counters.queueDrops ?? 0;

  const heliusConnected = fresh && health?.connected === true;
  const heliusSubscribed = heliusConnected && requested > 0 && acknowledged >= requested;
  const heliusReceiving = heliusSubscribed && (notifications > 0 || (lastEventAge != null && lastEventAge < 120_000));
  const workerProcessing = fetchCompleted > 0 && (counters.decodeErrors ?? 0) <= fetchCompleted;
  const workerBroadcasting = published > 0;
  const frontendReceiving = (stats.counters.chainEvents ?? 0) > 0;
  const frontendRendering = stats.listeners > 0;

  const stages: Record<string, Stage> = {
    helius_connected: heliusConnected
      ? stage("ok", `WebSocket connected to ${health?.workerId ?? "worker"}`, health?.connectedAt ?? null)
      : fresh
        ? stage("down", "Worker heartbeat is fresh but the Helius socket is not connected")
        : stage("unknown", report.configured ? "No fresh worker heartbeat" : "Redis is not configured"),
    helius_subscribed: heliusSubscribed
      ? stage("ok", `${acknowledged}/${requested} logsSubscribe subscriptions acknowledged`)
      : heliusConnected
        ? stage("degraded", `${acknowledged}/${requested} subscriptions acknowledged`)
        : stage("down", "Cannot subscribe until the socket is connected"),
    helius_receiving: heliusReceiving
      ? stage("ok", `${notifications} log notifications observed`, health?.lastEventAt ?? null)
      : heliusSubscribed
        ? stage("degraded", "Subscribed but no notifications observed yet")
        : stage("down", "Not receiving program logs"),
    worker_processing: workerProcessing
      ? stage("ok", `${fetchCompleted} transactions fetched and decoded`, health?.lastTradeAt ?? null)
      : fetchCompleted === 0
        ? stage("degraded", "No transactions fetched yet")
        : stage("degraded", "Decode errors exceed successful fetches"),
    worker_broadcasting: workerBroadcasting
      ? stage("ok", `${published} events published to Redis`, health?.heartbeatAt ?? null)
      : stage("down", "No events published yet"),
    frontend_receiving: frontendReceiving
      ? stage("ok", `${stats.counters.chainEvents} chain events ingested by this instance`, stats.counters.lastChainEventAt)
      : external && !frontendRendering
        ? stage("degraded", "External mode only polls Redis while an SSE subscriber is connected")
        : stage("down", "This instance has not ingested chain events"),
    frontend_rendering: frontendRendering
      ? stage("ok", `${stats.listeners} live SSE subscribers`)
      : stage("degraded", "No live SSE subscribers on this instance"),
  };

  const downStages = Object.entries(stages)
    .filter(([, value]) => value.state === "down")
    .map(([key]) => key);

  return json(
    {
      mode: external ? "external" : "in-process",
      verdict: !report.configured
        ? "not_configured"
        : !fresh
          ? "worker_stale"
          : downStages.length === 0
            ? "healthy"
            : "degraded",
      worker: {
        configured: report.configured,
        fresh,
        ageMs: workerAge,
        heartbeatAt: health?.heartbeatAt ?? null,
        workerId: health?.workerId ?? null,
        version: health?.version ?? null,
        uptimeSec: health?.uptimeSec ?? null,
        connected: health?.connected ?? false,
        connectedAt: health?.connectedAt ?? null,
        subscriptions: { requested, acknowledged },
        counters,
        queue: health?.queue ?? null,
        latency: health?.latency ?? null,
        solPriceUsd: health?.solPriceUsd ?? null,
        solPriceUpdatedAt: health?.solPriceUpdatedAt ?? null,
        lastEventAt: health?.lastEventAt ?? null,
        lastTradeAt: health?.lastTradeAt ?? null,
        lastSignature: health?.lastSignature ?? null,
        lastTokenMint: health?.lastTokenMint ?? null,
        queueDrops,
      },
      distribution: {
        redisConfigured: report.configured,
        eventsKey: health?.eventsKey ?? null,
        tradesKey: health?.tradesKey ?? null,
        published,
        publishErrors: counters.publishErrors ?? 0,
        dropped: queueDrops,
        lastEventAgeMs: lastEventAge,
        lastTradeAgeMs: lastTradeAge,
      },
      frontend: {
        instance: process.env.VERCEL_URL ?? process.env.HOSTNAME ?? "local",
        tokens: stats.tokens,
        bufferedTrades: stats.trades,
        listeners: stats.listeners,
        counters: stats.counters,
        providers,
      },
      stages,
      fetchedAt: now,
    },
    meta,
  );
});
