import { z } from "zod";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Waitlist signup persistence.
 *
 * Writes go through the service-role client only — the `waitlist` table has
 * RLS enabled with no public policies, so this module is the single,
 * server-side write path. When Supabase is not configured (local
 * development without a project) an in-memory fallback keeps the flow
 * testable; production always has Supabase.
 */

export const waitlistSchema = z.object({
  email: z.string().trim().email().max(320),
  twitter: z
    .string()
    .trim()
    .max(40)
    .regex(/^@?[A-Za-z0-9_]{1,15}$/, "Enter a valid X username.")
    .optional()
    .or(z.literal("")),
  ref: z.string().trim().max(64).optional().or(z.literal("")),
});

export type WaitlistInput = z.infer<typeof waitlistSchema>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeTwitter(username: string | undefined): string | null {
  if (!username) return null;
  const cleaned = username.trim().replace(/^@+/, "");
  return cleaned.length > 0 ? cleaned : null;
}

/** In-memory fallback for local development without Supabase. */
const localSignups = new Map<string, { email: string; createdAt: string }>();

export interface WaitlistResult {
  /** Always true on success — duplicate emails get the same neutral answer. */
  ok: boolean;
  /** "supabase" when persisted to the database, "memory" for the dev fallback. */
  backend: "supabase" | "memory";
}

export async function joinWaitlist(input: WaitlistInput): Promise<WaitlistResult> {
  const email = input.email.trim();
  const emailNormalized = normalizeEmail(email);
  const twitter = normalizeTwitter(input.twitter);
  const referredBy = input.ref?.trim() || null;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    // Supabase configured but the service key is missing: fail loudly rather
    // than silently dropping signups into process memory.
    if (isSupabaseConfigured()) throw new Error("Waitlist storage is not configured.");
    if (!localSignups.has(emailNormalized)) {
      localSignups.set(emailNormalized, { email, createdAt: new Date().toISOString() });
    }
    return { ok: true, backend: "memory" };
  }

  const { error } = await admin.from("waitlist").insert({
    email,
    email_normalized: emailNormalized,
    twitter_username: twitter ? `@${twitter}` : null,
    status: "pending",
    source: "website",
    referred_by: referredBy,
  });

  if (error) {
    // 23505 = unique_violation on email_normalized: already on the list.
    // Return the same neutral success — never reveal whether an email exists.
    if (error.code === "23505") return { ok: true, backend: "supabase" };
    throw error;
  }
  return { ok: true, backend: "supabase" };
}
