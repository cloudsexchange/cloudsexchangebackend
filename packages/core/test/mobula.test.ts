import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  classifyMobulaHttp,
  mobulaBackoffMs,
  mobulaBlockchain,
  mobulaDoneTtlSeconds,
  mobulaScore,
  normalizeMobulaTokenDetails,
  MOBULA_CHAINS,
} from "../src/mobula";

describe("mobulaBlockchain", () => {
  it("maps supported chains to Mobula identifiers", () => {
    expect(mobulaBlockchain("solana")).toBe("solana");
    expect(mobulaBlockchain("ethereum")).toBe("evm:1");
    expect(mobulaBlockchain("base")).toBe("evm:8453");
    expect(mobulaBlockchain("bsc")).toBe("evm:56");
  });

  it("returns null for unsupported chains", () => {
    expect(mobulaBlockchain("tron")).toBeNull();
    expect(mobulaBlockchain("unknown")).toBeNull();
    expect(MOBULA_CHAINS.tron).toBeUndefined();
  });
});

describe("mobulaScore", () => {
  it("orders higher priority ahead of lower priority", () => {
    const low = mobulaScore(1, 1_000);
    const high = mobulaScore(4, 2_000);
    expect(high).toBeGreaterThan(low);
  });

  it("orders older jobs ahead within the same priority", () => {
    const older = mobulaScore(3, 1_000);
    const newer = mobulaScore(3, 2_000);
    expect(older).toBeGreaterThan(newer);
  });

  it("clamps priority into a safe range", () => {
    expect(mobulaScore(-5, 1)).toBe(mobulaScore(0, 1));
    expect(mobulaScore(99, 1)).toBe(mobulaScore(9, 1));
  });
});

describe("mobulaDoneTtlSeconds", () => {
  it("keeps successful metadata longest and errors shortest", () => {
    expect(mobulaDoneTtlSeconds("ok")).toBeGreaterThan(mobulaDoneTtlSeconds("missing"));
    expect(mobulaDoneTtlSeconds("missing")).toBeGreaterThan(mobulaDoneTtlSeconds("error"));
  });
});

describe("classifyMobulaHttp", () => {
  it("classifies status codes", () => {
    expect(classifyMobulaHttp(429)).toBe("ratelimit");
    expect(classifyMobulaHttp(500)).toBe("server");
    expect(classifyMobulaHttp(503)).toBe("server");
    expect(classifyMobulaHttp(404)).toBe("client");
    expect(classifyMobulaHttp(400)).toBe("client");
    expect(classifyMobulaHttp(401)).toBe("client");
  });
});

describe("mobulaBackoffMs", () => {
  it("grows exponentially and stays within bounds", () => {
    const seq = [1, 2, 3].map((a) => mobulaBackoffMs(a, () => 0));
    expect(seq[0]).toBeGreaterThanOrEqual(500);
    expect(seq[1]).toBeGreaterThanOrEqual(seq[0]);
    expect(seq[2]).toBeGreaterThanOrEqual(seq[1]);
    expect(mobulaBackoffMs(1, () => 0.999)).toBeLessThanOrEqual(2000);
    // Cap: attempt 20 must not exceed ~5min + jitter.
    expect(mobulaBackoffMs(20, () => 0.999)).toBeLessThanOrEqual(300_000);
  });
});

describe("normalizeMobulaTokenDetails", () => {
  const payload = {
    data: {
      address: "So1MintAddressExample111111111111111111111",
      blockchain: "solana",
      name: "Example Coin",
      symbol: "EXM",
      decimals: 6,
      logo: "https://cdn.example.com/logo.png",
      description: "A test token",
      createdAt: "2025-01-01T00:00:00.000Z",
      source: "pumpfun",
      holdersCount: 1234,
      marketCapUSD: 1_000_000,
      marketCapDilutedUSD: 2_000_000,
      liquidityUSD: 50_000,
      athUSD: 0.5,
      atlUSD: 0.0001,
      poolAddress: "PoolAddr111",
      socials: {
        twitter: "https://x.com/example",
        website: "https://example.com",
        telegram: "https://t.me/example",
      },
      security: { noMintAuthority: true, isHoneypot: false },
    },
  };

  it("normalizes a full token/details payload", () => {
    const meta = normalizeMobulaTokenDetails("solana", "So1MintAddressExample111111111111111111111", payload);
    expect(meta).not.toBeNull();
    expect(meta!.name).toBe("Example Coin");
    expect(meta!.symbol).toBe("EXM");
    expect(meta!.logo).toBe("https://cdn.example.com/logo.png");
    expect(meta!.twitter).toBe("https://x.com/example");
    expect(meta!.website).toBe("https://example.com");
    expect(meta!.telegram).toBe("https://t.me/example");
    expect(meta!.athUsd).toBe(0.5);
    expect(meta!.atlUsd).toBe(0.0001);
    expect(meta!.marketCapUsd).toBe(1_000_000);
    expect(meta!.fdvUsd).toBe(2_000_000);
    expect(meta!.security).toEqual({ noMintAuthority: true, isHoneypot: false });
    expect(meta!.provider).toBe("mobula");
  });

  it("returns null for payloads with no usable identity", () => {
    expect(normalizeMobulaTokenDetails("solana", "addr", { data: {} })).toBeNull();
    expect(normalizeMobulaTokenDetails("solana", "addr", null)).toBeNull();
    expect(normalizeMobulaTokenDetails("solana", "addr", "nope")).toBeNull();
  });

  it("tolerates missing optional fields without inventing values", () => {
    const meta = normalizeMobulaTokenDetails("solana", "addr", {
      data: { name: "Only Name" },
    });
    expect(meta!.name).toBe("Only Name");
    expect(meta!.symbol).toBeNull();
    expect(meta!.logo).toBeNull();
    expect(meta!.security).toBeNull();
    expect(meta!.athUsd).toBeNull();
  });
});

describe("frontend isolation", () => {
  it("the web producer module contains no Mobula API endpoint or key usage", () => {
    const file = path.resolve(__dirname, "../../../apps/web/src/lib/market/mobula.ts");
    const source = readFileSync(file, "utf8");
    expect(source).not.toContain("api.mobula.io");
    expect(source).not.toContain("MOBULA_API_KEY");
    expect(source).not.toContain("fetch(");
  });
});
