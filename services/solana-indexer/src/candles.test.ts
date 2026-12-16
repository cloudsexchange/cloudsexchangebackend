import { describe, expect, it } from "vitest";
import { CandleStore } from "./candles";

interface Write {
  key: string;
  value: string;
  ttl: number;
}

function makeStore(publish?: (key: string, value: string, ttl: number) => Promise<void>) {
  const writes: Write[] = [];
  const store = new CandleStore(
    publish ??
      (async (key, value, ttl) => {
        writes.push({ key, value, ttl });
      }),
  );
  return { store, writes };
}

const swap = (mint: string) => ({
  mint,
  priceUsd: 0.5,
  quoteUsd: 10,
  blockTime: 1_700_000_000,
});

describe("CandleStore focus gating", () => {
  it("writes nothing while no chart has registered interest", async () => {
    const { store, writes } = makeStore();
    store.onSwap(swap("mintA"));

    await store.flush(new Set());
    expect(writes).toHaveLength(0);

    // An empty set means "readers exist but none for this mint".
    await store.flush(new Set(["mintB:60"]));
    expect(writes).toHaveLength(0);
  });

  it("persists only the focused (mint, interval) pair and defers the rest", async () => {
    const { store, writes } = makeStore();
    store.onSwap(swap("mintA"));

    await store.flush(new Set(["mintA:60"]));
    expect(writes).toHaveLength(1);
    expect(writes[0].key).toBe("clouds:solana:candles:mintA:60");

    // The deferred intervals are still dirty, so a later viewer gets the tail.
    await store.flush(new Set(["mintA:5"]));
    expect(writes).toHaveLength(2);
    expect(writes[1].key).toBe("clouds:solana:candles:mintA:5");
  });

  it("keeps a key dirty when the write fails so the tail is not lost", async () => {
    let fail = true;
    const retried: string[] = [];
    const { store } = makeStore(async (key) => {
      if (fail) throw new Error("redis unavailable");
      retried.push(key);
    });

    store.onSwap(swap("mintA"));
    await store.flush(new Set(["mintA:60"]));
    expect(retried).toHaveLength(0);

    fail = false;
    await store.flush(new Set(["mintA:60"]));
    expect(retried).toEqual(["clouds:solana:candles:mintA:60"]);
  });

  it("writes a bounded tail capped at the newest candles", async () => {
    const { store, writes } = makeStore();
    for (let i = 0; i < 400; i += 1) {
      store.onSwap({ ...swap("mintA"), blockTime: 1_700_000_000 + i * 60 });
    }
    await store.flush(new Set(["mintA:60"]));

    const [{ value }] = writes;
    const points = JSON.parse(value) as Array<{ t: number }>;
    expect(points.length).toBeLessThanOrEqual(180);
    expect(points[0].t).toBeLessThan(points[points.length - 1].t);
  });
});
