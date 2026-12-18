import Link from "next/link";
import { PageHeader, Panel } from "@/components/common/format";
import { SmartMoneyBoard } from "@/components/smart-money/smart-money-board";
import { CalloutMiniList } from "@/components/social/callout-card";

export const metadata = { title: "Smart Money" };
export const dynamic = "force-dynamic";

export default function SmartMoneyPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Wallet intelligence"
        title="Smart Money"
        description="Wallets disclosed on public callouts, ranked by realised callout performance, alongside live liquidity turnover. No wallet is labelled “smart” by inference."
        actions={
          <Link href="/social?tab=leaderboard" className="rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 hover:border-line-strong hover:text-ink">
            Trader leaderboard
          </Link>
        }
      />

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_304px]">
        <div className="min-w-0"><SmartMoneyBoard /></div>
        <aside className="space-y-3">
          <Panel title="How this is built" dense>
            <div className="space-y-2 p-3 text-[11px] leading-relaxed text-ink-2">
              <p>
                This view joins two real sources: the wallet address a trader chose to disclose on a callout, and the
                live pool turnover from GeckoTerminal.
              </p>
              <p>
                A wallet with no disclosed callout cannot appear here. A wallet with no scored callout shows an empty
                return, not a fabricated one.
              </p>
              <p className="text-ink-3">
                Institutional labels, fund attribution, and on-chain wallet clustering require a paid labeling provider
                and are not claimed.
              </p>
            </div>
          </Panel>
          <Panel title="Recent callouts" dense>
            <CalloutMiniList limit={5} />
          </Panel>
        </aside>
      </div>
    </div>
  );
}
