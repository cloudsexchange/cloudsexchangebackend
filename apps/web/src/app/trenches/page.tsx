import { PageHeader } from "@/components/common/format";
import { TrenchesFeed } from "@/components/market/trenches-feed";

export const metadata = { title: "Trenches" };
export const dynamic = "force-dynamic";

export default function TrenchesPage() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      <PageHeader
        eyebrow="Live discovery"
        title="Trenches"
        description="Newly detected tokens streaming in real time across every supported chain. New pairs surface at the top the moment providers see them — no refresh needed."
      />
      <TrenchesFeed limit={400} />
    </div>
  );
}
