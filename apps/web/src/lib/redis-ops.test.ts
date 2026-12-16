import { describe, expect, it } from "vitest";
import { instrumentRedis, redisOpsSnapshot, resetRedisOps } from "./redis-ops";

function fakeClient() {
  const calls: string[] = [];
  return {
    calls,
    async get(key: string) {
      calls.push(`get:${key}`);
      return `value:${key}`;
    },
    async incr(key: string) {
      calls.push(`incr:${key}`);
      return 1;
    },
    set(key: string, value: unknown) {
      calls.push(`set:${key}`);
      return Promise.resolve("OK");
    },
    pipeline() {
      const queued: string[] = [];
      return {
        incr(key: string) { queued.push(`incr:${key}`); return this; },
        set(key: string) { queued.push(`set:${key}`); return this; },
        exec() { calls.push(...queued, "exec"); return Promise.resolve([1, "OK"]); },
      };
    },
  };
}

describe("instrumentRedis", () => {
  it("preserves awaited return values", async () => {
    resetRedisOps();
    const client = instrumentRedis(fakeClient());
    await expect(client.get("a")).resolves.toBe("value:a");
    await expect(client.incr("b")).resolves.toBe(1);
    await expect(client.set("c", 1)).resolves.toBe("OK");
  });

  it("counts reads, writes and pipelines", async () => {
    resetRedisOps();
    const client = instrumentRedis(fakeClient());
    await client.get("a");
    await client.incr("b");
    await client.pipeline().incr("x").set("y").exec();
    const snap = redisOpsSnapshot();
    expect(snap.commands).toBe(6); // get + incr + 2 pipeline cmds + exec + set? see below
    expect(snap.reads).toBe(1);
    expect(snap.writes).toBeGreaterThanOrEqual(3);
    expect(snap.byMethod.get).toBe(1);
    expect(snap.byMethod.exec).toBe(1);
  });
});
