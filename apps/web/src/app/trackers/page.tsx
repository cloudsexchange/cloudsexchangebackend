import { PageHeader } from "@/components/common/format";
import { WalletTracker } from "@/components/trackers/wallet-tracker";

export const metadata = { title: "Wallet Tracker" };
export const dynamic = "force-dynamic";

export default function TrackersPage() {
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader
        eyebrow="Intelligence"
        title="Wallet Tracker"
        description="Monitor any wallet's balances and recent on-chain activity. Solana activity is powered by Helius; add wallets to watch their swaps in real time."
      />
      <WalletTracker />
    </div>
  );
}
