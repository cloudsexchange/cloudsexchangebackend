"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Info, RefreshCw, Trophy } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface LeaderboardEntry {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  pnlUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: null;
  pnlPct: number | null;
  volumeUsd: number;
  tradeCount: number;
  winRate: number | null;
  closedTrades: number;
  callouts: number;
  scored: number;
  calloutWinRate: number | null;
  avgReturnBps: number | null;
  bestReturnBps: number | null;
  followers: number;
}

interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  window: string;
  sort: string;
  scope: string;
  note: string;
  accounting: string[];
  cached?: boolean;
}

const WINDOWS = [
  { id: "24h", label: "24H" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "all", label: "All time" },
];

const SORTS = [
  { id: "pnl", label: "USD PNL (realized)" },
  { id: "pnlPct", label: "PNL %" },
  { id: "volume", label: "Trading volume" },
  { id: "winRate", label: "Trade win rate" },
  { id: "return", label: "Callout avg return" },
  { id: "callouts", label: "Callouts" },
  { id: "followers", label: "Followers" },
];

const CHAINS_WITH_MARKET = CHAINS.filter((chain) => chain.marketNetwork !== null);

const usd = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const signedUsd = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : value < 0 ? "-" : ""}${usd(Math.abs(value))}`;
};

const signedPct = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;

export function Leaderboard() {
  const [windowKey, setWindowKey] = useState("all");
  const [sort, setSort] = useState("pnl");
  const [chain, setChain] = useState("all");

  const query = useQuery({
    queryKey: ["leaderboard", windowKey, sort, chain],
    queryFn: () =>
      api<LeaderboardResponse>(
        `/api/v1/leaderboard?window=${windowKey}&sort=${sort}&chain=${encodeURIComponent(chain)}`,
      ),
    refetchInterval: 90_000,
  });

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <Trophy className="h-3.5 w-3.5 text-ink-3" />
          <span className="text-[12px] text-ink-2">Ranked by</span>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-7 w-[172px] text-[11px]" aria-label="Ranking metric"><SelectValue /></SelectTrigger>
            <SelectContent>
              {SORTS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={chain} onValueChange={setChain}>
            <SelectTrigger className="h-7 w-[128px] text-[11px]" aria-label="Chain filter"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All chains</SelectItem>
              {CHAINS_WITH_MARKET.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-px">
            {WINDOWS.map((item) => (
              <button
                key={item.id}
                onClick={() => setWindowKey(item.id)}
                className={cn(
                  "focus-ring h-6 rounded px-2 text-[11px]",
                  windowKey === item.id ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
                )}
                aria-pressed={windowKey === item.id}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => void query.refetch()} aria-label="Refresh leaderboard">
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
          </Button>
        </div>

        {query.data ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11px] text-ink-3">
            <span>{query.data.scope}</span>
            <span className="flex items-center gap-1.5">
              {query.data.note}
              {query.data.cached ? <span className="rounded bg-elevated px-1 text-[9px] uppercase">cached</span> : null}
            </span>
          </div>
        ) : null}

        {query.error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMessage(query.error)}
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="dt min-w-[1060px]">
            <thead>
              <tr>
                <th className="w-10 pl-3">#</th>
                <th>Trader</th>
                <th className="text-right">
                  <span className="inline-flex items-center gap-1">
                    USD PNL
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button type="button" aria-label="About USD PNL" className="text-ink-3 hover:text-ink-2">
                          <Info className="h-3 w-3" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[300px] text-[11px] leading-relaxed">
                        Realized net PNL from confirmed trades (average cost lots, fees included, partial closes
                        proportional). Unrealized PNL is shown on trader profiles and Portfolio.
                      </TooltipContent>
                    </Tooltip>
                  </span>
                </th>
                <th className="text-right">PNL %</th>
                <th className="text-right">Volume</th>
                <th className="text-right">Trades</th>
                <th className="text-right">Win rate</th>
                <th className="text-right">Callout avg</th>
                <th className="text-right">Callouts</th>
                <th className="pr-3 text-right">Followers</th>
              </tr>
            </thead>
            <tbody>
              {query.isLoading
                ? Array.from({ length: 10 }).map((_, index) => (
                    <tr key={index}>
                      <td colSpan={10} className="px-3"><div className="h-6 animate-pulse rounded bg-elevated" /></td>
                    </tr>
                  ))
                : null}
              {!query.isLoading && (query.data?.entries.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-12 text-center text-[12px] text-ink-3">
                    No public trading history or callouts yet for this window. Confirmed trades and published callouts
                    appear here from verified records only.
                  </td>
                </tr>
              ) : null}
              {query.data?.entries.map((entry, index) => (
                <tr key={entry.id}>
                  <td className="num pl-3 text-[12px] text-ink-3">{index + 1}</td>
                  <td>
                    <Link href={`/u/${entry.username}`} className="flex items-center gap-2">
                      <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-elevated text-[10px] font-semibold text-ink-2">
                        {entry.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={entry.avatarUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          entry.displayName.slice(0, 1).toUpperCase()
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-medium text-ink hover:text-brand-bright">{entry.displayName}</span>
                        <span className="block truncate text-[10px] text-ink-3">@{entry.username}</span>
                      </span>
                    </Link>
                  </td>
                  <td className={cn("num text-right text-[12px] font-medium", entry.pnlUsd > 0 ? "text-up" : entry.pnlUsd < 0 ? "text-down" : "text-ink-3")}>
                    {signedUsd(entry.pnlUsd)}
                  </td>
                  <td className={cn("num text-right text-[12px]", (entry.pnlPct ?? 0) > 0 ? "text-up" : (entry.pnlPct ?? 0) < 0 ? "text-down" : "text-ink-3")}>
                    {signedPct(entry.pnlPct)}
                  </td>
                  <td className="num text-right text-[12px] text-ink-2">{usd(entry.volumeUsd)}</td>
                  <td className="num text-right text-[12px] text-ink-2">{entry.tradeCount}</td>
                  <td className="num text-right text-[12px] text-ink-2">
                    {entry.winRate == null ? (
                      <span className="text-ink-3" title={entry.calloutWinRate != null ? `Callout win rate ${(entry.calloutWinRate * 100).toFixed(1)}%` : "No matched closes"}>
                        —
                      </span>
                    ) : (
                      <span title={`${entry.closedTrades} matched close${entry.closedTrades === 1 ? "" : "s"} · callout win rate ${entry.calloutWinRate == null ? "n/a" : `${(entry.calloutWinRate * 100).toFixed(1)}%`}`}>
                        {(entry.winRate * 100).toFixed(1)}%
                      </span>
                    )}
                  </td>
                  <td className={cn("num text-right text-[12px]", (entry.avgReturnBps ?? 0) > 0 ? "text-up" : (entry.avgReturnBps ?? 0) < 0 ? "text-down" : "text-ink-3")}>
                    {formatBps(entry.avgReturnBps)}
                  </td>
                  <td className="num text-right text-[12px] text-ink-2">{entry.callouts}</td>
                  <td className="num pr-3 text-right text-[12px] text-ink-2">{entry.followers.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel px-3 py-2.5 text-[11px] leading-relaxed text-ink-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-2">Accounting rules</div>
        <ul className="list-disc space-y-0.5 pl-4">
          {(query.data?.accounting ?? [
            "Realized PNL is computed from confirmed trade records with average-cost lots; fees are included and partial closes release cost basis proportionally.",
            "Unmatched sells and external transfers, deposits, and withdrawals are excluded from PNL. Unrealized PNL is shown on trader profiles and Portfolio.",
            "Windows filter confirmed activity by trade time. Callout performance is scored separately from live pool prices.",
          ]).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
