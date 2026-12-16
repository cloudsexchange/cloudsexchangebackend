import { describe, expect, it } from "vitest";
import { groupTradesByMint, packStreamEntries, STREAM_EVENTS_PER_ENTRY } from "./redis";

const MINT_A = "A".repeat(44);
const MINT_B = "B".repeat(44);

const trade = (mint: string, index = 0) =>
  JSON.stringify({ v: 1, trade: { tokenAddress: mint, txHash: `sig-${mint.slice(0, 1)}-${index}` } });

describe("groupTradesByMint", () => {
  it("groups swaps by their mint", () => {
    const grouped = groupTradesByMint([trade(MINT_A, 1), trade(MINT_B), trade(MINT_A, 2)]);
    expect(grouped.get(MINT_A)).toHaveLength(2);
    expect(grouped.get(MINT_B)).toHaveLength(1);
  });

  it("drops mints with no open page when a focus set is known", () => {
    const grouped = groupTradesByMint([trade(MINT_A, 1), trade(MINT_B)], new Set([MINT_B]));
    expect([...grouped.keys()]).toEqual([MINT_B]);
  });

  it("keeps every mint when focus has not been read yet", () => {
    const grouped = groupTradesByMint([trade(MINT_A), trade(MINT_B)], null);
    expect(grouped.size).toBe(2);
  });

  it("writes nothing when no page is open", () => {
    expect(groupTradesByMint([trade(MINT_A)], new Set()).size).toBe(0);
  });

  it("ignores malformed payloads and invalid mints", () => {
    const grouped = groupTradesByMint([
      "not-json",
      JSON.stringify({ trade: { tokenAddress: "short" } }),
      JSON.stringify({ event: { tokenMint: MINT_A } }),
    ]);
    expect(grouped.size).toBe(0);
  });
});

describe("packStreamEntries", () => {
  it("packs a batch into one XADD payload", () => {
    const entries = packStreamEntries(["a", "b", "c"]);
    expect(entries).toHaveLength(1);
    expect(JSON.parse(entries[0])).toEqual(["a", "b", "c"]);
  });

  it("leaves a single event as a plain payload for older consumers", () => {
    expect(packStreamEntries(["only"])).toEqual(["only"]);
  });

  it("splits oversized batches across entries", () => {
    const records = Array.from({ length: STREAM_EVENTS_PER_ENTRY * 2 + 1 }, (_, i) => `e${i}`);
    const entries = packStreamEntries(records);
    expect(entries).toHaveLength(3);
    expect(JSON.parse(entries[0])).toHaveLength(STREAM_EVENTS_PER_ENTRY);
    expect(entries[2]).toBe(`e${STREAM_EVENTS_PER_ENTRY * 2}`);
  });
});
