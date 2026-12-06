import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { ReferralsView } from "@/components/referrals/referrals-view";

export const metadata = { title: "Rewards" };
export const dynamic = "force-dynamic";

export default function RewardsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Rewards"
        description="Earn from referral trading fees. Share your link and earn a share of fees from referred traders."
      />
      <AuthGate>
        <ReferralsView />
      </AuthGate>
    </div>
  );
}
