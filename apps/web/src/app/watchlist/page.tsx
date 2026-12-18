import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { WatchlistView } from "@/components/watchlist/watchlist-view";

export const metadata = { title: "Watchlist" };
export const dynamic = "force-dynamic";

export default function WatchlistPage() {
  return (
    <div className="mx-auto max-w-[1560px] space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Watchlist"
        description="Track tokens with detailed live metrics, custom lists, ordering, and price, market-cap, or volume alerts. Synced to your account across devices."
      />
      <AuthGate message="Sign in to view your watchlist.">
        <WatchlistView />
      </AuthGate>
    </div>
  );
}
