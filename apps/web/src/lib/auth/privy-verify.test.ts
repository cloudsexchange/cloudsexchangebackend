import { createPublicKey, generateKeyPairSync, sign as signData } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePrivyAppId, resolvePrivyAppIdCandidates } from "./privy-app-id";
import { resetPrivyJwksCache, verifyPrivyAccessToken } from "./privy-verify";

const REAL_APP_ID = "cmx89lv9500ma0hkxm902gm69";
const BASE64_CONFIG = Buffer.from(
  JSON.stringify({ v: "v2", appId: REAL_APP_ID }),
  "utf8",
).toString("base64url");

let privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"];
let jwk: Record<string, unknown>;

beforeEach(() => {
  resetPrivyJwksCache();
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privateKey = pair.privateKey;
  jwk = pair.publicKey.export({ format: "jwk" }) as Record<string, unknown>;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    keys: [{ ...jwk, kid: "test-kid", alg: "RS256" }],
  }))));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeToken(overrides: Record<string, unknown> = {}): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-kid", typ: "JWT" })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({
      aud: REAL_APP_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
      iss: "privy.io",
      sub: "did:privy:test",
      ...overrides,
    }),
  ).toString("base64url");
  const signed = `${header}.${payload}`;
  const sig = signData("sha256", Buffer.from(signed), privateKey);
  return `${signed}.${Buffer.from(sig).toString("base64url")}`;
}

describe("resolvePrivyAppIdCandidates / resolvePrivyAppId", () => {
  const config = { v: "v2", appId: REAL_APP_ID };

  it("returns the plain app ID unchanged", () => {
    expect(resolvePrivyAppIdCandidates([REAL_APP_ID])).toEqual([REAL_APP_ID]);
    expect(resolvePrivyAppId([REAL_APP_ID])).toBe(REAL_APP_ID);
  });

  it("decodes base64url JSON and extracts appId", () => {
    const raw = Buffer.from(JSON.stringify(config), "utf8").toString("base64url");
    expect(resolvePrivyAppId([raw])).toBe(REAL_APP_ID);
  });

  it("decodes standard base64 JSON (with padding) and extracts appId", () => {
    const raw = Buffer.from(JSON.stringify(config), "utf8").toString("base64");
    expect(raw).toEqual(expect.any(String));
    expect(resolvePrivyAppId([raw])).toBe(REAL_APP_ID);
  });

  it("decodes JSON with an unknown top-level key by scanning for an app ID", () => {
    const raw = Buffer.from(
      JSON.stringify({ v: "v2", config: { privyAppId: REAL_APP_ID } }),
      "utf8",
    ).toString("base64url");
    expect(resolvePrivyAppId([raw])).toBe(REAL_APP_ID);
  });

  it("prefers the decoded app ID over the raw base64 blob", () => {
    const raw = Buffer.from(JSON.stringify(config), "utf8").toString("base64url");
    const candidates = resolvePrivyAppIdCandidates([raw]);
    expect(candidates[0]).toBe(REAL_APP_ID);
    expect(resolvePrivyAppId([raw])).toBe(REAL_APP_ID);
  });

  it("includes raw values alongside decoded candidates", () => {
    const raw = Buffer.from(JSON.stringify(config), "utf8").toString("base64url");
    const candidates = resolvePrivyAppIdCandidates([raw, "cmxplain000000000000000"]);
    expect(candidates).toContain(REAL_APP_ID);
    expect(candidates).toContain("cmxplain000000000000000");
  });

  it("returns null when nothing resembles an app ID", () => {
    expect(resolvePrivyAppId([""])).toBeNull();
    expect(resolvePrivyAppId([undefined])).toBeNull();
  });
});

