import { describe, expect, it } from "vitest";
import { ConfigError, readConfig } from "./config";

const base = {
  HELIUS_API_KEY: "test-helius-key",
  // RPC ingestion is opt-in; tests that exercise endpoint validation enable it.
  SOLANA_INDEXER_RPC_ENABLED: "true",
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

  it("refuses the public Solana RPC without an explicit opt-in", () => {
    expect(() =>
      readConfig({
        SOLANA_INDEXER_RPC_ENABLED: "true",
        UPSTASH_REDIS_REST_URL: base.UPSTASH_REDIS_REST_URL,
        UPSTASH_REDIS_REST_TOKEN: base.UPSTASH_REDIS_REST_TOKEN,
        HELIUS_RPC_URL: "https://api.mainnet.solana.com",
        HELIUS_WS_URL: "wss://api.mainnet.solana.com",
      }),
    ).toThrow(ConfigError);
  });

  it("allows the public Solana RPC only with SOLANA_INDEXER_ALLOW_PUBLIC_RPC", () => {
    const config = readConfig({
      SOLANA_INDEXER_RPC_ENABLED: "true",
      UPSTASH_REDIS_REST_URL: base.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: base.UPSTASH_REDIS_REST_TOKEN,
      HELIUS_RPC_URL: "https://api.mainnet.solana.com",
      HELIUS_WS_URL: "wss://api.mainnet.solana.com",
      SOLANA_INDEXER_ALLOW_PUBLIC_RPC: "true",
    });
    expect(config.heliusRpcUrl).toBe("https://api.mainnet.solana.com");
  });

  it("does not append public RPC fallbacks when a Helius key is configured", () => {
    const config = readConfig(base);
    expect(config.rpcEndpoints.some((url) => url.includes("api.mainnet.solana.com"))).toBe(false);
    expect(config.wsEndpoints.some((url) => url.includes("api.mainnet.solana.com"))).toBe(false);
    expect(config.rpcEndpoints.some((url) => url.includes("helius-rpc.com"))).toBe(true);
  });

  it("appends public RPC fallbacks only when explicitly allowed", () => {
    const config = readConfig({ ...base, SOLANA_INDEXER_ALLOW_PUBLIC_RPC: "true" });
    expect(config.rpcEndpoints).toContain("https://api.mainnet.solana.com");
    expect(config.wsEndpoints).toContain("wss://api.mainnet.solana.com");
  });

  it("lists every missing required variable at once", () => {
    // RPC disabled by default: HELIUS_API_KEY is not required unless
    // SOLANA_INDEXER_RPC_ENABLED=true.
    expect(missingOf(() => readConfig({}))).toEqual([
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
    ]);
    expect(missingOf(() => readConfig({ SOLANA_INDEXER_RPC_ENABLED: "true" }))).toEqual([
      "HELIUS_API_KEY",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
    ]);
  });

  it("disables RPC ingestion by default and honors the opt-in flag", () => {
    const disabled = readConfig({
      UPSTASH_REDIS_REST_URL: base.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: base.UPSTASH_REDIS_REST_TOKEN,
    });
    expect(disabled.rpcEnabled).toBe(false);
    expect(disabled.heliusApiKey).toBe("");
    const enabled = readConfig({ ...base });
    expect(enabled.rpcEnabled).toBe(true);
    const forcedOff = readConfig({ ...base, MARKET_DATA_DISABLE_HELIUS: "true" });
    expect(forcedOff.rpcEnabled).toBe(false);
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

describe("mobula config", () => {
  it("defaults to disabled with a 1 RPS / 250 daily budget", () => {
    const config = readConfig(base);
    expect(config.mobula.enabled).toBe(false);
    expect(config.mobula.apiKey).toBeNull();
    expect(config.mobula.maxRps).toBe(1);
    expect(config.mobula.maxDailyRequests).toBe(250);
    expect(config.mobula.baseUrl).toBe("https://api.mobula.io");
  });

  it("reads MOBULA_* overrides", () => {
    const config = readConfig({
      ...base,
      MOBULA_ENABLED: "true",
      MOBULA_API_KEY: "mk_test",
      MOBULA_MAX_RPS: "2",
      MOBULA_MAX_DAILY_REQUESTS: "500",
      MOBULA_BASE_URL: "https://mobula.example.com",
    });
    expect(config.mobula).toEqual({
      enabled: true,
      apiKey: "mk_test",
      maxRps: 2,
      maxDailyRequests: 500,
      baseUrl: "https://mobula.example.com",
    });
  });

  it("rejects out-of-range rate limits", () => {
    expect(() => readConfig({ ...base, MOBULA_MAX_RPS: "0" })).toThrow(ConfigError);
    expect(() => readConfig({ ...base, MOBULA_MAX_RPS: "11" })).toThrow(ConfigError);
    expect(() => readConfig({ ...base, MOBULA_MAX_DAILY_REQUESTS: "0" })).toThrow(ConfigError);
  });
});
