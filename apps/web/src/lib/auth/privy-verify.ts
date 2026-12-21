import { createHash, createPublicKey, verify as verifySignature, type JsonWebKey } from "node:crypto";
import { resolvePrivyAppIdCandidates } from "./privy-app-id";

/**
 * Server-side verification of Privy access tokens.
 *
 * Privy signs access tokens with the app's JWKS published at
 * https://auth.privy.io/api/v1/apps/{appId}/jwks.json. We verify RS256
 * signatures ourselves so no extra dependency is required.
 */

const JWKS_TTL_MS = 10 * 60_000;

/**
 * Convert a JWS ES256 signature (raw 64-byte R||S, IEEE P1363) to DER so it
 * can be verified with the default ECDSA verifier signature format.
 */
function rawEcdsaSignatureToDer(signature: Buffer): Buffer {
  const integer = (buf: Buffer): Buffer => {
    let start = 0;
    while (start < buf.length - 1 && buf[start] === 0) start++;
    let body = buf.subarray(start);
    if ((body[0] ?? 0) & 0x80) body = Buffer.concat([Buffer.from([0x00]), body]);
    return Buffer.concat([Buffer.from([0x02, body.length]), body]);
  };
  const r = integer(signature.subarray(0, 32));
  const s = integer(signature.subarray(32, 64));
  return Buffer.concat([Buffer.from([0x30, r.length + s.length]), r, s]);
}

