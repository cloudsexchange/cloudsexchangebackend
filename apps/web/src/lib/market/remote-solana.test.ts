import { describe, expect, it } from "vitest";
import { streamEntryEvent } from "./remote-solana";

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
