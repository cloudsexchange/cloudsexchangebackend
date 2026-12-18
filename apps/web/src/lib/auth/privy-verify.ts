import { createHash, createPublicKey, createVerify, type JsonWebKey } from "node:crypto";

/**
 * Server-side verification of Privy access tokens.
 *
 * Privy signs access tokens with the app's JWKS published at
 * https://auth.privy.io/api/v1/apps/{appId}/jwks.json. We verify RS256
 * signatures ourselves so no extra dependency is required.
 */

const JWKS_TTL_MS = 10 * 60_000;

interface Jwk {
  kty?: string;
  kid?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

let jwksCache: { appId: string; at: number; keys: Jwk[] } | null = null;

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
 * Resolve the Privy app ID from environment. PRIVY_APP_ID may be set to a
 * base64-encoded JSON config object (e.g. from a dashboard export) instead of
 * a plain app ID string. In that case, extract the `appId` / `privyAppId`
 * field from the decoded object so JWT `aud` verification matches.
 */
function resolvePrivyAppId(): string | null {
  const raw = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!raw) return null;
  // Looks like base64-encoded JSON (starts with "eyJ" = base64url of "{")
  if (raw.startsWith("eyJ") || raw.startsWith("{")) {
    try {
      const decoded = raw.startsWith("eyJ")
        ? JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
        : JSON.parse(raw);
      return (decoded.appId ?? decoded.privyAppId ?? null) as string | null;
    } catch {
      // Fall back to raw value if decoding fails
    }
  }
  return raw;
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
  const appId = resolvePrivyAppId();
  if (!appId) {
    // Privy app ID is not configured on the server. Token verification cannot
    // proceed without it — this is a configuration error, not a user error.
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeSegment(encodedHeader);
  const payload = decodeSegment(encodedPayload);
  if (!header || !payload) return null;
  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

  const now = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === "number" ? payload.exp : null;
  if (exp == null || exp < now) return null;
  const aud = payload.aud;
  const audOk = aud === appId || (Array.isArray(aud) && aud.includes(appId));
  if (!audOk) return null;
  if (payload.iss !== "privy.io") return null;
  const sub = typeof payload.sub === "string" ? payload.sub : null;
  if (!sub) return null;

  try {
    const keys = await getJwks(appId);
    const jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) return null;
    const publicKey = createPublicKey({ key: jwk as unknown as JsonWebKey, format: "jwk" });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();
    const signature = Buffer.from(encodedSignature, "base64url");
    if (!verifier.verify(publicKey, signature)) return null;
    return { sub };
  } catch {
    return null;
  }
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
  const appId = resolvePrivyAppId();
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
