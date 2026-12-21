import { describe, expect, it } from "vitest";
import type { LiveToken } from "./live";
import {
  hasValidMarketSignal,
  isMarketListEligible,
  isTrendingEligible,
  sanitizePool,
  sanitizeToken,
  trendingScore,
} from "./sanitize";
import { tokenBasePools } from "./gecko";
import type { MarketPool } from "./types";

function token(overrides: Partial<LiveToken> = {}): LiveToken {
  const now = new Date().toISOString();
  return {
    chain: "solana",
    tokenAddress: "So11111111111111111111111111111111111111112",
    poolAddress: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
    dex: "raydium",
    name: "Test Token",
    symbol: "TEST",
    imageUrl: null,
    priceUsd: 0.0123,
    marketCapUsd: 1_200_000,
    fdvUsd: 1_500_000,
    liquidityUsd: 240_000,
    volume: { m5: 1_000, h1: 50_000, h6: 120_000, h24: 400_000 },
    change: { m5: 1, m15: 2, m30: 3, h1: 12, h6: 40, h24: 85 },
    txns: { m5: { buys: 4, sells: 2 }, h1: { buys: 40, sells: 18 }, h24: { buys: 500, sells: 300 } },
    createdAt: now,
    discoveredAt: now,
    updatedAt: now,
    source: "dexscreener",
    boosted: false,
    holders: null,
    launchpad: null,
    ...overrides,
  };
}

