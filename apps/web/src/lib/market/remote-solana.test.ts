import { describe, expect, it } from "vitest";
import { streamEntryEvent, streamEntryEvents } from "./remote-solana";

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
