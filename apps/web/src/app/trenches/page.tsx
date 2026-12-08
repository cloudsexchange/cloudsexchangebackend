import { TrenchesColumns } from "@/components/market/trenches-columns";
import { TrenchesFeed } from "@/components/market/trenches-feed";

export const metadata = { title: "Trenches" };
export const dynamic = "force-dynamic";

export default function TrenchesPage() {
  return (
    <div className="mx-auto max-w-[1800px]">
      <TrenchesColumns />
      {/* Full live feed stays available below the three-column board. */}
      <details className="mt-3 rounded-lg border border-line bg-panel">
        <summary className="cursor-pointer px-3 py-2 text-[12px] font-medium text-ink-2 hover:text-ink">
          Advanced live feed — filters, sorting, pause
        </summary>
        <div className="p-3 pt-0">
          <TrenchesFeed limit={400} />
        </div>
      </details>
    </div>
  );
}
