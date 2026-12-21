/**
 * Data-hygiene ceiling for provider-reported USD values.
 *
 * Public aggregators occasionally attach a scam token's astronomical "supply"
 * to a real pair, producing market caps above the value of all crypto. Bitcoin,
 * the largest asset, is worth roughly $2T; $5T leaves generous headroom while
 * rejecting corrupt supply attachments. Values past this ceiling are treated
 * as unknown rather than rendered as fact. This drops bad provider values; it
 * never invents a replacement number. Revisit the ceiling as the market grows.
 */
export const MAX_PLAUSIBLE_USD = 5_000_000_000_000;
/** A single token unit price above $1M signals a decimals/supply mismatch. */
export const MAX_PLAUSIBLE_PRICE_USD = 1_000_000;
/** Any percentage move beyond +/-1,000,000% is provider overflow/corruption. */
export const MAX_ABS_CHANGE_PCT = 1_000_000;

export function plausibleUsd(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value <= MAX_PLAUSIBLE_USD ? value : null;
}

/**
 * Market cap when circulated, otherwise FDV, with both sanity-checked.
 *
 * Circulating market cap can never exceed FDV by a wide margin: FDV is priced
 * on the full supply, which includes every circulating token. When a provider
 * reports MC far above FDV (seen on bridged stablecoins, e.g. Solana USDC at
 * ~$9.9T MC vs $3.8B FDV), the market-cap supply attachment is corrupt. Use the
 * coherent FDV value and label it as an estimate instead of rendering a false
 * number.
 */
export function displayMarketCap(
  marketCapUsd: number | null | undefined,
  fdvUsd?: number | null,
): { value: number; kind: "marketcap" | "fdv" } | null {
  const marketCap = plausibleUsd(marketCapUsd);
  const fdv = plausibleUsd(fdvUsd);
  const marketCapIsCoherent = marketCap != null && (fdv == null || marketCap <= fdv * 10);
  if (marketCap != null && marketCapIsCoherent) return { value: marketCap, kind: "marketcap" };
  if (fdv != null) return { value: fdv, kind: "fdv" };
  if (marketCap != null) return { value: marketCap, kind: "marketcap" };
  return null;
}
