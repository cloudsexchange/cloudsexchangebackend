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
        description="Link public addresses for balances and orders. Non-custodial: the platform never holds keys or funds."
      />
      <AuthGate><WalletsView /></AuthGate>
    </div>
  );
}
