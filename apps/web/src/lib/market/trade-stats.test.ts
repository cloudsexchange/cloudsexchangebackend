import { describe, expect, it } from "vitest";
import type { MarketTrade } from "./types";
import { earlyBuyers, topTraders } from "./trade-stats";

function trade(overrides: Partial<MarketTrade>): MarketTrade {
  return {
    txHash: "tx",
    side: "buy",
    volumeUsd: 100,
    priceUsd: 1,
    baseAmount: 1,
    quoteAmount: 100,
    wallet: "walletA",
    timestamp: "2025-01-01T00:00:00.000Z",
    block: null,
    ...overrides,
  };
}

describe("topTraders", () => {
  it("aggregates volume and net per wallet", () => {
    const trades = [
      trade({ wallet: "a", side: "buy", volumeUsd: 100, timestamp: "2025-01-01T00:00:01Z" }),
      trade({ wallet: "a", side: "sell", volumeUsd: 40, timestamp: "2025-01-01T00:00:02Z" }),
      trade({ wallet: "b", side: "buy", volumeUsd: 500, timestamp: "2025-01-01T00:00:03Z" }),
      trade({ wallet: null, side: "buy", volumeUsd: 999 }),
    ];
    const stats = topTraders(trades);
    expect(stats).toHaveLength(2);
    // b has more volume → first.
    expect(stats[0].wallet).toBe("b");
    const a = stats[1];
    expect(a.buys).toBe(1);
    expect(a.sells).toBe(1);
    expect(a.volumeUsd).toBe(140);
    expect(a.netUsd).toBe(60);
  });

  it("respects the limit", () => {
    const trades = Array.from({ length: 10 }, (_, i) =>
      trade({ wallet: `w${i}`, volumeUsd: i + 1 }),
    );
    expect(topTraders(trades, 3)).toHaveLength(3);
  });
});

describe("earlyBuyers", () => {
  it("orders wallets by first observed buy and ignores sells", () => {
    const trades = [
      trade({ wallet: "late", side: "buy", timestamp: "2025-01-01T00:10:00Z" }),
      trade({ wallet: "early", side: "sell", timestamp: "2025-01-01T00:01:00Z" }),
      trade({ wallet: "early", side: "buy", timestamp: "2025-01-01T00:02:00Z" }),
      trade({ wallet: "mid", side: "buy", timestamp: "2025-01-01T00:05:00Z" }),
    ];
    const buyers = earlyBuyers(trades);
    expect(buyers.map((b) => b.wallet)).toEqual(["early", "mid", "late"]);
    expect(buyers[0].firstBuyAt).toBe("2025-01-01T00:02:00Z");
    expect(buyers[0].buys).toBe(1);
  });

  it("counts repeated buys and tracks earliest timestamp", () => {
    const trades = [
      trade({ wallet: "a", side: "buy", timestamp: "2025-01-01T00:05:00Z", volumeUsd: 10 }),
      trade({ wallet: "a", side: "buy", timestamp: "2025-01-01T00:01:00Z", volumeUsd: 20 }),
    ];
    const buyers = earlyBuyers(trades);
    expect(buyers).toHaveLength(1);
    expect(buyers[0].firstBuyAt).toBe("2025-01-01T00:01:00Z");
    expect(buyers[0].buys).toBe(2);
    expect(buyers[0].volumeUsd).toBe(30);
  });
});
