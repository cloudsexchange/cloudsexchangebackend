import { describe, expect, it } from "vitest";
import {
  BPS_DENOMINATOR,
  CLOUDS_FEE_BPS,
  assessTokenRisk,
  calloutWinRate,
  computeCalloutPerformance,
  evaluateCopyRules,
  formatUnits,
  isTriggered,
  parseUnits,
  platformFee,
  validateCopyRules,
} from "../src/index";

describe("exact fee arithmetic", () => {
  it("charges 75 bps of notional and floors to the cent", () => {
    expect(platformFee(10_000n)).toBe(75n);
    expect(platformFee(1_000_000n)).toBe(7_500n);
    expect(platformFee(133n)).toBe(0n);
    expect(platformFee(200n)).toBe(1n);
  });

  it("never exceeds 0.75% for any integer notional", () => {
    for (const cents of [1n, 7n, 99n, 101n, 12_345n, 999_999n]) {
      const fee = platformFee(cents);
      expect(fee * BPS_DENOMINATOR).toBeLessThanOrEqual(cents * CLOUDS_FEE_BPS);
    }
  });

  it("supports explicit ceiling only when requested", () => {
    expect(platformFee(133n, CLOUDS_FEE_BPS, "ceil")).toBe(1n);
    expect(platformFee(10_000n, CLOUDS_FEE_BPS, "ceil")).toBe(75n);
  });

  it("parses and formats base units without floating point", () => {
    expect(parseUnits("12.3456", 6)).toBe(12_345_600n);
    expect(parseUnits("0.000001", 6)).toBe(1n);
    expect(formatUnits(12_345_600n, 6)).toBe("12.3456");
    expect(formatUnits(1n, 6)).toBe("0.000001");
  });

  it("rejects negative fee notions and invalid bps", () => {
    expect(() => platformFee(-1n)).toThrow();
    expect(() => platformFee(100n, 10_001n)).toThrow();
  });
});

describe("order triggers", () => {
  it("triggers an above order at or above the level", () => {
    expect(
      isTriggered({ type: "take_profit", direction: "above", triggerPriceUsd: 2, currentPriceUsd: 2 }),
    ).toBe(true);
    expect(
      isTriggered({ type: "take_profit", direction: "above", triggerPriceUsd: 2, currentPriceUsd: 1.99 }),
    ).toBe(false);
  });

  it("triggers a below order at or below the level", () => {
    expect(
      isTriggered({ type: "stop_loss", direction: "below", triggerPriceUsd: 1, currentPriceUsd: 0.9 }),
    ).toBe(true);
  });

  it("uses the observed peak for trailing stops, not the original trigger", () => {
    expect(
      isTriggered({
        type: "trailing_stop",
        direction: "below",
        triggerPriceUsd: 1,
        currentPriceUsd: 1.45,
        peakPriceUsd: 2,
        trailingBps: 1000,
      }),
    ).toBe(true);
    expect(
      isTriggered({
        type: "trailing_stop",
        direction: "below",
        triggerPriceUsd: 1,
        currentPriceUsd: 1.81,
        peakPriceUsd: 2,
        trailingBps: 1000,
      }),
    ).toBe(false);
  });
});

