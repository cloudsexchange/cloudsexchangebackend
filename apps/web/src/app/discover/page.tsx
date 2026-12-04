import { PageHeader, Panel } from "@/components/common/format";
import { DiscoverSearch } from "@/components/market/discover-search";
import { PulseBoard } from "@/components/market/pulse-board";

export const metadata = { title: "Discover" };
export const dynamic = "force-dynamic";

export default function DiscoverPage() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-4">
      <PageHeader
        eyebrow="Token discovery"
        title="Discover"
        description="Search every indexed live pair, open a token by contract address, then narrow the market with saved filters."
      />

      <DiscoverSearch />

      <div>
        <div className="mb-2 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-medium">Live universe</h2>
            <p className="text-[12px] text-ink-3">Filtered pool data refreshes every 45 seconds. Presets persist in this browser.</p>
          </div>
        </div>
        <PulseBoard />
      </div>

      <Panel title="How discovery resolves tokens">
        <div className="grid gap-3 text-[12px] leading-relaxed text-ink-2 sm:grid-cols-3">
          <div>
            <div className="mb-1 font-medium text-ink">Search</div>
            Search runs against live DEX pairs from DexScreener. A token with no live pair is not tradable and will not
            appear here.
          </div>
          <div>
            <div className="mb-1 font-medium text-ink">Address</div>
            Pasting a contract address opens the token page directly. The link only resolves if a pool exists for that
            chain and address.
          </div>
          <div>
            <div className="mb-1 font-medium text-ink">Filters</div>
            Chain, liquidity, feed, and query are combined server-side. When a provider rate-limits one chain, the rest
            of the result is shown and marked partial.
          </div>
        </div>
      </Panel>
    </div>
  );
}
