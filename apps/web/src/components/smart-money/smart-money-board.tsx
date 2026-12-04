"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, ExternalLink, RefreshCw, TriangleAlert } from "lucide-react";
import { shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface WalletRow {
  address: string;
  chains: string[];
  callouts: number;
  wins: number;
  scored: number;
  winRate: number | null;
  avgReturnBps: number | null;
  bestReturnBps: number | null;
  symbols: string[];
  lastSeen: string;
  verified: number;
  reported: number;
}

interface MomentumRow {
  chain: string;
  name: string;
  symbol: string;
  address: string;
  poolAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24h: number | null;
  turnover: number | null;
  buys: number;
  sells: number;
}

interface SmartMoneyResponse {
  wallets: WalletRow[];
  momentum: MomentumRow[];
  caveat: string;
  fetchedAt: string;
}

const compact = (value: number | null) => {
  if (value == null) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

export function SmartMoneyBoard() {
  const [tab, setTab] = useState<"wallets" | "momentum">("wallets");

  const query = useQuery({
    queryKey: ["smart-money"],
    queryFn: () => api<SmartMoneyResponse>("/api/v1/smart-money"),
    refetchInterval: 90_000,
  });

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <div className="flex gap-px" role="tablist" aria-label="Smart money view">
            <button
              role="tab"
              aria-selected={tab === "wallets"}
              onClick={() => setTab("wallets")}
              className={cn("focus-ring h-7 rounded px-2.5 text-[12px]", tab === "wallets" ? "bg-hover font-medium text-ink" : "text-ink-2 hover:text-ink")}
            >
              Disclosed wallets
            </button>
            <button
              role="tab"
              aria-selected={tab === "momentum"}
              onClick={() => setTab("momentum")}
              className={cn("focus-ring h-7 rounded px-2.5 text-[12px]", tab === "momentum" ? "bg-hover font-medium text-ink" : "text-ink-2 hover:text-ink")}
            >
              Liquidity momentum
            </button>
          </div>
          <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => void query.refetch()} aria-label="Refresh smart money">
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
          </Button>
        </div>

        {query.error ? (
          <div className="flex items-center justify-between gap-2 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMessage(query.error)}
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        {tab === "wallets" ? (
          <div className="overflow-x-auto">
            <table className="dt min-w-[860px]">
              <thead>
                <tr>
                  <th className="pl-3">Wallet</th>
                  <th>Chains</th>
                  <th className="text-right">Callouts</th>
                  <th className="text-right">Avg return</th>
                  <th className="text-right">Win rate</th>
                  <th className="text-right">Best</th>
                  <th>Verification</th>
                  <th className="pr-3 text-right">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {query.isLoading
                  ? Array.from({ length: 8 }).map((_, index) => (
                      <tr key={index}><td colSpan={8} className="px-3"><div className="h-6 animate-pulse rounded bg-elevated" /></td></tr>
                    ))
                  : null}
                {!query.isLoading && (query.data?.wallets.length ?? 0) === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-12 text-center text-[12px] text-ink-3">
                      No wallet has been publicly disclosed on a callout yet. Wallets appear here only when a trader
                      attaches one to a published callout.
                    </td>
                  </tr>
                ) : null}
                {query.data?.wallets.map((wallet) => (
                  <tr key={`${wallet.chains.join(",")}:${wallet.address}`}>
                    <td className="pl-3">
                      <div className="num text-[11px] text-ink-2">{shortAddress(wallet.address, 6, 5)}</div>
                      <div className="text-[10px] text-ink-3">{wallet.symbols.join(", ") || "No symbols"}</div>
                    </td>
                    <td className="text-[10px] uppercase text-ink-3">{wallet.chains.join(", ")}</td>
                    <td className="num text-right text-[11px] text-ink-2">{wallet.callouts}</td>
                    <td className={cn("num text-right text-[11px]", (wallet.avgReturnBps ?? 0) > 0 ? "text-up" : (wallet.avgReturnBps ?? 0) < 0 ? "text-down" : "text-ink-3")}>
                      {formatBps(wallet.avgReturnBps)}
                    </td>
                    <td className="num text-right text-[11px] text-ink-2">{wallet.winRate == null ? "—" : `${(wallet.winRate * 100).toFixed(0)}%`}</td>
                    <td className="num text-right text-[11px] text-ink-2">{formatBps(wallet.bestReturnBps)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {wallet.verified > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-up"><BadgeCheck className="h-3 w-3" />{wallet.verified} verified</span>
                        ) : null}
                        {wallet.reported > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-warn"><TriangleAlert className="h-3 w-3" />{wallet.reported} reported</span>
                        ) : null}
                        {wallet.verified === 0 && wallet.reported === 0 ? <span className="text-[10px] text-ink-3">Idea only</span> : null}
                      </div>
                    </td>
                    <td className="num pr-3 text-right text-[10px] text-ink-3">
                      {new Date(wallet.lastSeen).toLocaleDateString("en-US")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="dt min-w-[860px]">
              <thead>
                <tr>
                  <th className="w-8 pl-3">#</th>
                  <th>Token</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">24h</th>
                  <th className="text-right">Liquidity</th>
                  <th className="text-right">24h volume</th>
                  <th className="text-right">Turnover</th>
                  <th className="pr-3 text-right">Buys / sells</th>
                </tr>
              </thead>
              <tbody>
                {query.isLoading
                  ? Array.from({ length: 8 }).map((_, index) => (
                      <tr key={index}><td colSpan={8} className="px-3"><div className="h-6 animate-pulse rounded bg-elevated" /></td></tr>
                    ))
                  : null}
                {!query.isLoading && (query.data?.momentum.length ?? 0) === 0 ? (
                  <tr><td colSpan={8} className="px-3 py-12 text-center text-[12px] text-ink-3">No pools with at least $50K liquidity were returned.</td></tr>
                ) : null}
                {query.data?.momentum.map((row, index) => (
                  <tr key={`${row.chain}:${row.poolAddress}`}>
                    <td className="num pl-3 text-[11px] text-ink-3">{index + 1}</td>
                    <td>
                      <Link href={`/trade/${row.chain}/${row.address}`} className="flex items-center gap-2">
                        <TokenAvatar symbol={row.symbol} chain={row.chain} size={22} />
                        <span className="min-w-0">
                          <span className="block truncate text-[12px] font-medium text-ink hover:text-brand-bright">{row.symbol}</span>
                          <span className="block max-w-[180px] truncate text-[10px] text-ink-3">{row.name}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="text-right text-[11px]"><Price value={row.priceUsd} /></td>
                    <td className="text-right text-[11px]"><Change value={row.change24h} /></td>
                    <td className="num text-right text-[11px] text-ink-2">{compact(row.liquidityUsd)}</td>
                    <td className="num text-right text-[11px] text-ink-2">{compact(row.volume24hUsd)}</td>
                    <td className="num text-right text-[11px] text-ink-2">{row.turnover == null ? "—" : `${row.turnover.toFixed(1)}×`}</td>
                    <td className="num pr-3 text-right text-[10px] text-ink-3">{row.buys} / {row.sells}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] leading-relaxed text-warn">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{query.data?.caveat ?? "Loading methodology."}</span>
      </div>
    </div>
  );
}
