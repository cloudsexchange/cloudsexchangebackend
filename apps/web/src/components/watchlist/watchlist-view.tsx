"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Price, TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface WatchItem {
  id: string;
  chain: string;
  tokenAddress: string;
  symbol: string | null;
  name: string | null;
  note: string | null;
  createdAt: string;
  addedPriceUsd: number | null;
  priceUsd: number | null;
  imageUrl: string | null;
  chainName: string;
}

interface WatchesResponse {
  watches: WatchItem[];
}

export function WatchlistView() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["watchlist"],
    queryFn: () => api<WatchesResponse>("/api/v1/watchlist"),
    refetchInterval: 30_000,
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean }>(`/api/v1/watchlist?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      toast.success("Removed from watchlist");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const watches = query.data?.watches ?? [];

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[12px] text-ink-3">
          {query.isLoading ? "Loading…" : `${watches.length} token${watches.length === 1 ? "" : "s"} watched`}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-[11px]"
          onClick={() => void query.refetch()}
        >
          <Loader2 className={query.isFetching ? "h-3 w-3 animate-spin" : "hidden"} />
          Refresh
        </Button>
      </div>

      {query.isLoading ? (
        <div className="space-y-2 p-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-elevated" />
          ))}
        </div>
      ) : query.isError ? (
        <div className="px-4 py-10 text-center text-[13px] text-ink-3">
          {errorMessage(query.error)}
        </div>
      ) : watches.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <p className="text-[13px] font-medium text-ink-2">No watched tokens yet</p>
          <p className="mt-1 text-[12px] text-ink-3">
            Star any token in Discover or a token page to track it here.
          </p>
          <Button asChild size="sm" className="mt-4">
            <Link href="/discover">Browse Discover</Link>
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {watches.map((watch) => {
            const chain = getChain(watch.chain);
            return (
              <li key={watch.id} className="flex items-center gap-3 px-3 py-2.5">
                <TokenAvatar symbol={watch.symbol} imageUrl={watch.imageUrl} address={watch.tokenAddress} chain={watch.chain} size={30} />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/trade/${watch.chain}/${watch.tokenAddress}`}
                    className="flex items-center gap-1.5 text-[13px] font-medium text-ink hover:text-brand-bright"
                  >
                    <span className="truncate">{watch.symbol ?? shortAddress(watch.tokenAddress, 4, 4)}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 text-ink-3" />
                  </Link>
                  <div className="flex items-center gap-1.5 text-[10px] text-ink-3">
                    <span>{watch.chainName}</span>
                    <span>·</span>
                    <span className="num">{shortAddress(watch.tokenAddress, 4, 4)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <Price value={watch.priceUsd} />
                  {watch.addedPriceUsd != null ? (
                    <WatchlistChange added={watch.addedPriceUsd} current={watch.priceUsd} />
                  ) : (
                    <div className="mt-0.5 text-[10px] text-ink-3" title={`Added ${new Date(watch.createdAt).toLocaleString("en-US")}`}>
                      added {new Date(watch.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    </div>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${watch.symbol ?? "token"} from watchlist`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(watch.id)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-ink-3 hover:text-down" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function WatchlistChange({ added, current }: { added: number; current: number | null }) {
  if (current == null || !Number.isFinite(current) || added <= 0) {
    return (
      <div className="mt-0.5 text-[10px] text-ink-3">price unavailable</div>
    );
  }
  const diff = current - added;
  const pct = (diff / added) * 100;
  const tone = diff > 0 ? "text-up" : diff < 0 ? "text-down" : "text-ink-3";
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
  return (
    <div className={cn("mt-0.5 text-[10px] num", tone)} title={`Added at $${added.toPrecision(6)}`}>
      {sign}${Math.abs(diff).toPrecision(3)} ({sign}{pct.toFixed(2)}%)
    </div>
  );
}
