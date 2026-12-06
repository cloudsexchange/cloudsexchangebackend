import { NextRequest } from "next/server";
import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { readWorkerHealth } from "@/lib/market/remote-solana";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Public diagnostics for the standalone Railway Solana indexer.
 *
 * Reads the worker's TTL heartbeat from Upstash. Returns 503 when Redis is not
 * configured or the heartbeat is stale, so uptime checks can alert on it.
 * The payload contains no credentials.
 */
export const GET = withApi(async (req: NextRequest, meta) => {
  await enforceRateLimit(`indexer:solana:health:${clientIp(req)}`, 30, 60, meta);
  const report = await readWorkerHealth();
  return json(
    {
      configured: report.configured,
      fresh: report.fresh,
      ageMs: report.ageMs,
      key: report.key,
      health: report.health,
      fetchedAt: new Date().toISOString(),
    },
    meta,
    report.fresh ? 200 : 503,
  );
});
