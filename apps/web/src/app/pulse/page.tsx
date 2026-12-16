import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PageHeader, Panel } from "@/components/common/format";
import { PulseBoard } from "@/components/market/pulse-board";
import { CalloutMiniList } from "@/components/social/callout-card";
import { CHAINS } from "@clouds/core";

export const dynamic = "force-dynamic";

export default function PulsePage() {
  const liveChains = CHAINS.filter((chain) => chain.marketNetwork && chain.status !== "coming_soon");

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Live market"
        title="Pulse"
        description="Every row is a live pool returned by the market providers. Sort, filter, and open a token to trade it."
        actions={
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-up" />
              {liveChains.length} live market feeds
            </span>
            <Link href="/discover" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-ink-2 hover:border-line-strong hover:text-ink">
              Discover <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        }
      />

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_304px]">
        <div className="min-w-0">
          <PulseBoard />
        </div>

        <aside className="space-y-3">
          <Panel title="Recently called out" dense>
            <CalloutMiniList limit={5} />
          </Panel>
        </aside>
      </div>
    </div>
  );
}
