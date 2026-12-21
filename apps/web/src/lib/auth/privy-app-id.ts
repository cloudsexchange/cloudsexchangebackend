/**
 * Resolve the Privy app ID from raw environment values.
 *
 * PRIVY_APP_ID / NEXT_PUBLIC_PRIVY_APP_ID may be:
 *  - a plain Privy app ID (e.g. "cmx89lv9500ma0hkxm902gm69"),
 *  - base64url-encoded JSON (e.g. "eyJ2IjoidjIiLCJjIj…"),
 *  - standard base64-encoded JSON (with + / / padding),
 *  - a JSON object string.
 *
 * Decoding is attempted with several alphabets and padding variants because
 * Vercel/CI exports are inconsistent about which base64 variant they store.
 * The resolver is pure (no Node APIs) so it is safe to call from client bundles.
 */

const APP_ID_KEYS = ["appId", "privyAppId", "app_id", "appID", "id"];

/** Privy app IDs are short alphanumeric tokens; reject versions/flags. */
function looksLikeAppId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!/^[A-Za-z][A-Za-z0-9_-]{10,63}$/.test(value)) return false;
  return !/^(v\d+)$/i.test(value);
}

function decodeBase64Json(raw: string): Record<string, unknown> | null {
  const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
  const variants = Array.from(new Set([raw, normalized]));
  for (const variant of variants) {
    const padded = variant + "=".repeat((4 - (variant.length % 4)) % 4);
    for (const candidate of [variant, padded]) {
      try {
        const binary = atob(candidate);
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        const text = new TextDecoder().decode(bytes);
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // try next variant
      }
    }
  }
  return null;
}

function extractAppIdFromObject(obj: Record<string, unknown>): string[] {
  const found: string[] = [];
  const push = (value: unknown) => {
    if (looksLikeAppId(value) && !found.includes(value)) found.push(value);
  };

  for (const key of APP_ID_KEYS) {
    push(obj[key]);
  }
  // one level of nesting (e.g. { config: { appId } })
  for (const key of Object.keys(obj)) {
    const nested = obj[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      for (const key2 of APP_ID_KEYS) push((nested as Record<string, unknown>)[key2]);
    }
  }
  // last resort: any top-level string that looks like an app ID
  for (const key of Object.keys(obj)) push(obj[key]);
  return found;
}

/**
 * Return candidate Privy app IDs, most-likely first. Always includes the raw
 * values so a plain app ID is never dropped. The verifier tries each candidate
 * for `aud` matching + JWKS verification until one succeeds.
 */
export function resolvePrivyAppIdCandidates(rawValues: Array<string | null | undefined>): string[] {
  const candidates: string[] = [];
  const push = (value: string) => {
    if (value && !candidates.includes(value) && candidates.length < 8) candidates.push(value);
  };

  for (const raw of rawValues) {
    if (!raw) continue;
    let decoded: Record<string, unknown> | null = null;
    if (raw.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") decoded = parsed;
      } catch {
        decoded = null;
      }
    }
    if (!decoded) decoded = decodeBase64Json(raw);
    if (decoded) {
      for (const id of extractAppIdFromObject(decoded)) push(id);
    }
    push(raw);
  }
  return candidates;
}

/** Return the single best app ID (decoded preferred) for client config. */
export function resolvePrivyAppId(rawValues: Array<string | null | undefined>): string | null {
  const candidates = resolvePrivyAppIdCandidates(rawValues);
  // Prefer a candidate that is not itself a base64/JSON blob: the Privy client
  // needs the plain app ID, not the encoded config.
  for (const candidate of candidates) {
    const isEncodedBlob = decodeBase64Json(candidate) !== null;
    if (!isEncodedBlob) return candidate;
  }
  return candidates[0] ?? null;
}
