import Link from "next/link";
import { Dices } from "lucide-react";
import { PageHeader } from "@/components/common/format";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Predictions" };
export const dynamic = "force-dynamic";

export default function PredictionsPage() {
  return (
    <div className="mx-auto max-w-[720px]">
      <PageHeader
        eyebrow="Trade"
        title="Predictions"
        description="Event markets and prediction trading are coming to Clouds.exchange."
      />
      <div className="panel space-y-4 p-6 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-line bg-elevated">
          <Dices className="h-6 w-6 text-brand-bright" />
        </div>
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Prediction markets are in development</h2>
          <p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-ink-3">
            Prediction markets require an event-resolution oracle and market-making
            infrastructure. Spot trading, discovery and wallet tools are fully available today.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button asChild size="sm">
            <Link href="/trade">Open spot trading</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/discover">Discover tokens</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
