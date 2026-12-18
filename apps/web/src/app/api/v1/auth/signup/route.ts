import { z } from "zod";
import { cookies } from "next/headers";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { hashPassword, passwordIssues } from "@/lib/auth/local-password";
import { birthDateIssue } from "@/lib/auth/age";
import { issueLocalToken, SESSION_COOKIE, sessionCookieOptions, toSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { isLocalAuthAllowed, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isValidHandle } from "@clouds/core";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
  username: z.string().trim().toLowerCase().min(3).max(24).optional(),
  displayName: z.string().trim().min(1).max(50).optional(),
  referralCode: z.string().trim().max(16).optional(),
  birthDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:signup:${clientIp(req)}`, 10, 600, meta);
  const input = await readJson(req, schema);

  const ageIssue = birthDateIssue(input.birthDate);
  if (ageIssue) throw new ApiError(422, "age_requirement", ageIssue);

  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new ApiError(503, "auth_unavailable", "Supabase auth is not available.");
    const { data, error } = await supabase.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: {
          username: input.username ?? undefined,
          display_name: input.displayName ?? undefined,
          birth_date: input.birthDate,
        },
        emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/api/v1/auth/callback`,
      },
    });
    if (error) throw new ApiError(422, "signup_failed", error.message);
    if (!data.session) {
      return json(
        {
          user: null,
          requiresEmailConfirmation: true,
          message: "Check your email to confirm the account, then sign in.",
        },
        meta,
      );
    }
    return json({ user: data.user ? { id: data.user.id, email: data.user.email } : null }, meta, 201);
  }

  if (!isLocalAuthAllowed()) {
    throw new ApiError(
      503,
      "auth_not_configured",
      "Authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, or enable ALLOW_LOCAL_AUTH for development.",
    );
  }

  const issue = passwordIssues(input.password);
  if (issue) throw new ApiError(422, "weak_password", issue);
  if (input.username && !isValidHandle(input.username)) {
    throw new ApiError(422, "invalid_username", "Use 3–24 lowercase letters, numbers, or underscores.");
  }

  const store = await getStore();
  if (await store.getProfileByEmail(input.email)) {
    throw new ApiError(409, "email_taken", "An account with this email already exists. Sign in instead.");
  }

  let username = input.username;
  if (!username) {
    const base = input.email.split("@")[0].replace(/[^a-z0-9_]/g, "").slice(0, 18) || "trader";
    username = `${base}${Math.floor(Math.random() * 9000 + 1000)}`.slice(0, 24);
  }
  if (await store.getProfileByUsername(username)) {
    throw new ApiError(409, "username_taken", "That username is already taken.");
  }

  const { hash, salt } = await hashPassword(input.password);
  const profile = await store.createProfile({
    username,
    displayName: input.displayName ?? username,
    email: input.email,
    authMode: "local",
  });
  await store.updateProfile(profile.id, {
    settings: { passwordHash: hash, passwordSalt: salt, birthDate: input.birthDate },
  });

  if (input.referralCode) {
    const code = await store.getReferralByCode(input.referralCode);
    if (code && code.userId !== profile.id && code.active) {
      await store.createAttribution({
        code: code.code,
        referrerId: code.userId,
        referredUserId: profile.id,
        status: "pending",
      });
    }
  }

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, issueLocalToken(profile.id), sessionCookieOptions());
  return json({ user: toSessionUser(profile) }, meta, 201);
});
