import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getStore } from "@/lib/db";
import type { ProfileRecord } from "@/lib/db/types";
import { adminEmails, isSupabaseConfigured, sessionSecret } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { SessionUser } from "./types";

export const SESSION_COOKIE = "clouds_session";
const MAX_AGE = 60 * 60 * 24 * 30;

interface LocalTokenPayload {
  uid: string;
  exp: number;
}

function sign(value: string): string {
  return createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

export function issueLocalToken(userId: string): string {
  const payload: LocalTokenPayload = { uid: userId, exp: Date.now() + MAX_AGE * 1000 };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function verifyLocalToken(token: string | undefined): LocalTokenPayload | null {
  if (!token) return null;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const expected = sign(encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as LocalTokenPayload;
    if (!payload.uid || !Number.isFinite(payload.exp) || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function toSessionUser(profile: ProfileRecord): SessionUser {
  return {
    id: profile.id,
    email: profile.email,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    bio: profile.bio,
    role: profile.role,
    authMode: profile.authMode,
    createdAt: profile.createdAt,
  };
}

export function usernameFromEmail(email: string | undefined): string {
  const base = (email?.split("@")[0] ?? "trader")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 18);
  const safe = base.length >= 3 ? base : `trader${base}`;
  return `${safe}${Math.floor(Math.random() * 9000 + 1000)}`.slice(0, 24);
}

/** Resolve the authenticated user from Supabase cookies or a signed local session. */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data, error } = await supabase.auth.getUser();
      // No Supabase session is not fatal: Privy-bridged and local accounts
      // authenticate with the signed clouds_session cookie instead.
      if (!error && data.user) {
        const store = await getStore();
        let profile = await store.getProfileById(data.user.id);
        if (!profile) {
          // First authenticated request provisions a public profile.
          const email = data.user.email ?? null;
          let attempt = 0;
          while (!profile && attempt < 4) {
            const username = usernameFromEmail(email ?? undefined);
            try {
              profile = await store.createProfile({
                username,
                displayName: email?.split("@")[0] ?? username,
                email,
                avatarUrl: (data.user.user_metadata?.avatar_url as string | undefined) ?? null,
                authMode: "supabase",
                role: email && adminEmails().includes(email.toLowerCase()) ? "admin" : "user",
              });
            } catch {
              attempt += 1;
            }
          }
        }
        return profile ? { ...toSessionUser(profile), email: data.user.email ?? null } : null;
      }
    }
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const payload = verifyLocalToken(token);
  if (!payload) return null;
  const store = await getStore();
  const profile = await store.getProfileById(payload.uid);
  if (!profile) return null;
  return toSessionUser(profile);
}

export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "You do not have access to this resource.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function assertAdmin(user: SessionUser): void {
  if (user.role !== "admin") throw new ForbiddenError("Administrator access required.");
}

export function sessionCookieOptions(maxAge = MAX_AGE) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
