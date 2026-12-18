import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { assertAdmin, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getPublicConfig } from "@/lib/env";
import { ensureLiveFeed, liveStats, providerStatuses } from "@/lib/market/live";
import { mobulaQueueHealth } from "@/lib/market/mobula";
import { candleStats } from "@/lib/market/candle-stats";
import { redisOpsSnapshot } from "@/lib/redis-ops";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:overview:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);

  const store = await getStore();
  const [counts, profiles, reports, audit] = await Promise.all([
    store.counts(),
    store.listProfiles(200),
    store.listReports(),
    store.listAudit(50),
  ]);

  const feeEntries = await Promise.all(profiles.map((profile) => store.listFees(profile.id, 500)));
  let feeCents = 0n;
  let grossCents = 0n;
  let feeCount = 0;
  for (const entries of feeEntries) {
    for (const fee of entries) {
      feeCents += BigInt(fee.feeUsdCents || "0");
      grossCents += BigInt(fee.grossNotionalUsdCents || "0");
      feeCount += 1;
    }
  }

  const config = getPublicConfig();

  // Live market engine diagnostics — starts the feed if it is not already
  // running so counters reflect real ingestion rather than a cold store.
  ensureLiveFeed();
  const live = liveStats();
  const providers = providerStatuses();

  return json(
    {
      counts,
      reports: {
        open: reports.filter((report) => report.status === "open").length,
        total: reports.length,
        recent: reports.slice(0, 10),
      },
      fees: {
        entries: feeCount,
        feeUsdCents: feeCents.toString(),
        grossNotionalUsdCents: grossCents.toString(),
        feeUsd: Number(feeCents) / 100,
        grossNotionalUsd: Number(grossCents) / 100,
        feeBps: 75,
        note: "Aggregated across the profiles visible to this store. Production should compute this with a database view.",
      },
      audit,
      live: {
        ...live,
        providerList: providers,
        candleStats: candleStats(),
      },
      mobula: await mobulaQueueHealth(),
      // Per-instance Upstash command counters — a lower bound for fleet usage.
      redisOps: redisOpsSnapshot(),
      configuration: {
        authMode: config.auth.supabaseConfigured ? "supabase" : config.auth.localAuthAllowed ? "local" : "none",
        storeMode: store.mode,
        redis: config.providers.redis,
        ai: config.providers.ai,
        solanaExecution: config.trading.solana.execution,
        evmExecution: config.trading.evm.execution,
        workerConfigured: Boolean(process.env.WORKER_SECRET),
      },
    },
    meta,
  );
});
