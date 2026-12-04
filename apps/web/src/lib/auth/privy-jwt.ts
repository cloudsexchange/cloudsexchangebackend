import { createPrivateKey, createPublicKey, createSign } from "node:crypto";

const KEY_ID = "cloudsexchange-privy-auth-v1";

function privateKey() {
  const configured = process.env.PRIVY_JWT_PRIVATE_KEY;
  if (!configured) return null;
  return createPrivateKey(configured.replace(/\\n/g, "\n"));
}

export function privyJwks() {
  const key = privateKey();
  if (!key) return { keys: [] };
  const jwk = createPublicKey(key).export({ format: "jwk" });
  return {
    keys: [{ kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", use: "sig", kid: KEY_ID }],
  };
}

export function createPrivyAuthToken(userId: string) {
  const key = privateKey();
  if (!key) throw new Error("PRIVY_JWT_PRIVATE_KEY is not configured.");
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid: KEY_ID })}.${encode({
    sub: userId,
    aud: "cloudsexchange-privy",
    iat: now,
    exp: now + 5 * 60,
  })}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  return `${unsigned}.${signer.sign(key).toString("base64url")}`;
}
