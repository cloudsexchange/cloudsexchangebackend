import { describe, expect, it } from "vitest";
import { ConfigError, readConfig } from "./config";

const base = {
  HELIUS_API_KEY: "test-helius-key",
  UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "test-token",
};

function missingOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    if (error instanceof ConfigError) return error.missing;
    throw error;
  }
  throw new Error("expected ConfigError");
}

describe("readConfig", () => {
  it("accepts a distributed configuration", () => {
    const config = readConfig(base);
    expect(config.heliusApiKey).toBe("test-helius-key");
    expect(config.redis).toEqual({ url: base.UPSTASH_REDIS_REST_URL, token: base.UPSTASH_REDIS_REST_TOKEN });
    expect(config.port).toBe(8080);
    expect(config.tradesKey).toBe("clouds:solana:trades");
    expect(config.eventsKey).toBe("clouds:solana:events");
    expect(config.healthKey).toBe("clouds:worker:solana:health");
    expect(config.heliusRpcUrl).toContain("mainnet.helius-rpc.com");
    expect(config.heliusWsUrl).toContain("wss://mainnet.helius-rpc.com");
    expect(config.rpcConcurrency).toBe(4);
  });

  it("honours explicit RPC and WebSocket endpoints", () => {
    const config = readConfig({
      ...base,
      HELIUS_RPC_URL: "https://rpc.example.com",
      HELIUS_WS_URL: "wss://ws.example.com",
    });
    expect(config.heliusRpcUrl).toBe("https://rpc.example.com");
    expect(config.heliusWsUrl).toBe("wss://ws.example.com");
  });

  it("rejects a non-mainnet endpoint unless explicitly allowed", () => {
    expect(() => readConfig({ ...base, HELIUS_RPC_URL: "https://api.devnet.solana.com" })).toThrow(ConfigError);
    expect(
      readConfig({ ...base, HELIUS_RPC_URL: "https://api.devnet.solana.com", SOLANA_ALLOW_NON_MAINNET: "true" })
        .heliusRpcUrl,
    ).toBe("https://api.devnet.solana.com");
  });

  it("lists every missing required variable at once", () => {
    expect(missingOf(() => readConfig({}))).toEqual([
      "HELIUS_API_KEY",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
    ]);
  });

  it("allows an explicit local-only diagnostic mode", () => {
    const config = readConfig({
      HELIUS_API_KEY: "test-helius-key",
      SOLANA_INDEXER_ALLOW_LOCAL_ONLY: "true",
    });
    expect(config.redis).toBeNull();
    expect(config.allowLocalOnly).toBe(true);
  });

  it("rejects a half-configured Redis in local-only mode", () => {
    expect(
      missingOf(() =>
        readConfig({
          HELIUS_API_KEY: "test-helius-key",
          SOLANA_INDEXER_ALLOW_LOCAL_ONLY: "1",
          UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        }),
      ),
    ).toEqual(["UPSTASH_REDIS_REST_TOKEN"]);
  });

  it("rejects a non-public Redis endpoint", () => {
    expect(() =>
      readConfig({
        ...base,
        UPSTASH_REDIS_REST_URL: "redis://private.railway.internal:6379",
      }),
    ).toThrow(ConfigError);
  });

  it("validates numeric limits instead of silently accepting junk", () => {
    expect(() => readConfig({ ...base, PORT: "not-a-port" })).toThrow(ConfigError);
    expect(() => readConfig({ ...base, PORT: "70000" })).toThrow(ConfigError);
    expect(readConfig({ ...base, PORT: "3001" }).port).toBe(3001);
  });
});
