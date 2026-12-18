import { DiscoverSearch } from "@/components/market/discover-search";
import { DiscoverBoard } from "@/components/market/discover-board";

export const metadata = { title: "Discover" };
export const dynamic = "force-dynamic";

export default function DiscoverPage() {
  return (
    <div className="mx-auto max-w-[1680px]">
      <div className="mb-3 flex items-baseline gap-2">
        <h1 className="text-[15px] font-semibold text-ink">Discover</h1>
      </div>

      <DiscoverSearch />

      <div className="mt-3">
        <DiscoverBoard />
      </div>
    </div>
  );
}
