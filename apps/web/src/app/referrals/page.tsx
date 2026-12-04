import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { ReferralsView } from "@/components/referrals/referrals-view";

export const metadata = { title: "Referrals" };
export const dynamic = "force-dynamic";

export default function ReferralsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Account"
        title="Referrals"
        description="Share a signup link and earn a share of platform fees from the traders you refer. Every reward is tied to a recorded fee."
      />
      <AuthGate><ReferralsView /></AuthGate>
    </div>
  );
}
