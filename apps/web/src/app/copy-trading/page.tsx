import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { CopyTradingView } from "@/components/copy/copy-trading-view";

export const metadata = { title: "Copy Trading" };
export const dynamic = "force-dynamic";

export default function CopyTradingPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Automation"
        title="Copy Trading"
        description="Mirror a public wallet with explicit spend, slippage, liquidity, and security limits. Execution is gated by the automation worker and your wallet."
      />
      <AuthGate><CopyTradingView /></AuthGate>
    </div>
  );
}
