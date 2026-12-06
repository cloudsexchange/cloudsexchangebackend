import { PageHeader } from "@/components/common/format";
import { LiveDiscovery } from "@/components/market/live-discovery";

export const metadata = { title: "Trending" };
export const dynamic = "force-dynamic";

export default function TrendingPage() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-4">
      <PageHeader
        eyebrow="Live discovery"
        title="Trending"
        description="Tokens ranked by live volume-to-liquidity ratio and short-term momentum across all supported chains."
      />
      <LiveDiscovery view="trending" limit={300} />
    </div>
  );
}
