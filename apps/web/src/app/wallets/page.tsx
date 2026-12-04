import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { WalletsView } from "@/components/wallets/wallets-view";

export const metadata = { title: "Wallets" };
export const dynamic = "force-dynamic";

export default function WalletsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Wallets"
        description="Create a standalone Privy wallet to receive, trade, and send crypto. External wallets remain available under Other wallets."
      />
      <AuthGate><WalletsView /></AuthGate>
    </div>
  );
}
