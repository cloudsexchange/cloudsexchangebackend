"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Megaphone, RefreshCw } from "lucide-react";
import { getChain } from "@clouds/core";
import { api } from "@/lib/client";
import { PageHeader } from "@/components/common/format";
import { TokenAvatar } from "@/components/common/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Callout {
  id: string;
  chain: string;
  tokenAddress: string;
  type: string;
  source: string;
  sourceLabel: string;
  timestamp: string;
  url: string | null;
  detail: string | null;
}

const TYPE_LABEL: Record<string, string> = {
  token_boosted: "Boost",
  token_profile_created: "New profile",
  token_profile_updated: "Profile update",
  community_takeover: "Takeover",
};

const TYPE_TONE: Record<string, string> = {
  token_boosted: "bg-brand/15 text-brand-bright",
  token_profile_created: "bg-up/15 text-up",
  token_profile_updated: "bg-elevated text-ink-2",
  community_takeover: "bg-warn/15 text-warn",
};

export default function CalloutsPage() {
  const [chain, setChain] = useState("all");
  const [type, setType] = useState("all");
  const query = useQuery({
    queryKey: ["market-callouts"],
    queryFn: () => api<{ callouts: Callout[] }>("/api/v1/market/callouts?limit=200"),
    refetchInterval: 60_000,
  });

  const chains = useMemo(() => [...new Set((query.data?.callouts ?? []).map((c) => c.chain))].sort(), [query.data]);
  const types = useMemo(() => [...new Set((query.data?.callouts ?? []).map((c) => c.type))].sort(), [query.data]);
  const rows = useMemo(
    () => (query.data?.callouts ?? []).filter((c) => (chain === "all" || c.chain === chain) && (type === "all" || c.type === type)),
    [query.data, chain, type],
  );

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <PageHeader
        eyebrow="External signals"
        title="Callouts"
        description="Paid boosts, new token profiles and community takeovers detected on DexScreener. Every entry keeps its source and timestamp."
      />

      <div className="flex flex-wrap items-center gap-2">
        <select value={chain} onChange={(e) => setChain(e.target.value)} className="h-8 rounded-md border border-line bg-panel px-2 text-[12px] text-ink">
          <option value="all">All chains</option>
          {chains.map((c) => <option key={c} value={c}>{getChain(c)?.name ?? c}</option>)}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} className="h-8 rounded-md border border-line bg-panel px-2 text-[12px] text-ink">
          <option value="all">All types</option>
          {types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t] ?? t}</option>)}
        </select>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", query.isFetching && "animate-spin")} /> Refresh
        </Button>
        <span className="text-[11px] text-ink-3">{rows.length} signals · refreshes every 60s</span>
      </div>

      <div className="overflow-hidden rounded-lg border border-line bg-panel">
        <table className="dt min-w-[720px]">
          <thead>
            <tr>
              <th className="w-8 pl-3">#</th>
              <th>Token</th>
              <th>Signal</th>
              <th>Source</th>
              <th className="text-right">Detail</th>
              <th className="pr-3 text-right">Time</th>
            </tr>
          </thead>
          <tbody>
            {query.isLoading
              ? Array.from({ length: 8 }).map((_, i) => <tr key={i}><td colSpan={6} className="px-3"><div className="h-5 animate-pulse rounded bg-elevated" /></td></tr>)
              : null}
            {!query.isLoading && rows.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-[13px] text-ink-3">
                <Megaphone className="mx-auto mb-2 h-5 w-5 text-ink-3" />
                No external signals right now. Boosts and profile events appear here as DexScreener publishes them.
              </td></tr>
            ) : null}
            {rows.map((callout, index) => {
              const chainDef = getChain(callout.chain);
              return (
                <tr key={callout.id} className="group">
                  <td className="num pl-3 text-[12px] text-ink-3">{index + 1}</td>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <TokenAvatar symbol={callout.tokenAddress.slice(0, 4)} chain={callout.chain} size={24} />
                      <div className="min-w-0">
                        {callout.url ? (
                          <a href={callout.url} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-ink hover:text-brand-bright">
                            {callout.tokenAddress.slice(0, 6)}…{callout.tokenAddress.slice(-4)}
                          </a>
                        ) : (
                          <Link href={`/trade/${callout.chain}/${callout.tokenAddress}`} className="font-mono text-[12px] text-ink hover:text-brand-bright">
                            {callout.tokenAddress.slice(0, 6)}…{callout.tokenAddress.slice(-4)}
                          </Link>
                        )}
                        <div className="text-[10px] uppercase text-ink-3">{chainDef?.shortName ?? callout.chain}</div>
                      </div>
                    </div>
                  </td>
                  <td><Badge className={cn("border-0 text-[10px]", TYPE_TONE[callout.type] ?? "bg-elevated text-ink-2")}>{TYPE_LABEL[callout.type] ?? callout.type}</Badge></td>
                  <td className="text-[12px] text-ink-2">{callout.sourceLabel}</td>
                  <td className="max-w-[280px] truncate text-right text-[11px] text-ink-3">{callout.detail ?? "—"}</td>
                  <td className="num pr-3 text-right text-[11px] text-ink-3">{new Date(callout.timestamp).toLocaleTimeString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ink-3">
        Signals are detection events only — a boost or profile is paid promotion or a self-published page, not a recommendation.
      </p>
    </div>
  );
}
