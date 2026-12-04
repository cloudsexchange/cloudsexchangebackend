import Link from "next/link";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { PageHeader, Panel } from "@/components/common/format";
import { PulseBoard } from "@/components/market/pulse-board";
import { CalloutMiniList } from "@/components/social/callout-card";
import { getPublicConfig } from "@/lib/env";
import { CHAINS } from "@clouds/core";

export const dynamic = "force-dynamic";

export default function PulsePage() {
  const config = getPublicConfig();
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

          <Panel title="Execution status">
            <ul className="space-y-2 text-[12px]">
              <li className="flex items-start justify-between gap-3">
                <span className="text-ink-2">Solana swaps</span>
                <span className={config.trading.solana.execution ? "text-up" : "text-warn"}>
                  {config.trading.solana.execution ? "Enabled" : "Quotes only"}
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span className="text-ink-2">EVM swaps</span>
                <span className={config.trading.evm.execution ? "text-up" : "text-warn"}>
                  {config.trading.evm.execution ? "Enabled" : config.trading.evm.zeroExConfigured ? "Fee recipient missing" : "Quotes unavailable"}
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span className="text-ink-2">Platform fee</span>
                <span className="num text-ink">0.75% on filled swaps</span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span className="text-ink-2">Order automation</span>
                <span className="text-warn">Worker required</span>
              </li>
            </ul>
            <p className="mt-2 border-t border-line pt-2 text-[11px] leading-relaxed text-ink-3">
              Cells only describe what this deployment can actually do. Quotes are real; signing always happens in your
              own wallet.
            </p>
          </Panel>

          <Panel title="Supported feeds">
            <div className="flex flex-wrap gap-1">
              {CHAINS.filter((chain) => chain.marketNetwork).map((chain) => (
                <Link
                  key={chain.id}
                  href={`/discover?chain=${chain.id}`}
                  className="rounded border border-line px-1.5 py-1 text-[11px] text-ink-2 hover:border-line-strong hover:text-ink"
                >
                  {chain.name}
                  {chain.status === "limited" ? <span className="ml-1 text-[9px] text-warn">limited</span> : null}
                </Link>
              ))}
            </div>
            <p className="mt-2 flex items-start gap-1.5 border-t border-line pt-2 text-[11px] leading-relaxed text-ink-3">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Market data: GeckoTerminal pools and OHLCV, DexScreener discovery. Chains without a verified feed are not
              listed as live.
            </p>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
