import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { PortfolioView } from "@/components/portfolio/portfolio-view";
import { OrdersPanel } from "@/components/portfolio/orders-panel";

export const metadata = { title: "Portfolio" };
export const dynamic = "force-dynamic";

export default function PortfolioPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Portfolio"
        description="Balances, trades, fee ledger, watchlist, and stored orders for wallets you linked."
      />
      <AuthGate>
        <div className="space-y-4">
          <PortfolioView />
          <OrdersPanel />
        </div>
      </AuthGate>
    </div>
  );
}
