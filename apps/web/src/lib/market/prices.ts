import { dexTokenPrices } from "./dexscreener";

export interface TokenPrice {
  usd: number | null;
  symbol: string | null;
  name: string | null;
  imageUrl: string | null;
}

export async function tokenPrices(addresses: string[]): Promise<Record<string, TokenPrice>> {
  const result = await dexTokenPrices(addresses);
  const out: Record<string, TokenPrice> = {};
  for (const [address, price] of Object.entries(result)) {
    out[address] = {
      usd: price.priceUsd,
      symbol: price.symbol,
      name: price.name,
      imageUrl: price.imageUrl,
    };
  }
  return out;
}

export async function usdValue(address: string, amount: number): Promise<number | null> {
  const prices = await tokenPrices([address]);
  const price = prices[address]?.usd;
  if (price == null) return null;
  return price * amount;
}
