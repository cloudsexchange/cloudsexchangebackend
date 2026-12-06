import Link from "next/link";
import { CHAINS } from "@clouds/core";
import { PageHeader } from "@/components/common/format";
import { PulseBoard } from "@/components/market/pulse-board";

export const metadata = { title: "Trade" };
export const dynamic = "force-dynamic";

export default function TradeIndexPage() {
  const tradable = CHAINS.filter((chain) => chain.marketNetwork !== null);

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Execution" title="Trade" />

      <div>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] font-medium">Live markets</h2>
          <div className="flex flex-wrap gap-1">
            {tradable.map((chain) => (
              <Link
                key={chain.id}
                href={`/discover?chain=${chain.id}`}
                className="rounded border border-line px-2 py-1 text-[11px] text-ink-2 hover:border-line-strong hover:text-ink"
              >
                {chain.shortName}
              </Link>
            ))}
          </div>
        </div>
        <PulseBoard />
      </div>
    </div>
  );
}
