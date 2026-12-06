import { PageHeader } from "@/components/common/format";
import { LiveDiscovery } from "@/components/market/live-discovery";

export const metadata = { title: "New Pairs" };
export const dynamic = "force-dynamic";

export default function NewPairsPage() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-4">
      <PageHeader
        eyebrow="Live discovery"
        title="New Pairs"
        description="Newly created liquidity pools and token listings the moment providers detect them. Updates in real time."
      />
      <LiveDiscovery view="new-pairs" limit={300} />
    </div>
  );
}
