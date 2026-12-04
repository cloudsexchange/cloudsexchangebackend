"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Trophy } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface LeaderboardEntry {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  callouts: number;
  scored: number;
  winRate: number | null;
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
}

const WINDOWS = [
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "all", label: "All time" },
];

const SORTS = [
  { id: "return", label: "Average return" },
  { id: "winRate", label: "Win rate" },
  { id: "followers", label: "Followers" },
  { id: "callouts", label: "Callouts" },
];

export function Leaderboard() {
  const [windowKey, setWindowKey] = useState("all");
  const [sort, setSort] = useState("return");

  const query = useQuery({
    queryKey: ["leaderboard", windowKey, sort],
    queryFn: () => api<LeaderboardResponse>(`/api/v1/leaderboard?window=${windowKey}&sort=${sort}`),
    refetchInterval: 90_000,
  });

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <Trophy className="h-3.5 w-3.5 text-ink-3" />
          <span className="text-[12px] text-ink-2">Ranked by</span>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-7 w-[160px] text-[11px]" aria-label="Ranking metric"><SelectValue /></SelectTrigger>
            <SelectContent>
              {SORTS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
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
            <span>{query.data.note}</span>
          </div>
        ) : null}

        {query.error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMessage(query.error)}
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="dt min-w-[820px]">
            <thead>
              <tr>
                <th className="w-10 pl-3">#</th>
                <th>Trader</th>
                <th className="text-right">Avg return</th>
                <th className="text-right">Win rate</th>
                <th className="text-right">Best</th>
                <th className="text-right">Scored</th>
                <th className="text-right">Callouts</th>
                <th className="pr-3 text-right">Followers</th>
              </tr>
            </thead>
            <tbody>
              {query.isLoading
                ? Array.from({ length: 10 }).map((_, index) => (
                    <tr key={index}>
                      <td colSpan={8} className="px-3"><div className="h-6 animate-pulse rounded bg-elevated" /></td>
                    </tr>
                  ))
                : null}
              {!query.isLoading && (query.data?.entries.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-12 text-center text-[12px] text-ink-3">
                    No scored callouts yet. Publish a callout and it will be scored against the live price.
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
                  <td className={cn("num text-right text-[12px] font-medium", (entry.avgReturnBps ?? 0) > 0 ? "text-up" : (entry.avgReturnBps ?? 0) < 0 ? "text-down" : "text-ink-3")}>
                    {formatBps(entry.avgReturnBps)}
                  </td>
                  <td className="num text-right text-[12px] text-ink-2">
                    {entry.winRate == null ? "—" : `${(entry.winRate * 100).toFixed(1)}%`}
                  </td>
                  <td className="num text-right text-[12px] text-ink-2">{formatBps(entry.bestReturnBps)}</td>
                  <td className="num text-right text-[12px] text-ink-2">{entry.scored}</td>
                  <td className="num text-right text-[12px] text-ink-2">{entry.callouts}</td>
                  <td className="num pr-3 text-right text-[12px] text-ink-2">{entry.followers.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-ink-3">
        Win rate counts only callouts that reached a target, stop, or were closed. Active and unpriced callouts are
        excluded from averages rather than counted as wins. Performance uses live pool prices.
      </p>
    </div>
  );
}
