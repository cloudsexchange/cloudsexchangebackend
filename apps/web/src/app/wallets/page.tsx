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
        description="Your embedded wallets are prepared automatically when you sign in. Receive, trade, and send crypto, with external wallets available under Other wallets."
      />
      <AuthGate><WalletsView /></AuthGate>
    </div>
  );
}
