import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { WatchlistView } from "@/components/watchlist/watchlist-view";

export const metadata = { title: "Watchlist" };
export const dynamic = "force-dynamic";

export default function WatchlistPage() {
  return (
    <div className="mx-auto max-w-[960px] space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Watchlist"
        description="Tokens you are tracking. Prices refresh automatically; open any token to trade it."
      />
      <AuthGate message="Sign in to view your watchlist.">
        <WatchlistView />
      </AuthGate>
    </div>
  );
}