interface Jwk {
  kty?: string;
  kid?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

let jwksCache: { appId: string; at: number; keys: Jwk[] } | null = null;

/** Last verification failure reason, populated on every call (per-request). */
export interface PrivyVerifyDiagnostic {
  stage:
    | "no_app_id"
    | "not_jwt"
    | "undecodable"
    | "unsupported_alg"
    | "missing_kid"
    | "expired"
    | "wrong_aud"
    | "wrong_iss"
    | "missing_sub"
    | "kid_not_found"
    | "signature_mismatch"
    | "jwks_error"
    | "all_candidates_failed"
    | "ok";
  detail?: Record<string, unknown>;
}
let lastVerifyDiagnostic: PrivyVerifyDiagnostic = { stage: "ok" };

/** Clear the JWKS cache (used by tests to isolate key sets). */
export function resetPrivyJwksCache(): void {
  jwksCache = null;
}

/** Returns the diagnostic from the most recent verifyPrivyAccessToken call. */
export function getLastVerifyDiagnostic(): PrivyVerifyDiagnostic {
  return lastVerifyDiagnostic;
}

function setDiagnostic(stage: PrivyVerifyDiagnostic["stage"], detail?: Record<string, unknown>): void {
  lastVerifyDiagnostic = { stage, detail };
}

async function getJwks(appId: string): Promise<Jwk[]> {
  if (jwksCache && jwksCache.appId === appId && Date.now() - jwksCache.at < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const response = await fetch(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Privy JWKS fetch failed (${response.status})`);
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { appId, at: Date.now(), keys };
  return keys;
}

function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Resolve candidate Privy app IDs from environment. PRIVY_APP_ID may be set to
 * a base64url / standard base64 JSON config object instead of a plain app ID
 * string. Returns all candidates (decoded app IDs first, then raw values) so
 * JWT aud verification can try each one.
 */
function resolveAppIdCandidates(): string[] {
  return resolvePrivyAppIdCandidates([
    process.env.PRIVY_APP_ID,
    process.env.NEXT_PUBLIC_PRIVY_APP_ID,
  ]);
}

export interface PrivyIdentity {
  /** Privy user DID, e.g. did:privy:abc… */
  sub: string;
}

/**
 * Verify a Privy access token and return the user DID. Returns null for any
 * malformed, expired, or wrongly-audienced token.
 */
export async function verifyPrivyAccessToken(token: string): Promise<PrivyIdentity | null> {
  const candidates = resolveAppIdCandidates();
  if (candidates.length === 0) {
    // Privy app ID is not configured on the server. Token verification cannot
    // proceed without it — this is a configuration error, not a user error.
    setDiagnostic("no_app_id");
    console.error("[privy-verify] no app ID configured (PRIVY_APP_ID / NEXT_PUBLIC_PRIVY_APP_ID)");
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    setDiagnostic("not_jwt");
    console.error("[privy-verify] token is not a 3-part JWT");
    return null;
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeSegment(encodedHeader);
  const payload = decodeSegment(encodedPayload);
  if (!header || !payload) {
    setDiagnostic("undecodable");
    console.error("[privy-verify] token header/payload did not decode");
    return null;
  }
  // Privy access tokens are ES256 (EC P-256, raw R||S signatures). RS256 is
  // also accepted for apps that still use RSA keys.
  const isEs256 = header.alg === "ES256";
  const isRs256 = header.alg === "RS256";
  if (!isEs256 && !isRs256) {
    setDiagnostic("unsupported_alg", { alg: header.alg });
    console.error("[privy-verify] unsupported algorithm", { alg: header.alg });
    return null;
  }
  if (typeof header.kid !== "string") {
    setDiagnostic("missing_kid", { alg: header.alg });
    console.error("[privy-verify] token missing kid", { alg: header.alg });
    return null;
  }
  const expectedKty = isEs256 ? "EC" : "RSA";

  const now = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === "number" ? payload.exp : null;
  if (exp == null || exp < now) {
    setDiagnostic("expired", { exp, now });
    console.error("[privy-verify] token expired or missing exp", { exp, now });
    return null;
  }
  const aud = payload.aud;
  const audOk = candidates.some(
    (appId) => aud === appId || (Array.isArray(aud) && aud.includes(appId)),
  );
  if (!audOk) {
    setDiagnostic("wrong_aud", { aud, candidates });
    console.error("[privy-verify] token aud not in candidates", {
      aud,
      candidates,
    });
    return null;
  }
  if (payload.iss !== "privy.io") {
    setDiagnostic("wrong_iss", { iss: payload.iss });
    console.error("[privy-verify] unexpected issuer", { iss: payload.iss });
    return null;
  }
  const sub = typeof payload.sub === "string" ? payload.sub : null;
  if (!sub) {
    setDiagnostic("missing_sub");
    console.error("[privy-verify] token missing sub");
    return null;
  }

  // Try JWKS lookup + signature verification with each candidate app ID until
  // one succeeds. The token's `aud` already matched, so any candidate that
  // verifies the signature (ES256 or RS256) is authoritative.
  for (const appId of candidates) {
    try {
      const keys = await getJwks(appId);
      const jwk = keys.find((key) => key.kid === header.kid && key.kty === expectedKty);
      if (!jwk) {
        setDiagnostic("kid_not_found", {
          appId,
          kid: header.kid,
          alg: header.alg,
          jwksKids: keys.map((k) => `${k.kty}:${k.kid}`),
        });
        console.error("[privy-verify] kid not found in JWKS", {
          appId,
          kid: header.kid,
          alg: header.alg,
          jwksKids: keys.map((k) => `${k.kty}:${k.kid}`),
        });
        continue;
      }
      const publicKey = createPublicKey({ key: jwk as unknown as JsonWebKey, format: "jwk" });
      const signature = Buffer.from(encodedSignature, "base64url");
      const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`);
      // ES256 JWS signatures are raw R||S (IEEE P1363); convert to DER for
      // verification. RS256 signatures are already the raw RSA signature.
      const verifiableSignature = isEs256 ? rawEcdsaSignatureToDer(signature) : signature;
      const ok = verifySignature("sha256", signingInput, publicKey, verifiableSignature);
      if (ok) {
        setDiagnostic("ok");
        return { sub };
      }
      setDiagnostic("signature_mismatch", { appId, kid: header.kid, alg: header.alg });
      console.error("[privy-verify] signature mismatch", { appId, kid: header.kid, alg: header.alg });
    } catch (error) {
      setDiagnostic("jwks_error", {
        appId,
        message: error instanceof Error ? error.message : String(error),
      });
      console.error("[privy-verify] JWKS fetch/verify error", {
        appId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  setDiagnostic("all_candidates_failed", { candidates });
  console.error("[privy-verify] verification failed for all candidates", { candidates });
  return null;
}

export interface PrivyProfileHints {
  email: string | null;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
}

interface PrivyLinkedAccount {
  type?: string;
  email?: string | null;
  address?: string | null;
  name?: string | null;
  username?: string | null;
  profile_picture?: string | null;
  profilePicture?: string | null;
  avatar_url?: string | null;
}

/**
 * Fetch public profile hints for a Privy user. Requires PRIVY_APP_SECRET.
 * Returns nulls rather than throwing when the API is unreachable — login
 * still succeeds with a generated username.
 */
export async function fetchPrivyProfileHints(sub: string): Promise<PrivyProfileHints> {
  const candidates = resolveAppIdCandidates();
  const appId = candidates[0] ?? null;
  const appSecret = process.env.PRIVY_APP_SECRET;
  const hints: PrivyProfileHints = { email: null, displayName: null, username: null, avatarUrl: null };
  if (!appId || !appSecret) return hints;

  try {
    const response = await fetch(`https://api.privy.io/v1/users/${encodeURIComponent(sub)}`, {
      headers: {
        authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}`,
        "privy-app-id": appId,
      },
      cache: "no-store",
    });
    if (!response.ok) return hints;
    const user = (await response.json()) as { linked_accounts?: PrivyLinkedAccount[] };
    const accounts = user.linked_accounts ?? [];

    const oauth = accounts.find((a) => a.type === "google_oauth" || a.type === "twitter_oauth" || a.type === "apple_oauth");
    const emailAccount = accounts.find((a) => a.type === "email" && typeof a.email === "string");
    const twitter = accounts.find((a) => a.type === "twitter_oauth");

    hints.email = oauth?.email ?? emailAccount?.email ?? null;
    hints.displayName = oauth?.name ?? twitter?.name ?? null;
    hints.username = twitter?.username ?? null;
    hints.avatarUrl = oauth?.profile_picture ?? oauth?.profilePicture ?? oauth?.avatar_url ?? twitter?.profile_picture ?? null;
    return hints;
  } catch {
    return hints;
  }
}

/** Deterministic profile id so repeat Privy logins resolve the same account. */
export function privyProfileId(sub: string): string {
  const hex = createHash("sha256").update(`clouds:privy:${sub}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
