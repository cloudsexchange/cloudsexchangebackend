import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/portfolio";
  const safeNext = next.startsWith("/") ? next : "/portfolio";
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? url.origin;

  if (!isSupabaseConfigured() || !code) {
    return NextResponse.redirect(`${appUrl}/login?error=auth_callback_failed`);
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.redirect(`${appUrl}/login?error=auth_unavailable`);
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(`${appUrl}/login?error=${encodeURIComponent(error.message)}`);
  }
  return NextResponse.redirect(`${appUrl}${safeNext}`);
}
