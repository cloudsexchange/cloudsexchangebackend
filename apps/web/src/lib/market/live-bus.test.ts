import { describe, expect, it } from "vitest";
import { parseLiveBusEntries } from "./live-bus";
import type { LiveEvent } from "./live";

const upsert: LiveEvent = {
  type: "upsert",
  token: {
    chain: "solana",
    tokenAddress: "So11111111111111111111111111111111111111112",
    poolAddress: null,
    dex: null,
    name: "Solana",
    symbol: "SOL",
    imageUrl: null,
    priceUsd: 150,
    marketCapUsd: null,
    fdvUsd: null,
    liquidityUsd: null,
    volume: { m5: null, h1: null, h6: null, h24: null },
    change: { m5: null, m15: null, m30: null, h1: null, h6: null, h24: null },
    txns: {
      m5: { buys: 0, sells: 0 },
      h1: { buys: 0, sells: 0 },
      h24: { buys: 0, sells: 0 },
    },
    createdAt: null,
    discoveredAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    source: "test",
    boosted: false,
    holders: null,
    launchpad: null,
  },
};

describe("parseLiveBusEntries", () => {
  it("decodes batched event payloads in order", () => {
    const entries = [
      ["1-0", ["e", JSON.stringify([upsert, { type: "trade", trade: { chain: "solana" } }])]],
      ["2-0", ["e", JSON.stringify([upsert])]],
    ];
    const { events, lastId } = parseLiveBusEntries(entries, false);
    expect(events).toHaveLength(3);
    expect(events[0].type).toBe("upsert");
    expect(events[2].type).toBe("upsert");
    expect(lastId).toBe("2-0");
  });

  it("reverses first-contact xrevrange output to chronological order", () => {
    const entries = [
      ["2-0", ["e", JSON.stringify([{ type: "upsert", token: { chain: "b" } }])]],
      ["1-0", ["e", JSON.stringify([{ type: "upsert", token: { chain: "a" } }])]],
    ];
    const { events, lastId } = parseLiveBusEntries(entries, true);
    expect((events[0].token as { chain: string }).chain).toBe("a");
    expect((events[1].token as { chain: string }).chain).toBe("b");
    expect(lastId).toBe("2-0");
  });

  it("skips malformed entries but still advances the cursor", () => {
    const entries = [
      ["1-0", ["e", "{not json"]],
      ["2-0", ["other", "field"]],
      ["3-0", ["e", JSON.stringify([upsert])]],
    ];
    const { events, lastId } = parseLiveBusEntries(entries, false);
    expect(events).toHaveLength(1);
    expect(lastId).toBe("3-0");
  });

  it("returns empty for non-array input", () => {
    expect(parseLiveBusEntries(null, false)).toEqual({ events: [], lastId: null });
    expect(parseLiveBusEntries("nope", true)).toEqual({ events: [], lastId: null });
  });
});
