export const SOL_MINT = "So11111111111111111111111111111111111111112";

interface DexPair {
  chainId?: string;
  priceUsd?: string;
  liquidity?: { usd?: number };
}

interface DexResponse {
  pairs?: DexPair[] | null;
}

/**
 * Keyless SOL/USD reference price from DexScreener, the same provider the web
 * app already uses. Required to value WSOL-quoted swaps in USD; without it
 * those trades decode as zero quote volume and are skipped rather than
 * reported with an invented price.
 */
export async function fetchSolPriceUsd(fetchImpl: typeof fetch = fetch): Promise<number | null> {
  const response = await fetchImpl(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`DexScreener returned ${response.status}`);
  const body = (await response.json()) as DexResponse;
  let best: { price: number; liquidity: number } | null = null;
  for (const pair of body.pairs ?? []) {
    if (pair.chainId !== "solana") continue;
    const price = Number(pair.priceUsd);
    const liquidity = Number(pair.liquidity?.usd ?? 0);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (!best || liquidity > best.liquidity) best = { price, liquidity };
  }
  return best?.price ?? null;
}
