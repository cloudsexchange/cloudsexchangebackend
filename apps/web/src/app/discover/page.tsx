import { DiscoverSearch } from "@/components/market/discover-search";
import { DiscoverBoard } from "@/components/market/discover-board";

export const metadata = { title: "Discover" };
export const dynamic = "force-dynamic";

export default function DiscoverPage() {
  return (
    <div className="mx-auto max-w-[1680px] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[16px] font-semibold tracking-tight text-ink">Discover</h1>
        <div className="w-full sm:max-w-[420px]">
          <DiscoverSearch />
        </div>
      </div>

      <DiscoverBoard />
    </div>
  );
}
