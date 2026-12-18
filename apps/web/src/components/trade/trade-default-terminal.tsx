"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";
import type { LiveToken } from "@/lib/market/live";
import { TokenTerminal } from "@/components/trade/token-terminal";

const FALLBACK_CHAIN = "solana";
const FALLBACK_ADDRESS = "So11111111111111111111111111111111111111112";

export function TradeDefaultTerminal() {
  const query = useQuery({
    queryKey: ["trade-default-token"],
    queryFn: () => api<{ tokens: LiveToken[] }>("/api/v1/market/live?view=trending&limit=1"),
    staleTime: 60_000,
    retry: 1,
  });

  if (query.isLoading) {
    return (
      <div className="grid gap-2.5 lg:grid-cols-[285px_minmax(0,1fr)_305px] xl:grid-cols-[305px_minmax(0,1fr)_316px]">
        <div className="hidden h-[calc(100dvh-108px)] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15] lg:block" />
        <div className="space-y-2.5">
          <div className="h-14 animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
          <div className="h-[440px] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
          <div className="h-[240px] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
        </div>
        <div className="h-[calc(100dvh-108px)] animate-pulse rounded-xl border border-white/[0.06] bg-[#0e0e15]" />
      </div>
    );
  }

  const first = query.data?.tokens?.[0];
  const chain = first?.chain ?? FALLBACK_CHAIN;
  const address = first?.tokenAddress ?? FALLBACK_ADDRESS;

  return <TokenTerminal chain={chain} address={address} />;
}
