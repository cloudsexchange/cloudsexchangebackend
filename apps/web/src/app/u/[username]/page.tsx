import { TraderProfile } from "@/components/social/trader-profile";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ username: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { username } = await params;
  return { title: `@${username} · Trader` };
}

export default async function ProfilePage({ params }: PageProps) {
  const { username } = await params;
  return <TraderProfile username={username} />;
}
