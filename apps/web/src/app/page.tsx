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

/**
 * Public entry point.
 *
 * Waitlist mode ON (default): logged-out visitors get the landing page;
 * authenticated users are sent straight to the terminal at /pulse.
 * WAITLIST_MODE=false opens the terminal to everyone — the landing page
 * stays available as the marketing homepage either way.
 */
export default async function HomePage() {
  const { waitlist } = getPublicConfig();
  if (waitlist.enabled) {
    const user = await getSessionUser();
    if (user) redirect("/pulse");
  }
  return <LandingPage />;
}