describe("sanitizeToken", () => {
  it("drops the observed GeckoTerminal overflow payload instead of rendering it", () => {
    // Shape seen in production: LOLCOIN with $0.09 volume, $4.9M price,
    // $263T FDV and a 1.6e18% change.
    const raw = token({
      name: "LOLCOIN",
      symbol: "LOLCOIN",
      priceUsd: 4_963_077.847,
      marketCapUsd: null,
      fdvUsd: 263_962_114_137_203,
      liquidityUsd: 263_644,
      volume: { m5: 0, h1: 0.09, h6: 0.09, h24: 0.09 },
      change: {
        m5: 0,
        m15: 1_666_258_214_888_492_500,
        m30: 1_666_258_214_888_492_500,
        h1: 1_666_258_214_888_492_500,
        h6: 1_666_258_214_888_492_500,
        h24: 1_666_258_214_888_492_500,
      },
    });
    const clean = sanitizeToken(raw);
    expect(clean.priceUsd).toBeNull();
    expect(clean.fdvUsd).toBeNull();
    expect(clean.marketCapUsd).toBeNull();
    expect(clean.change.h24).toBeNull();
    expect(clean.change.h1).toBeNull();
    expect(clean.dataQuality).toBe("unverified");
    expect(clean.qualityFlags).toEqual(
      expect.arrayContaining(["price_out_of_range", "fdv_implausible", "change_implausible"]),
    );
    expect(hasValidMarketSignal(clean)).toBe(false);
    expect(isTrendingEligible(clean)).toBe(false);
  });

  it("keeps a clean token verified and trending-eligible", () => {
    const clean = sanitizeToken(token());
    expect(clean.dataQuality).toBe("verified");
    expect(clean.priceUsd).toBe(0.0123);
    expect(clean.marketCapUsd).toBe(1_200_000);
    expect(clean.qualityFlags).toEqual([]);
    expect(isTrendingEligible(clean)).toBe(true);
    expect(trendingScore(clean)).toBeGreaterThan(0);
  });

  it("drops an incoherent market cap that dwarfs FDV instead of showing it as fact", () => {
    const clean = sanitizeToken(token({ marketCapUsd: 4_000_000_000_000, fdvUsd: 3_845_843_856 }));
    expect(clean.marketCapUsd).toBeNull();
    expect(clean.fdvUsd).toBe(3_845_843_856);
    expect(clean.qualityFlags).toContain("marketcap_incoherent_with_fdv");
    // Beyond the plausibility ceiling the value is dropped even earlier.
    const absurd = sanitizeToken(token({ marketCapUsd: 9_908_426_357_046, fdvUsd: 3_845_843_856 }));
    expect(absurd.marketCapUsd).toBeNull();
    expect(absurd.qualityFlags).toContain("marketcap_implausible");
  });

  it("marks an FDV-only row partial but keeps it usable with its own basis", () => {
    const clean = sanitizeToken(token({ marketCapUsd: null, fdvUsd: 2_000_000 }));
    expect(clean.marketCapUsd).toBeNull();
    expect(clean.fdvUsd).toBe(2_000_000);
    expect(clean.dataQuality).toBe("partial");
    expect(hasValidMarketSignal(clean)).toBe(true);
  });

  it("excludes dust liquidity and stale rows from Trending", () => {
    const dust = sanitizeToken(token({ liquidityUsd: 0.06 }));
    expect(isTrendingEligible(dust)).toBe(false);
    const old = sanitizeToken(
      token({ updatedAt: new Date(Date.now() - 45 * 60_000).toISOString() }),
    );
    expect(isTrendingEligible(old)).toBe(false);
  });

  it("is idempotent", () => {
    const dirty = sanitizeToken(token({ priceUsd: 4_963_077.8, fdvUsd: 263_962_114_137_203 }));
    expect(dirty.qualityFlags).toEqual(expect.arrayContaining(["price_out_of_range", "fdv_implausible"]));
    const twice = sanitizeToken(dirty, { preserveFlags: true });
    expect(twice.priceUsd).toBe(dirty.priceUsd);
    expect(twice.dataQuality).toBe(dirty.dataQuality);
    expect(twice.qualityFlags).toEqual(dirty.qualityFlags);
  });

  it("drops a valuation that is incoherent with a dust pool's liquidity", () => {
    // GeckoTerminal new-pool rows in production: fdv ~$40B against $0.000009
    // liquidity topped the All view. Such a valuation is quarantined.
    const clean = sanitizeToken(
      token({ name: "PAIR", symbol: "PAIR", priceUsd: 39.88, marketCapUsd: null, fdvUsd: 40_302_566_790, liquidityUsd: 0.000009, volume: { m5: 0, h1: 390_896, h6: 390_896, h24: 390_896 } }),
    );
    expect(clean.fdvUsd).toBeNull();
    expect(clean.marketCapUsd).toBeNull();
    expect(clean.dataQuality).toBe("partial");
    expect(clean.qualityFlags).toContain("valuation_incoherent_with_liquidity");
    expect(hasValidMarketSignal(clean)).toBe(false);
    expect(isTrendingEligible(clean)).toBe(false);
    // A deep pool keeps its real valuation.
    const real = sanitizeToken(token({ marketCapUsd: 1_200_000, fdvUsd: 1_500_000, liquidityUsd: 240_000 }));
    expect(real.dataQuality).toBe("verified");
    expect(real.qualityFlags).not.toContain("valuation_incoherent_with_liquidity");
  });

  it("keeps FDV-only rows with real liquidity in the general list, drops no-pool valuations", () => {
    // Production "all" top row: arbitrum AMC had FDV $5.3B and null liquidity.
    const orphan = sanitizeToken(token({ chain: "arbitrum", marketCapUsd: null, fdvUsd: 5_296_962_209, liquidityUsd: null }));
    expect(hasValidMarketSignal(orphan)).toBe(true);
    expect(isMarketListEligible(orphan)).toBe(false);
    // FDV-only with a live pool stays eligible and remains labelled partial.
    const fdvOnly = sanitizeToken(token({ marketCapUsd: null, fdvUsd: 800_000_000, liquidityUsd: 75_000 }));
    expect(fdvOnly.dataQuality).toBe("partial");
    expect(isMarketListEligible(fdvOnly)).toBe(true);
    // Dust liquidity cannot qualify either.
    const dust = sanitizeToken(token({ liquidityUsd: 0.06 }));
    expect(isMarketListEligible(dust)).toBe(false);
    // Normal verified market qualifies.
    expect(isMarketListEligible(sanitizeToken(token()))).toBe(true);
  });

  it("applies the same bounds to pool-list payloads", () => {
    const pool: MarketPool = {
      chain: "base",
      poolAddress: "0x0000000000000000000000000000000000000001",
      name: "LOLCOIN pool",
      dex: "uniswap",
      baseToken: { address: "0x0000000000000000000000000000000000000002", name: "LOLCOIN", symbol: "LOLCOIN" },
      quoteToken: { address: "0x0000000000000000000000000000000000000003", name: "WETH", symbol: "WETH" },
      priceUsd: 4_963_077.8,
      priceQuote: null,
      liquidityUsd: 0.06,
      fdvUsd: 263_962_114_137_203,
      marketCapUsd: 9_908_426_357_046,
      createdAt: null,
      volume: { m5: 0, h1: 0.09, h6: 0.09, h24: 0.09 },
      change: { m5: null, m15: 1.6e18, m30: 1.6e18, h1: 1.6e18, h6: 1.6e18, h24: 1.6e18 },
      txns: { m5: { buys: 0, sells: 0 }, h1: { buys: 0, sells: 0 }, h24: { buys: 0, sells: 0 } },
      source: "geckoterminal",
    };
    const clean = sanitizePool(pool);
    expect(clean.priceUsd).toBeNull();
    expect(clean.fdvUsd).toBeNull();
    expect(clean.marketCapUsd).toBeNull();
    expect(clean.change.h24).toBeNull();
    expect(clean.liquidityUsd).toBe(0.06);
  });
});