describe("verifyPrivyAccessToken appId resolution", () => {
  const originalAppId = process.env.PRIVY_APP_ID;
  const originalNextPublic = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

  beforeEach(() => {
    if (originalAppId === undefined) delete process.env.PRIVY_APP_ID;
    else process.env.PRIVY_APP_ID = originalAppId;
    if (originalNextPublic === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    else process.env.NEXT_PUBLIC_PRIVY_APP_ID = originalNextPublic;
  });

  afterEach(() => {
    if (originalAppId === undefined) delete process.env.PRIVY_APP_ID;
    else process.env.PRIVY_APP_ID = originalAppId;
    if (originalNextPublic === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    else process.env.NEXT_PUBLIC_PRIVY_APP_ID = originalNextPublic;
  });

  it("verifies when PRIVY_APP_ID is a plain app ID", async () => {
    process.env.PRIVY_APP_ID = REAL_APP_ID;
    const result = await verifyPrivyAccessToken(makeToken());
    expect(result).toEqual({ sub: "did:privy:test" });
  });

  it("decodes base64 JSON PRIVY_APP_ID and verifies against the real app ID", async () => {
    process.env.PRIVY_APP_ID = BASE64_CONFIG;
    const result = await verifyPrivyAccessToken(makeToken());
    expect(result).toEqual({ sub: "did:privy:test" });
  });

  it("accepts a token whose aud is an array containing the decoded app ID", async () => {
    process.env.PRIVY_APP_ID = BASE64_CONFIG;
    const result = await verifyPrivyAccessToken(makeToken({ aud: [REAL_APP_ID, "other"] }));
    expect(result).toEqual({ sub: "did:privy:test" });
  });

  it("rejects a token with the wrong aud", async () => {
    process.env.PRIVY_APP_ID = BASE64_CONFIG;
    const result = await verifyPrivyAccessToken(makeToken({ aud: "wrong-app" }));
    expect(result).toBeNull();
  });

  it("rejects a token with the wrong iss", async () => {
    process.env.PRIVY_APP_ID = REAL_APP_ID;
    const result = await verifyPrivyAccessToken(makeToken({ iss: "https://evil.example" }));
    expect(result).toBeNull();
  });

  it("rejects an expired token", async () => {
    process.env.PRIVY_APP_ID = REAL_APP_ID;
    const result = await verifyPrivyAccessToken(makeToken({ exp: Math.floor(Date.now() / 1000) - 60 }));
    expect(result).toBeNull();
  });

  it("rejects a non-RS256 algorithm", async () => {
    process.env.PRIVY_APP_ID = REAL_APP_ID;
    const header = Buffer.from(JSON.stringify({ alg: "HS256", kid: "test-kid" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      aud: REAL_APP_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
      iss: "privy.io",
      sub: "did:privy:test",
    })).toString("base64url");
    const result = await verifyPrivyAccessToken(`${header}.${payload}.signature`);
    expect(result).toBeNull();
  });

  it("accepts a plain NEXT_PUBLIC app ID when PRIVY_APP_ID is base64 JSON", async () => {
    process.env.PRIVY_APP_ID = BASE64_CONFIG;
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = REAL_APP_ID;
    const result = await verifyPrivyAccessToken(makeToken());
    expect(result).toEqual({ sub: "did:privy:test" });
  });

  it("verifies when PRIVY_APP_ID is standard base64 JSON with padding", async () => {
    process.env.PRIVY_APP_ID = Buffer.from(
      JSON.stringify({ v: "v2", appId: REAL_APP_ID }),
      "utf8",
    ).toString("base64");
    const result = await verifyPrivyAccessToken(makeToken());
    expect(result).toEqual({ sub: "did:privy:test" });
  });

  it("rejects a validly-signed token from a different app ID", async () => {
    process.env.PRIVY_APP_ID = BASE64_CONFIG;
    const otherId = "cmxotherappid000000000000000";
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-kid", typ: "JWT" })).toString(
      "base64url",
    );
    const payload = Buffer.from(JSON.stringify({
      aud: otherId,
      exp: Math.floor(Date.now() / 1000) + 300,
      iss: "privy.io",
      sub: "did:privy:other",
    })).toString("base64url");
    const signed = `${header}.${payload}`;
    const sig = signData("sha256", Buffer.from(signed), privateKey);
    const result = await verifyPrivyAccessToken(`${signed}.${Buffer.from(sig).toString("base64url")}`);
    expect(result).toBeNull();
  });
});

/**
 * Privy access tokens are ES256 (EC P-256, raw R||S signatures), NOT RS256.
 * These tests guard the regression where an RS256-only verifier rejected all
 * valid Privy tokens.
 */
describe("verifyPrivyAccessToken ES256 (EC P-256)", () => {
  let ecPrivateKey: ReturnType<typeof generateKeyPairSync>["privateKey"];
  let ecPublicKey: ReturnType<typeof generateKeyPairSync>["publicKey"];
  const originalAppId = process.env.PRIVY_APP_ID;
  const originalNextPublic = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

  const EC_KID = "es256-kid";

  function ecJwkWithKid(kid: string, publicKey: ReturnType<typeof generateKeyPairSync>["publicKey"]) {
    return { ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid, alg: "ES256", use: "sig" };
  }

  function makeEs256Token(overrides: Record<string, unknown> = {}): string {
    const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: EC_KID, typ: "JWT" })).toString(
      "base64url",
    );
    const payload = Buffer.from(
      JSON.stringify({
        aud: REAL_APP_ID,
        exp: Math.floor(Date.now() / 1000) + 300,
        iss: "privy.io",
        sub: "did:privy:es256",
        ...overrides,
      }),
    ).toString("base64url");
    const signed = `${header}.${payload}`;
    const sig = signData("sha256", Buffer.from(signed), {
      key: ecPrivateKey,
      dsaEncoding: "ieee-p1363",
    });
    return `${signed}.${Buffer.from(sig).toString("base64url")}`;
  }

  beforeEach(() => {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    ecPrivateKey = pair.privateKey;
    ecPublicKey = pair.publicKey;
    process.env.PRIVY_APP_ID = REAL_APP_ID;
    delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      keys: [ecJwkWithKid(EC_KID, ecPublicKey)],
    }))));
  });

  afterEach(() => {
    if (originalAppId === undefined) delete process.env.PRIVY_APP_ID;
    else process.env.PRIVY_APP_ID = originalAppId;
    if (originalNextPublic === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    else process.env.NEXT_PUBLIC_PRIVY_APP_ID = originalNextPublic;
    vi.unstubAllGlobals();
  });

  it("verifies an ES256 access token signed with EC P-256", async () => {
    const result = await verifyPrivyAccessToken(makeEs256Token());
    expect(result).toEqual({ sub: "did:privy:es256" });
  });

  it("rejects an ES256 token with the wrong aud", async () => {
    const result = await verifyPrivyAccessToken(makeEs256Token({ aud: "wrong-app" }));
    expect(result).toBeNull();
  });

  it("rejects an ES256 token signed by a different key than the JWKS", async () => {
    const otherPair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: EC_KID, typ: "JWT" })).toString(
      "base64url",
    );
    const payload = Buffer.from(JSON.stringify({
      aud: REAL_APP_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
      iss: "privy.io",
      sub: "did:privy:es256",
    })).toString("base64url");
    const signed = `${header}.${payload}`;
    const sig = signData("sha256", Buffer.from(signed), {
      key: otherPair.privateKey,
      dsaEncoding: "ieee-p1363",
    });
    const result = await verifyPrivyAccessToken(`${signed}.${Buffer.from(sig).toString("base64url")}`);
    expect(result).toBeNull();
  });

  it("rejects an ES256 token when the JWKS only exposes an RSA key for the kid", async () => {
    const rsaPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaJwk = rsaPair.publicKey.export({ format: "jwk" }) as Record<string, unknown>;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      keys: [{ ...rsaJwk, kid: EC_KID, alg: "RS256", use: "sig" }],
    }))));
    const result = await verifyPrivyAccessToken(makeEs256Token());
    expect(result).toBeNull();
  });
});
