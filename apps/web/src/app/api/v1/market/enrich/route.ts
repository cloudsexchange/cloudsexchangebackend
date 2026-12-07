import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain } from "@clouds/core";
import { birdeyeConfigured, birdeyeOhlcv, birdeyeTokenOverview } from "@/lib/birdeye";
import { getSecurityReport } from "@/lib/security";
import { readWorkerCandles } from "@/lib/market/remote-solana";

export const dynamic = "force-dynamic";

export interface EnrichItem {
  holders: number | null;
  trades24h: number | null;
  buyers24h: number | null;
  sellers24h: number | null;
  launchpad: string | null;
  /** Closing prices for a ~24h sparkline; empty when unavailable. */
  sparkline: number[];
  security: { score: number; level: string } | null;
}

/**
 * GET /api/v1/market/enrich?items=chain:address,chain:address&sec=1
 * Batch enrichment for table rows: holder counts, 24h trade stats,
 * sparklines and (optionally) a cached security summary per token.
 */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`market:enrich:${clientIp(req)}`, 30, 60, meta);

  const raw = (req.nextUrl.searchParams.get("items") ?? "").trim();
  const withSecurity = req.nextUrl.searchParams.get("sec") === "1";
  if (!raw) throw new ApiError(422, "missing_items", "Provide items as chain:address pairs.");

  const seen = new Set<string>();
  const items: { key: string; chain: string; address: string }[] = [];
  for (const part of raw.split(",")) {
    const [chain, address] = part.trim().split(":");
    if (!chain || !address) continue;
    const key = `${chain}:${address}`;
    // The table requests up to 40 rows; truncating below that leaves the
    // bottom half permanently without holders/sparklines/security.
    if (seen.has(key) || items.length >= 40) continue;
    if (!isAddressForChain(chain, address)) continue;
    seen.add(key);
    items.push({ key, chain, address });
  }
  if (items.length === 0) return json({ items: {} }, meta);

  const birdeye = birdeyeConfigured();
  const entries = await Promise.all(
    items.map(async ({ key, chain, address }): Promise<[string, EnrichItem]> => {
      const [overview, candles, security, workerCandles] = await Promise.all([
        birdeye ? birdeyeTokenOverview(chain, address) : Promise.resolve(null),
        birdeye ? birdeyeOhlcv(chain, address, "1h", 24) : Promise.resolve([]),
        withSecurity
          ? getSecurityReport(chain, address, null).catch(() => null)
          : Promise.resolve(null),
        // Worker-side OHLCV is the provider-independent sparkline source —
        // it keeps previews alive when Birdeye is unconfigured or has no
        // history for a fresh mint.
        chain === "solana" ? readWorkerCandles(address, 3600).catch(() => []) : Promise.resolve([]),
      ]);
      const closes = candles.map((c) => c.close).filter((c) => Number.isFinite(c));
      const sparkline =
        closes.length >= 2
          ? closes
          : workerCandles.slice(-24).map((c) => c.close).filter((c) => Number.isFinite(c));
      return [
        key,
        {
          holders: overview?.holderCount ?? overview?.supply.holder ?? null,
          trades24h: overview?.tradeCount24h ?? null,
          buyers24h: overview?.uniqueBuyers ?? null,
          sellers24h: overview?.uniqueSellers ?? null,
          launchpad: overview?.launchpad ?? null,
          sparkline,
          security: security?.risk
            ? { score: security.risk.score, level: security.risk.level }
            : null,
        },
      ];
    }),
  );

  return json({ items: Object.fromEntries(entries) }, meta);
});