describe("tokenBasePools", () => {
  const SOL = "So11111111111111111111111111111111111111112";
  const pool = (base: string, symbol: string, liquidityUsd: number, priceUsd: number): MarketPool => ({
    chain: "solana",
    poolAddress: `${symbol}-pool`,
    name: `${symbol} / SOL`,
    dex: "raydium-clmm",
    imageUrl: null,
    baseToken: { address: base, name: symbol, symbol },
    quoteToken: { address: SOL, name: "Wrapped SOL", symbol: "SOL" },
    priceUsd,
    priceQuote: 1,
    liquidityUsd,
    fdvUsd: null,
    marketCapUsd: null,
    createdAt: null,
    volume: { m5: 0, h1: 0, h6: 0, h24: 0 },
    change: { m5: null, m15: null, m30: null, h1: null, h6: null, h24: null },
    txns: { m5: { buys: 0, sells: 0 }, h1: { buys: 0, sells: 0 }, h24: { buys: 0, sells: 0 } },
    source: "geckoterminal",
  });

  it("keeps only pools that price the requested token as base, deepest first", () => {
    // Production SOL case: SQQQ/SOL had the most liquidity but priced SQQQ.
    const pools = [
      pool("SQQQmint", "SQQQ", 2_554_000_000, 36.8),
      pool(SOL, "SOL", 9_461_049, 59.05),
      pool("MONERO", "MONERO", 2_000_000_000, 325.9),
      pool(SOL, "SOL", 14_877_486, 59.054),
    ];
    const base = tokenBasePools(SOL, pools);
    expect(base).toHaveLength(2);
    expect(base.map((p) => p.poolAddress)).toEqual(["SOL-pool", "SOL-pool"]);
    expect(base[0].priceUsd).toBe(59.054);
    expect(base.every((p) => p.baseToken.address === SOL)).toBe(true);
    // Case-insensitive EVM match.
    const evm = tokenBasePools("0xAbC", [
      { ...pool("0xabc", "ABC", 1_000, 1), chain: "base" },
      { ...pool("0xdef", "DEF", 9_000, 2), chain: "base" },
    ]);
    expect(evm.map((p) => p.baseToken.symbol)).toEqual(["ABC"]);
  });
});
