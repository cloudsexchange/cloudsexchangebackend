/**
 * Jupiter Price API v2 — free, keyless batch pricing for Solana tokens.
 *
 * GET https://api.jup.ag/price/v2?ids=mint1,mint2,...&vsToken=USD
 * Returns { data: { [mint]: { usdPrice, decimals, ... } } } for up to ~100
 * ids per call. Used as the economical reconciliation source for tracked
 * Solana tokens that have no live trade subscription — one request prices a
 * whole batch instead of one call per token.
 */

const PRICE_V2 = "https://api.jup.ag/price/v2";
/** Jupiter rejects oversized id lists; 100 is the documented safe batch. */
export const JUPITER_BATCH = 100;

export interface JupiterPrice {
  usdPrice: number;
}

/**
 * Batch USD prices for Solana mints. Missing/failed mints are simply absent
 * from the result — callers keep last-known values for them.
 */
export async function jupiterSolanaPrices(mints: string[]): Promise<Record<string, JupiterPrice>> {
  const ids = [...new Set(mints.map((m) => m.trim()).filter((m) => m.length >= 32))].slice(0, JUPITER_BATCH);
  if (ids.length === 0) return {};
  const url = `${PRICE_V2}?ids=${encodeURIComponent(ids.join(","))}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`jupiter price HTTP ${res.status}`);
  const body = (await res.json()) as { data?: Record<string, { usdPrice?: unknown }> };
  const out: Record<string, JupiterPrice> = {};
  for (const [mint, entry] of Object.entries(body.data ?? {})) {
    const usd = Number(entry?.usdPrice);
    if (Number.isFinite(usd) && usd > 0) out[mint] = { usdPrice: usd };
  }
  return out;
}
