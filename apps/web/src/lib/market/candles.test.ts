import { describe, expect, it } from "vitest";
import { aggregateCandles, aggregateTrades, fallbackTimeframe, mergeTrades } from "./candles";
import type { Candle, MarketTrade } from "./types";
import { timeframeSeconds } from "./types";

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN = "TokenMint1111111111111111111111111111111111";

function trade(partial: Partial<MarketTrade>): MarketTrade {
  return {
    txHash: "tx1",
    side: "buy",
    volumeUsd: 100,
    priceUsd: 0.001,
    baseAmount: null,
    quoteAmount: null,
    wallet: null,
    timestamp: "2024-01-01T00:00:10.000Z",
    block: null,
    ...partial,
  };
}

describe("aggregateTrades", () => {
  it("builds OHLCV buckets from real trade prints", () => {
    const trades = [
      trade({ txHash: "a", timestamp: "2024-01-01T00:00:10Z", priceUsd: 1, volumeUsd: 10 }),
      trade({ txHash: "b", timestamp: "2024-01-01T00:00:20Z", priceUsd: 2, volumeUsd: 20 }),
      trade({ txHash: "c", timestamp: "2024-01-01T00:00:50Z", priceUsd: 0.5, volumeUsd: 5 }),
      trade({ txHash: "d", timestamp: "2024-01-01T00:01:05Z", priceUsd: 3, volumeUsd: 30 }),
    ];
    const candles = aggregateTrades(trades, 60);
    expect(candles).toHaveLength(2);
    expect(candles[0]).toMatchObject({ open: 1, high: 2, low: 0.5, close: 0.5, volume: 35 });
    expect(candles[1]).toMatchObject({ open: 3, high: 3, low: 3, close: 3, volume: 30 });
  });

  it("skips trades without a usable price", () => {
    const candles = aggregateTrades(
      [trade({ priceUsd: null }), trade({ priceUsd: Number.NaN }), trade({ priceUsd: 5 })],
      60,
    );
    expect(candles).toHaveLength(1);
    expect(candles[0].close).toBe(5);
  });

  it("handles out-of-order timestamps", () => {
    const candles = aggregateTrades(
      [
        trade({ txHash: "late", timestamp: "2024-01-01T00:00:50Z", priceUsd: 9 }),
        trade({ txHash: "early", timestamp: "2024-01-01T00:00:10Z", priceUsd: 1 }),
      ],
      60,
    );
    expect(candles).toHaveLength(1);
    expect(candles[0].open).toBe(1);
    expect(candles[0].close).toBe(9);
  });
});

describe("mergeTrades", () => {
  it("dedupes by tx hash + timestamp + side", () => {
    const a = trade({ txHash: "x", timestamp: "2024-01-01T00:00:00Z" });
    const b = trade({ txHash: "x", timestamp: "2024-01-01T00:00:00Z" });
    const c = trade({ txHash: "y", timestamp: "2024-01-01T00:00:00Z" });
    expect(mergeTrades([a, b], [c])).toHaveLength(2);
  });
});

describe("aggregateCandles", () => {
  const candles: Candle[] = [
    { time: 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { time: 120, open: 1.5, high: 3, low: 1, close: 2.5, volume: 20 },
    { time: 180, open: 2.5, high: 4, low: 2, close: 3.5, volume: 30 },
  ];

  it("merges smaller candles into UTC-aligned target buckets", () => {
    // 60s candles -> 120s target: buckets at t=0..120 and 120..240
    const out = aggregateCandles(candles, 120);
    expect(out).toHaveLength(2);
    // t=60 falls in bucket [0,120); t=120 and t=180 fall in [120,240).
    expect(out[0]).toMatchObject({ time: 0, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 });
    expect(out[1]).toMatchObject({ time: 120, open: 1.5, high: 4, low: 1, close: 3.5, volume: 50 });
  });

  it("returns [] for empty input", () => {
    expect(aggregateCandles([], 300)).toEqual([]);
  });
});

describe("fallbackTimeframe", () => {
  it("returns a smaller supported timeframe for aggregate targets", () => {
    expect(fallbackTimeframe("1h")).toBe("15m");
    expect(fallbackTimeframe("5m")).toBe("1m");
    expect(fallbackTimeframe("1w")).toBe("1d");
  });
  it("returns null for the finest OHLCV timeframe", () => {
    expect(fallbackTimeframe("1m")).toBeNull();
    expect(fallbackTimeframe("1s")).toBeNull();
  });
});

describe("timeframeSeconds", () => {
  it("covers every supported timeframe", () => {
    for (const tf of ["1s","5s","15s","30s","1m","3m","5m","15m","30m","1h","4h","1d","1w"] as const) {
      expect(timeframeSeconds(tf)).toBeGreaterThan(0);
    }
  });
});
