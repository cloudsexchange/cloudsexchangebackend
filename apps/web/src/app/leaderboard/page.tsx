import { PageHeader } from "@/components/common/format";
import { Leaderboard } from "@/components/social/leaderboard";

export const metadata = { title: "Leaderboard" };
export const dynamic = "force-dynamic";

export default function LeaderboardPage() {
  return (
    <div className="mx-auto max-w-[1180px] space-y-4">
      <PageHeader
        eyebrow="Trader rankings"
        title="Leaderboard"
        description="Rank traders by the realised performance of public callouts. Scored on live prices, not screenshots."
      />
      <Leaderboard />
    </div>
  );
}