describe("callout performance", () => {
  const publishedAt = "2026-01-01T00:00:00.000Z";
  const now = new Date("2026-01-02T00:00:00.000Z").getTime();

  it("scores bullish returns from market prices", () => {
    const result = computeCalloutPerformance(
      {
        direction: "bullish",
        entryPriceUsd: 1,
        currentPriceUsd: 1.25,
        highestPriceUsd: 1.3,
        lowestPriceUsd: 0.95,
        targetPriceUsd: 1.2,
        stopPriceUsd: 0.8,
        publishedAt,
      },
      now,
    );
    expect(result.returnBps).toBe(2500);
    expect(result.outcome).toBe("target_reached");
    expect(result.targetProgress).toBe(1);
  });

  it("inverts return for bearish calls", () => {
    const result = computeCalloutPerformance(
      {
        direction: "bearish",
        entryPriceUsd: 2,
        currentPriceUsd: 1,
        highestPriceUsd: 2.1,
        lowestPriceUsd: 0.9,
        targetPriceUsd: 1,
        stopPriceUsd: 2.4,
        publishedAt,
      },
      now,
    );
    expect(result.returnBps).toBe(5000);
    expect(result.outcome).toBe("target_reached");
  });

  it("does not score informational calls or missing prices", () => {
    expect(
      computeCalloutPerformance(
        {
          direction: "informational",
          entryPriceUsd: 1,
          currentPriceUsd: 2,
          highestPriceUsd: 2,
          lowestPriceUsd: 1,
          targetPriceUsd: null,
          stopPriceUsd: null,
          publishedAt,
        },
        now,
      ).outcome,
    ).toBe("not_applicable");
  });

  it("excludes active calls from win-rate denominators", () => {
    expect(calloutWinRate(["target_reached", "active"])).toBe(1);
    expect(calloutWinRate(["stop_reached"])).toBe(0);
    expect(calloutWinRate(["active"])).toBeNull();
  });
});

describe("copy rules", () => {
  const baseRules = {
    buyMirroring: true,
    sellMirroring: false,
    fixedBuyUsd: 50,
    sizePercent: null,
    maxTradeUsd: 100,
    maxPositionUsd: 500,
    maxDailySpendUsd: 300,
    maxExposureUsd: 2_000,
    maxSlippageBps: 150,
    minLiquidityUsd: 50_000,
    minMarketCapUsd: null,
    maxMarketCapUsd: null,
    minTokenAgeSeconds: 3_600,
    minSecurityScore: 60,
    allowlist: [],
    blocklist: [],
  };

  const baseQuote = {
    tokenAddress: "So11111111111111111111111111111111111111112",
    chain: "solana",
    side: "buy" as const,
    notionalUsd: 25,
    slippageBps: 100,
    liquidityUsd: 100_000,
    marketCapUsd: 1_000_000,
    tokenAgeSeconds: 86_400,
    securityScore: 20,
    spentTodayUsd: 0,
    currentExposureUsd: 0,
    balancesUsd: 1_000,
  };

  it("accepts a trade inside every limit", () => {
    expect(validateCopyRules(baseRules)).toEqual([]);
    const decision = evaluateCopyRules(baseRules, baseQuote);
    expect(decision.allowed).toBe(true);
    if (decision.allowed) expect(decision.sizeUsd).toBe(50);
  });

  it("blocks a trade when any hard limit is exceeded", () => {
    const decision = evaluateCopyRules(baseRules, {
      ...baseQuote,
      liquidityUsd: 10_000,
      slippageBps: 500,
      spentTodayUsd: 290,
      securityScore: 50,
    });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reasons.join(" ")).toContain("liquidity");
      expect(decision.reasons.join(" ")).toContain("Slippage");
      expect(decision.reasons.join(" ")).toContain("Daily");
      expect(decision.reasons.join(" ")).toContain("risk score");
    }
  });

  it("rejects inconsistent rule sets", () => {
    const errors = validateCopyRules({
      ...baseRules,
      buyMirroring: false,
      fixedBuyUsd: null,
      sizePercent: null,
      maxTradeUsd: 600,
      maxPositionUsd: 500,
      minMarketCapUsd: 2_000_000,
      maxMarketCapUsd: 1_000_000,
    });
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe("risk assessment", () => {
  it("never treats missing provider signals as safe", () => {
    const assessment = assessTokenRisk(
      {
        honeypot: null,
        mintAuthority: null,
        freezeAuthority: null,
        buyTaxBps: null,
        sellTaxBps: null,
        openSource: null,
        proxy: null,
        holderCount: null,
        top10ShareBps: null,
        lpLockedBps: null,
        liquidityUsd: null,
        creatorShareBps: null,
        sources: [],
      },
      "2026-01-01T00:00:00.000Z",
    );
    expect(assessment.score).toBeGreaterThan(0);
    expect(assessment.confidence).toBe(0);
    expect(assessment.unknownCount).toBeGreaterThan(0);
    expect(assessment.level).not.toBe("low");
  });
});
