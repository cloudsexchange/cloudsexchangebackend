import { describe, expect, it } from "vitest";
import { isHeartbeatFresh, streamEntryEvent, streamEntryEvents } from "./remote-solana";

describe("isHeartbeatFresh", () => {
  it("accepts a fresh heartbeat even when the worker clock is slightly ahead", () => {
    // Production regression: a ~1.5s future clock skew produced ageMs=-1514
    // and the old ageMs>=0 check marked a live worker stale.
    expect(isHeartbeatFresh(-1514)).toBe(true);
    expect(isHeartbeatFresh(0)).toBe(true);
    expect(isHeartbeatFresh(30_000)).toBe(true);
  });

  it("rejects stale, missing, or absurdly future heartbeats", () => {
    expect(isHeartbeatFresh(null)).toBe(false);
    expect(isHeartbeatFresh(Number.NaN)).toBe(false);
    expect(isHeartbeatFresh(45_000)).toBe(false);
    expect(isHeartbeatFresh(120_000)).toBe(false);
    expect(isHeartbeatFresh(-120_000)).toBe(false);
  });
});

describe("streamEntryEvent", () => {
  it("reads the event payload from an Upstash stream entry", () => {
    const entry = ["1790341484470-0", ["e", '{"v":2,"event":{"type":"BUY"}}']];
    expect(streamEntryEvent(entry)).toBe('{"v":2,"event":{"type":"BUY"}}');
  });

  it("tolerates extra fields before the payload", () => {
    const entry = ["1-0", ["kind", "trade", "e", "{}"]];
    expect(streamEntryEvent(entry)).toBe("{}");
  });

  it("returns null for anything that is not an event entry", () => {
    expect(streamEntryEvent(null)).toBeNull();
    expect(streamEntryEvent([])).toBeNull();
    expect(streamEntryEvent(["1-0", "not-an-array"])).toBeNull();
    expect(streamEntryEvent(["1-0", ["other", "value"]])).toBeNull();
    expect(streamEntryEvent(["1-0", ["e", 42]])).toBeNull();
  });
});

describe("streamEntryEvents", () => {
  it("returns a single-event entry unchanged", () => {
    const entry = ["1-0", ["e", '{"v":2,"event":{"type":"BUY"}}']];
    expect(streamEntryEvents(entry)).toEqual(['{"v":2,"event":{"type":"BUY"}}']);
  });

  it("unpacks a batched entry into individual payloads", () => {
    const entry = ["2-0", ["e", JSON.stringify(['{"a":1}', '{"b":2}', '{"c":3}'])]];
    expect(streamEntryEvents(entry)).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it("encodes object batches back to payload strings", () => {
    const entry = ["3-0", ["e", JSON.stringify([{ a: 1 }, { b: 2 }])]];
    expect(streamEntryEvents(entry)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it("falls back to the raw payload when a batch is malformed", () => {
    const entry = ["4-0", ["e", "[not json"]];
    expect(streamEntryEvents(entry)).toEqual(["[not json"]);
  });

  it("returns nothing for non-event entries", () => {
    expect(streamEntryEvents(null)).toEqual([]);
    expect(streamEntryEvents(["1-0", ["other", "value"]])).toEqual([]);
  });
});
