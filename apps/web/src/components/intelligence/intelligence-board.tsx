"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bot, Gauge, RefreshCw, TriangleAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface Mover {
  chain: string;
  chainName: string;
  symbol: string;
  name: string;
  address: string;
  priceUsd: number | null;
  change24h: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
}

interface IntelligenceResponse {
  summary: {
    pools: number;
    volume24hUsd: number;
    liquidityUsd: number;
    gainers: number;
    losers: number;
    medianChange24h: number | null;
    breadth: number | null;
    newPools24h: number;
    regime: "risk_on" | "neutral" | "risk_off" | "insufficient_data";
    turnover: number | null;
  };
  briefing: string[];
  movers: { gainers: Mover[]; losers: Mover[] };
  ai: { configured: boolean; narrative: string | null; error: string | null; model: string | null; note: string };
  failures: string[];
  partial: boolean;
  chains: { id: string; name: string }[];
  fetchedAt: string;
}

const REGIME: Record<string, { label: string; className: string }> = {
  risk_on: { label: "Risk-on", className: "border-up/40 bg-up/10 text-up" },
  neutral: { label: "Neutral", className: "border-line bg-elevated text-ink-2" },
  risk_off: { label: "Risk-off", className: "border-down/40 bg-down/10 text-down" },
  insufficient_data: { label: "Insufficient data", className: "border-warn/40 bg-warn/10 text-warn" },
};

