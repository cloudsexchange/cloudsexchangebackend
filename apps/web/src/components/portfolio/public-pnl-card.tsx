"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Loader2 } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import type { PnlCardConfig, PnlCardSnapshot } from "@/lib/pnl-card";
import { downloadPnlCard, PnlCardCanvas } from "@/components/portfolio/pnl-card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface PublicCardResponse {
  card: {
    slug: string;
    tokenSymbol: string | null;
    tokenName: string | null;
    config: PnlCardConfig;
    snapshot: PnlCardSnapshot;
    createdAt: string;
  };
}

export function PublicPnlCard({ slug }: { slug: string }) {
  const query = useQuery({
    queryKey: ["public-pnl-card", slug],
    queryFn: () => api<PublicCardResponse>(`/api/v1/public/pnl/${encodeURIComponent(slug)}`),
    retry: 1,
  });

  if (query.isLoading) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#08080c] text-ink">
        <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
      </div>
    );
  }
  if (query.error || !query.data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#08080c] px-4 text-ink">
        <div className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#101018] p-6 text-center">
          <h1 className="text-[16px] font-semibold">This PNL card is unavailable</h1>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{query.error ? errorMessage(query.error) : "The link may be incomplete or the card was removed."}</p>
          <Button asChild size="sm" className="mt-4"><a href="/trade">Open Clouds.exchange</a></Button>
        </div>
      </div>
    );
  }

  const { card } = query.data;
  const data = { tokenSymbol: card.tokenSymbol, config: card.config, snapshot: card.snapshot };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#08080c] px-3 py-8 text-ink">
      <div className="w-full max-w-[980px]">
        <PnlCardCanvas
          data={data}
          className="shadow-2xl shadow-black/50"
        />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          size="sm"
          className="h-9 rounded-xl"
          onClick={() => {
            void downloadPnlCard(data).then(
              () => toast.success("PNG downloaded"),
              (error) => toast.error(error instanceof Error ? error.message : "Download failed"),
            );
          }}
        >
          <Download className="h-3.5 w-3.5" /> Download PNG
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-9 rounded-xl"
          onClick={() => {
            void navigator.clipboard.writeText(window.location.href).then(
              () => toast.success("Link copied"),
              () => toast.error("Could not copy link"),
            );
          }}
        >
          Copy link
        </Button>
        <a
          href="/trade"
          className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12px] text-ink-3 transition-colors hover:text-ink"
        >
          Trade on Clouds.exchange <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <p className="max-w-lg text-center text-[10px] leading-relaxed text-ink-3">
        {card.snapshot.realized
          ? "Realized PNL from confirmed trade history, net of trading fees. Partial closes release cost basis proportionally."
          : "Unrealized PNL from a tracked cost-basis lot compared to the current live token price."}{" "}
        Past performance does not guarantee future results. Not financial advice.
      </p>
    </div>
  );
}
