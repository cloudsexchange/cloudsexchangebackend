"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Bell, ExternalLink, RefreshCw, TriangleAlert } from "lucide-react";
import { shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { GmgnTrade, GmgnWalletProfile } from "@/lib/gmgn";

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
  const [tab, setTab] = useState<"wallets" | "momentum" | "activity">("wallets");
  const [gmgnChain, setGmgnChain] = useState("solana");
  const [alerts, setAlerts] = useState(false);
  const [profileWallet, setProfileWallet] = useState<string | null>(null);
  const seenTrades = useRef<Set<string> | null>(null);

  const query = useQuery({
    queryKey: ["smart-money"],
    queryFn: () => api<SmartMoneyResponse>("/api/v1/smart-money"),
    refetchInterval: 90_000,
  });
  const activityQuery = useQuery({
    queryKey: ["gmgn-smart-money", gmgnChain],
    queryFn: () => api<{ configured: boolean; chain: string; trades: GmgnTrade[]; fetchedAt: string }>(`/api/v1/gmgn/smartmoney?chain=${gmgnChain}`),
    refetchInterval: 45_000,
    enabled: tab === "activity",
  });
  const profileQuery = useQuery({
    queryKey: ["gmgn-wallet-profile", gmgnChain, profileWallet],
    queryFn: () => api<GmgnWalletProfile>(`/api/v1/gmgn/wallet-profile?chain=${gmgnChain}&wallet=${profileWallet}&period=7d`),
    enabled: Boolean(profileWallet) && tab === "activity",
  });
  useEffect(() => {
    const trades = activityQuery.data?.trades;
    if (!trades) return;
    const ids = new Set(trades.map((trade) => trade.id));
    if (seenTrades.current && alerts) {
      const fresh = trades.filter((trade) => !seenTrades.current?.has(trade.id));
      if (fresh.length) toast.info(`${fresh.length} new wallet activity item${fresh.length === 1 ? "" : "s"}`);
    }
    seenTrades.current = ids;
  }, [activityQuery.data, alerts]);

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
            <button role="tab" aria-selected={tab === "activity"} onClick={() => setTab("activity")} className={cn("focus-ring h-7 rounded px-2.5 text-[12px]", tab === "activity" ? "bg-hover font-medium text-ink" : "text-ink-2 hover:text-ink")}>Wallet activity</button>
          </div>
          {tab === "activity" ? <>
            <select value={gmgnChain} onChange={(event) => { setGmgnChain(event.target.value); setProfileWallet(null); seenTrades.current = null; }} aria-label="Activity chain" className="h-7 rounded border border-line bg-panel px-2 text-[11px] text-ink-2">
              <option value="solana">Solana</option><option value="base">Base</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option>
            </select>
            <Button variant={alerts ? "secondary" : "ghost"} size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setAlerts((value) => !value)}><Bell className="h-3 w-3"/>{alerts ? "Alerts on" : "Alert while open"}</Button>
          </> : null}
          <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => tab === "activity" ? void activityQuery.refetch() : void query.refetch()} aria-label="Refresh smart money">
            <RefreshCw className={cn("h-3.5 w-3.5", (tab === "activity" ? activityQuery.isFetching : query.isFetching) && "animate-spin")} />
          </Button>
        </div>

        {tab !== "activity" && query.error ? (
          <div className="flex items-center justify-between gap-2 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMessage(query.error)}
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        {tab === "activity" ? (
          <div className="overflow-x-auto">
            {!activityQuery.data?.configured && !activityQuery.isLoading ? <p className="p-8 text-center text-[12px] text-ink-3">Configure <code>GMGN_API_KEY</code> on the server to load tagged wallet activity.</p> : null}
            {activityQuery.error ? <p className="p-4 text-[12px] text-down">{errorMessage(activityQuery.error)}</p> : null}
            {activityQuery.data?.configured ? <table className="dt min-w-[900px]"><thead><tr><th className="pl-3">Wallet</th><th>Token</th><th>Side</th><th className="text-right">Value</th><th>Tags</th><th>Time</th><th className="pr-3 text-right">Profile</th></tr></thead><tbody>
              {activityQuery.data.trades.map((trade) => <tr key={trade.id}>
                <td className="pl-3"><div className="num text-[11px] text-ink-2">{trade.walletName || shortAddress(trade.wallet, 5, 4)}</div>{trade.walletHandle ? <div className="text-[10px] text-ink-3">@{trade.walletHandle}</div> : null}</td>
                <td><Link className="text-[11px] font-medium text-ink hover:text-brand-bright" href={`/trade/${trade.chain}/${trade.tokenAddress}`}>{trade.symbol}</Link></td>
                <td className={cn("text-[10px] uppercase", trade.side === "buy" ? "text-up" : "text-down")}>{trade.side}{trade.openedOrAdded == null ? "" : trade.openedOrAdded ? " · open/add" : " · close/reduce"}</td>
                <td className="num text-right text-[11px] text-ink-2">{compact(trade.amountUsd)}</td>
                <td className="max-w-[240px] truncate text-[10px] text-ink-3">{trade.tags.join(" · ") || "Tagged"}</td>
                <td className="text-[10px] text-ink-3">{trade.timestamp ? new Date(trade.timestamp).toLocaleString() : "—"}</td>
                <td className="pr-3 text-right"><Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={() => setProfileWallet(trade.wallet)}>7d profile</Button></td>
              </tr>)}
              {!activityQuery.data.trades.length ? <tr><td colSpan={7} className="p-8 text-center text-[11px] text-ink-3">No tagged wallet activity returned for this chain.</td></tr> : null}
            </tbody></table> : null}
            {profileWallet ? <div className="m-3 rounded border border-line bg-elevated/40 p-3">
              <div className="mb-2 flex items-center justify-between"><span className="text-[11px] font-medium">Wallet profile · 7d · {shortAddress(profileWallet, 6, 5)}</span><button className="text-[10px] text-ink-3 hover:text-ink" onClick={() => setProfileWallet(null)}>Close</button></div>
              {!profileQuery.data?.configured ? <p className="text-[10px] text-ink-3">Wallet stats require a wallet-intelligence provider key.</p> : profileQuery.data.stats ? <div className="grid grid-cols-2 gap-2 text-[10px] sm:grid-cols-4"><ProfileStat label="Realized P&L" value={profileQuery.data.stats.realizedProfitUsd == null ? "—" : compact(profileQuery.data.stats.realizedProfitUsd)}/><ProfileStat label="ROI" value={profileQuery.data.stats.roiPct == null ? "—" : `${profileQuery.data.stats.roiPct.toFixed(1)}%`}/><ProfileStat label="Win rate" value={profileQuery.data.stats.winRatePct == null ? "—" : `${profileQuery.data.stats.winRatePct.toFixed(1)}%`}/><ProfileStat label="Buys / sells" value={`${profileQuery.data.stats.buys ?? "—"} / ${profileQuery.data.stats.sells ?? "—"}`}/><ProfileStat label="Tokens" value={String(profileQuery.data.stats.tokenCount ?? "—")}/><ProfileStat label="Avg hold" value={profileQuery.data.stats.averageHoldSeconds == null ? "—" : `${Math.round(profileQuery.data.stats.averageHoldSeconds / 3600)}h`}/><ProfileStat label="Created tokens" value={String(profileQuery.data.stats.createdTokenCount ?? "—")}/></div> : <p className="text-[10px] text-ink-3">{profileQuery.isLoading ? "Loading profile…" : "No wallet stats returned."}</p>}
            </div> : null}
            <p className="px-3 pb-3 text-[10px] text-ink-3">Alerts are browser notifications via toast while this view is open. Tagged activity is provider-labeled data, not a recommendation.</p>
          </div>
        ) : tab === "wallets" ? (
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
                        <TokenAvatar symbol={row.symbol} address={row.address} chain={row.chain} size={22} />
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

function ProfileStat({ label, value }: { label: string; value: string }) {
  return <div className="rounded border border-line px-2 py-1"><div className="text-ink-3">{label}</div><div className="num mt-0.5 text-ink-2">{value}</div></div>;
}
