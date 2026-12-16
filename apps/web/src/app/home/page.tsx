import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { getPublicConfig } from "@/lib/env";
import { LandingPage } from "@/components/landing/landing-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Clouds.exchange — Trade the market. Not the interface.",
  description:
    "Discover emerging tokens, track smart money, and execute across Solana and major EVM chains from one unified trading terminal. Join the waitlist for early access.",
};

/** Public marketing homepage — same gating as "/". */
export default async function HomeAliasPage() {
  const { waitlist } = getPublicConfig();
  if (waitlist.enabled) {
    const user = await getSessionUser();
    if (user) redirect("/pulse");
  }
  return <LandingPage />;
}
