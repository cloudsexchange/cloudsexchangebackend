import { NextResponse } from "next/server";
import { privyJwks } from "@/lib/auth/privy-jwt";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(privyJwks(), {
    headers: { "cache-control": "public, max-age=300" },
  });
}
