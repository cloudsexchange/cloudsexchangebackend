import { describe, expect, it } from "vitest";
import { displayMarketCap, MAX_PLAUSIBLE_USD, plausibleUsd } from "./plausible";

describe("plausibleUsd", () => {
  it("rejects non-positive, non-finite, and absurd values", () => {
    expect(plausibleUsd(null)).toBeNull();
    expect(plausibleUsd(undefined)).toBeNull();
    expect(plausibleUsd(0)).toBeNull();
    expect(plausibleUsd(-5)).toBeNull();
    expect(plausibleUsd(Number.NaN)).toBeNull();
    expect(plausibleUsd(Number.POSITIVE_INFINITY)).toBeNull();
    expect(plausibleUsd(MAX_PLAUSIBLE_USD + 1)).toBeNull();
  });

  it("passes through plausible values", () => {
    expect(plausibleUsd(1_250_000)).toBe(1_250_000);
    expect(plausibleUsd(MAX_PLAUSIBLE_USD)).toBe(MAX_PLAUSIBLE_USD);
  });
});

describe("displayMarketCap", () => {
  it("prefers a coherent market cap", () => {
    expect(displayMarketCap(1_000_000, 2_000_000)).toEqual({
      value: 1_000_000,
      kind: "marketcap",
    });
  });

  it("falls back to FDV when market cap is missing", () => {
    expect(displayMarketCap(null, 2_000_000)).toEqual({ value: 2_000_000, kind: "fdv" });
    expect(displayMarketCap(undefined, 2_000_000)).toEqual({ value: 2_000_000, kind: "fdv" });
  });

  it("treats a market cap far above FDV as corrupt and uses FDV", () => {
    // Solana USDC shape observed from DexScreener: ~$9.9T MC vs $3.8B FDV.
    expect(displayMarketCap(9_908_426_357_046, 3_845_843_856)).toEqual({
      value: 3_845_843_856,
      kind: "fdv",
    });
  });

  it("ignores absurd provider values on both fields", () => {
    expect(displayMarketCap(MAX_PLAUSIBLE_USD * 10, 5_000_000)).toEqual({
      value: 5_000_000,
      kind: "fdv",
    });
    expect(displayMarketCap(MAX_PLAUSIBLE_USD * 10, MAX_PLAUSIBLE_USD * 10)).toBeNull();
    expect(displayMarketCap(null, null)).toBeNull();
  });
});
