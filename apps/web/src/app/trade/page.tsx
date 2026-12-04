import Link from "next/link";
import { CHAINS } from "@clouds/core";
import { PageHeader, Panel } from "@/components/common/format";
import { PulseBoard } from "@/components/market/pulse-board";

export const metadata = { title: "Trade" };
export const dynamic = "force-dynamic";

export default function TradeIndexPage() {
  const tradable = CHAINS.filter((chain) => chain.marketNetwork !== null);

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Execution"
        title="Trade"
        description="Open any live pool and trade it from your own wallet. Choose a token below, or paste a contract address in search."
      />

      <Panel title="Open a token">
        <div className="grid gap-2 text-[12px] text-ink-2 sm:grid-cols-3">
          <p>
            Every market row on this page links to a token terminal with live candles, trades, security signals, and a
            quote-driven order panel.
          </p>
          <p>
            Solana routes settle through Jupiter. EVM routes settle through the 0x aggregator. When an execution
            dependency is missing, the panel says exactly which variable is required instead of simulating a trade.
          </p>
          <p>
            The platform fee is 0.75% (75 bps) of the completed swap notional and is recorded in an idempotent ledger
            keyed by transaction hash.
          </p>
        </div>
      </Panel>

      <div>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-medium">Live markets</h2>
            <p className="text-[12px] text-ink-3">Select a token to open its terminal.</p>
          </div>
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