const compact = (value: number | null) => {
  if (value == null) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

export function IntelligenceBoard() {
  const [moverTab, setMoverTab] = useState<"gainers" | "losers">("gainers");

  const query = useQuery({
    queryKey: ["intelligence"],
    queryFn: () => api<IntelligenceResponse>("/api/v1/intelligence"),
    refetchInterval: 120_000,
  });

  const data = query.data;
  const regime = REGIME[data?.summary.regime ?? "insufficient_data"];

  const metrics = data
    ? [
        { label: "Pools tracked", value: data.summary.pools.toLocaleString("en-US") },
        { label: "24h volume", value: compact(data.summary.volume24hUsd) },
        { label: "Tracked liquidity", value: compact(data.summary.liquidityUsd) },
        { label: "Median 24h", value: data.summary.medianChange24h == null ? "—" : `${data.summary.medianChange24h.toFixed(2)}%`, tone: (data.summary.medianChange24h ?? 0) >= 0 ? "up" : "down" },
        { label: "Breadth positive", value: data.summary.breadth == null ? "—" : `${Math.round(data.summary.breadth * 100)}%` },
        { label: "Gainers / losers", value: `${data.summary.gainers} / ${data.summary.losers}` },
        { label: "New pools 24h", value: String(data.summary.newPools24h) },
        { label: "Volume / liquidity", value: data.summary.turnover == null ? "—" : `${data.summary.turnover.toFixed(2)}×` },
      ]
    : [];

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <Gauge className="h-3.5 w-3.5 text-ink-3" />
          <span className="text-[12px] text-ink-2">Market regime</span>
          <Badge variant="outline" className={cn("text-[10px] uppercase", regime.className)}>{regime.label}</Badge>
          <span className="ml-auto text-[10px] text-ink-3">
            {data ? `Updated ${new Date(data.fetchedAt).toLocaleTimeString("en-US", { hour12: false })}` : "Loading"}
          </span>
          <Button variant="ghost" size="icon-sm" onClick={() => void query.refetch()} aria-label="Refresh intelligence">
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
          </Button>
        </div>

        {query.error ? (
          <div className="flex items-center justify-between gap-2 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMessage(query.error)}
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        {data?.partial ? (
          <div className="flex items-center gap-2 border-b border-line bg-warn/10 px-3 py-1.5 text-[11px] text-warn">
            <TriangleAlert className="h-3 w-3" />
            Partial data. These chains failed to respond: {data.failures.join(", ")}.
          </div>
        ) : null}

        <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
          {(query.isLoading ? Array.from({ length: 8 }).map((_, index) => ({ label: `metric-${index}`, value: "…" })) : metrics).map((metric) => (
            <div key={metric.label} className="bg-panel px-3 py-2">
              <dt className="text-[10px] uppercase tracking-wide text-ink-3">{metric.label}</dt>
              <dd className={cn("num mt-0.5 text-[14px] font-medium", "tone" in metric && metric.tone === "up" ? "text-up" : "tone" in metric && metric.tone === "down" ? "text-down" : "text-ink")}>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="panel overflow-hidden">
          <header className="flex h-10 items-center gap-2 border-b border-line px-3 text-[12px] font-medium text-ink-2">
            <Bot className="h-3.5 w-3.5" /> Briefing
            <Badge variant="outline" className="ml-auto text-[10px]">
              {data?.ai.configured ? `AI · ${data.ai.model}` : "Rule-based"}
            </Badge>
          </header>
          <div className="space-y-2 p-3">
            {query.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-4 animate-pulse rounded bg-elevated" />)}
              </div>
            ) : (
              data?.briefing.map((line, index) => (
                <p key={index} className="text-[12px] leading-relaxed text-ink-2">{line}</p>
              ))
            )}

            {data?.ai.narrative ? (
              <div className="mt-2 space-y-2 border-t border-line pt-2">
                <div className="rail-label">AI narrative</div>
                {data.ai.narrative.split(/\n+/).filter(Boolean).map((paragraph, index) => (
                  <p key={index} className="text-[12px] leading-relaxed text-ink-2">{paragraph}</p>
                ))}
              </div>
            ) : null}

            {data ? (
              <p className="border-t border-line pt-2 text-[10px] leading-relaxed text-ink-3">
                {data.ai.note}
                {data.ai.error ? ` Provider error: ${data.ai.error}` : ""}
              </p>
            ) : null}
          </div>
        </div>

        <div className="panel overflow-hidden">
          <div className="flex h-10 items-center gap-1 border-b border-line px-2">
            <button
              onClick={() => setMoverTab("gainers")}
              className={cn("focus-ring h-7 rounded px-2 text-[11px]", moverTab === "gainers" ? "bg-hover font-medium text-up" : "text-ink-3 hover:text-ink-2")}
            >
              Gainers
            </button>
            <button
              onClick={() => setMoverTab("losers")}
              className={cn("focus-ring h-7 rounded px-2 text-[11px]", moverTab === "losers" ? "bg-hover font-medium text-down" : "text-ink-3 hover:text-ink-2")}
            >
              Losers
            </button>
            <span className="ml-auto pr-1 text-[10px] text-ink-3">of {data?.summary.pools ?? 0} live pools</span>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            <ul className="divide-y divide-line">
              {(data?.movers[moverTab] ?? []).map((mover) => (
                <li key={`${mover.chain}:${mover.address}`}>
                  <Link href={`/trade/${mover.chain}/${mover.address}`} className="flex items-center gap-2 px-3 py-2 hover:bg-hover/50">
                    <TokenAvatar symbol={mover.symbol} address={mover.address} chain={mover.chain} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium text-ink">{mover.symbol}</span>
                        <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">{mover.chainName}</span>
                      </span>
                      <span className="block truncate text-[10px] text-ink-3">{mover.name} · {compact(mover.liquidityUsd)} liq</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-[11px]"><Price value={mover.priceUsd} /></span>
                      <span className="block text-[10px]"><Change value={mover.change24h} /></span>
                    </span>
                  </Link>
                </li>
              ))}
              {!query.isLoading && (data?.movers[moverTab].length ?? 0) === 0 ? (
                <li className="px-3 py-8 text-center text-[12px] text-ink-3">No priced movers were returned.</li>
              ) : null}
            </ul>
          </div>
        </div>
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-ink-3">
        Intelligence is computed from the same live pool data shown elsewhere in the terminal. It is not a prediction
        engine and does not use news, social sentiment, or on-chain flow it cannot verify.
      </p>
    </div>
  );
}
