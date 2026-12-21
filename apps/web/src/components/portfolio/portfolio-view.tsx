"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ExternalLink, RefreshCw, Star, TrendingDown, TrendingUp, TriangleAlert, Wallet } from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Panel, Price, TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PortfolioPositionPnl, PortfolioResponse, PortfolioTradeRow } from "@/lib/portfolio-client-types";
import { PnlCardGenerator } from "@/components/portfolio/pnl-card-generator";
import { cn } from "@/lib/utils";

interface Watch {
  id: string;
  chain: string;
  tokenAddress: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  imageUrl: string | null;
  chainName: string;
  createdAt: string;
}

const usd = (value: number | null | undefined) =>
  value == null ? "—" : `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const signedUsd = (value: number | null | undefined) => {
  if (value == null) return "—";
  return `${value > 0 ? "+" : value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const signedPct = (value: number | null | undefined) =>
  value == null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;

const pnlTone = (value: number | null | undefined) =>
  value == null || value === 0 ? "text-ink-2" : value > 0 ? "text-up" : "text-down";

const compactUsd = (value: number | null | undefined) => {
  if (value == null) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const trim = (formatted: string, suffix: "K" | "M" | "B") =>
    formatted.replace(/\.0(K|M|B)$/, suffix);
  if (abs >= 1_000_000_000) return `${sign}${trim(`$${(abs / 1_000_000_000).toFixed(1)}B`, "B")}`;
  if (abs >= 1_000_000) return `${sign}${trim(`$${(abs / 1_000_000).toFixed(1)}M`, "M")}`;
  if (abs >= 1_000) return `${sign}${trim(`$${(abs / 1_000).toFixed(1)}K`, "K")}`;
  return signedUsd(value);
};

const priceText = (value: number | null | undefined) => {
  if (value == null) return "—";
  if (value >= 1) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value >= 1000 ? 2 : 4 })}`;
  return `$${value.toFixed(Math.min(10, Math.max(4, Math.floor(-Math.log10(Math.max(value, 1e-12))) + 4))).replace(/0+$/, "").replace(/\.$/, "")}`;
};

const tradeTone = (trade: PortfolioTradeRow | null) =>
  trade?.realizedPnlUsd == null ? "text-ink-3" : trade.realizedPnlUsd > 0 ? "text-up" : trade.realizedPnlUsd < 0 ? "text-down" : "text-ink-3";

export function PortfolioView() {
  const [tab, setTab] = useState("overview");

  const portfolio = useQuery({
    queryKey: ["portfolio"],
    queryFn: () => api<PortfolioResponse>("/api/v1/portfolio"),
    refetchInterval: 60_000,
  });

  const watchlist = useQuery({
    queryKey: ["watchlist"],
    queryFn: () => api<{ watches: Watch[] }>("/api/v1/watchlist"),
  });

  const positions = useMemo(() => {
    const rows: Array<{
      key: string;
      tokenKey: string;
      chain: string;
      address: string;
      walletLabel: string | null;
      symbol: string;
      name: string;
      mint: string;
      amount: number;
      priceUsd: number | null;
      valueUsd: number | null;
      imageUrl: string | null;
      isNative: boolean;
    }> = [];
    for (const balance of portfolio.data?.balances ?? []) {
      for (const token of [...(balance.native ? [balance.native] : []), ...balance.tokens]) {
        if (token.uiAmount <= 0) continue;
        rows.push({
          key: `${balance.walletId}:${token.mint}`,
          tokenKey: `${balance.chain}:${token.mint}`.toLowerCase(),
          chain: balance.chain,
          address: balance.address,
          walletLabel: balance.label,
          symbol: token.symbol ?? "Unknown",
          name: token.name ?? "Unpriced token",
          mint: token.mint,
          amount: token.uiAmount,
          priceUsd: token.priceUsd,
          valueUsd: token.valueUsd,
          imageUrl: token.imageUrl,
          isNative: token.isNative,
        });
      }
    }
    return rows.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  }, [portfolio.data]);

  const tokenValueTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const position of positions) {
      totals.set(position.tokenKey, (totals.get(position.tokenKey) ?? 0) + (position.valueUsd ?? 0));
    }
    return totals;
  }, [positions]);

  const pnlForPosition = (position: { tokenKey: string; valueUsd: number | null }): {
    info: PortfolioPositionPnl | null;
    allocatedUnrealized: number | null;
  } => {
    const info = portfolio.data?.positions[position.tokenKey] ?? null;
    if (!info || info.unrealizedPnlUsd == null) return { info, allocatedUnrealized: null };
    const total = tokenValueTotals.get(position.tokenKey) ?? 0;
    const share = total > 0 && position.valueUsd != null ? position.valueUsd / total : 1;
    return { info, allocatedUnrealized: info.unrealizedPnlUsd * share };
  };

  const feeTotal = Number(portfolio.data?.feeTotalCents ?? "0") / 100;

  const removeWatch = async (id: string) => {
    await api(`/api/v1/watchlist?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    void watchlist.refetch();
  };

  if (portfolio.isLoading) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-20 animate-pulse rounded-lg border border-line bg-panel" />)}
        </div>
        <div className="h-72 animate-pulse rounded-lg border border-line bg-panel" />
      </div>
    );
  }

  if (portfolio.error) {
    return (
      <Panel title="Portfolio unavailable">
        <p className="text-[12px] text-down">{errorMessage(portfolio.error)}</p>
        <Button size="sm" variant="outline" className="mt-2 h-7 text-[11px]" onClick={() => void portfolio.refetch()}>Retry</Button>
      </Panel>
    );
  }

  const data = portfolio.data!;
  const pnl = data.pnl;
  const totalValue = data.totalUsd;
  const resolved = Boolean(data.wallets.length > 0) && positions.length > 0;
  const noCostBasis = pnl.tradeCount === 0 && pnl.trackedOpenCostBasisUsd === 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
          <Badge variant="outline" className="text-[10px]">{data.pricedWallets} priced wallets</Badge>
          <span>Balances read from public RPC. USD values use live DexScreener prices. PNL uses confirmed trade history only.</span>
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" onClick={() => void portfolio.refetch()}>
          <RefreshCw className={cn("h-3 w-3", portfolio.isFetching && "animate-spin")} /> Refresh
        </Button>
      </div>

      {/* Primary PNL overview */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="panel px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Portfolio value</div>
          <div className="num mt-0.5 text-[19px] font-semibold text-ink">{totalValue == null ? (data.wallets.length ? "Unpriced" : "$0.00") : usd(totalValue)}</div>
          <div className="mt-0.5 text-[10px] text-ink-3">{data.wallets.length} linked wallet{data.wallets.length === 1 ? "" : "s"} · {positions.length} position{positions.length === 1 ? "" : "s"}</div>
        </div>
        <div className="panel px-3 py-2.5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wide text-ink-3">
            <span>All-time PNL</span>
            {pnl.allTimePnlUsd >= 0 ? <TrendingUp className="h-3 w-3 text-up" /> : <TrendingDown className="h-3 w-3 text-down" />}
          </div>
          <div className={cn("num mt-0.5 text-[19px] font-semibold", pnlTone(pnl.allTimePnlUsd))}>{signedUsd(pnl.allTimePnlUsd)}</div>
          <div className="mt-0.5 text-[10px] text-ink-3">Realized {signedUsd(pnl.realizedPnlUsd)} · Unrealized {signedUsd(pnl.unrealizedPnlUsd)}</div>
        </div>
        <div className="panel px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Realized PNL</div>
          <div className={cn("num mt-0.5 text-[19px] font-semibold", pnlTone(pnl.realizedPnlUsd))}>{signedUsd(pnl.realizedPnlUsd)}</div>
          <div className="mt-0.5 text-[10px] text-ink-3">
            {pnl.closedTrades} closed lot{pnl.closedTrades === 1 ? "" : "s"}{pnl.realizedPnlPct != null ? ` · ${signedPct(pnl.realizedPnlPct)} avg` : ""}{pnl.unmatchedSells > 0 ? ` · ${pnl.unmatchedSells} unmatched sell${pnl.unmatchedSells === 1 ? "" : "s"} excluded` : ""}
          </div>
        </div>
        <div className="panel px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Unrealized PNL</div>
          <div className={cn("num mt-0.5 text-[19px] font-semibold", pnlTone(pnl.unrealizedPnlUsd))}>{signedUsd(pnl.unrealizedPnlUsd)}</div>
          <div className="mt-0.5 text-[10px] text-ink-3">Open cost basis {usd(pnl.trackedOpenCostBasisUsd)} · tracked lots only</div>
        </div>
      </div>

      {/* PNL windows */}
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <span className="text-[11.5px] font-medium text-ink">PNL windows</span>
          <span className="text-[10px] text-ink-3">Today / 7D / 30D are realized closes in the rolling window; All-time adds current unrealized</span>
        </div>
        <div className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
          {[
            { label: "Today", value: pnl.todayPnlUsd, period: data.pnlPeriods.today, hint: "realized closes" },
            { label: "7D", value: pnl.weekPnlUsd, period: data.pnlPeriods.week, hint: "realized closes" },
            { label: "30D", value: pnl.monthPnlUsd, period: data.pnlPeriods.month, hint: "realized closes" },
            { label: "All-time", value: pnl.allTimePnlUsd, period: data.pnlPeriods.allTime, hint: "realized + unrealized" },
          ].map((item) => (
            <div key={item.label} className="border-b border-line px-3 py-2 sm:border-b-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">{item.label} PNL</div>
              <div className={cn("num mt-0.5 text-[15px] font-semibold", pnlTone(item.value))}>{signedUsd(item.value)}</div>
              <div className="mt-0.5 text-[10px] text-ink-3">
                {item.hint}
                {item.label !== "All-time" && item.period.closedTrades > 0 ? ` · ${item.period.closedTrades} close${item.period.closedTrades === 1 ? "" : "s"}` : ""}
                {item.label === "All-time" && item.period.closedTrades > 0 ? ` · ${item.period.closedTrades} realized close${item.period.closedTrades === 1 ? "" : "s"}` : ""}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Secondary stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Volume", value: compactUsd(pnl.volumeUsd), hint: `${pnl.buyCount} buys · ${pnl.sellCount} sells` },
          { label: "Trades", value: String(pnl.tradeCount), hint: "confirmed only" },
          { label: "Win rate", value: pnl.winRate == null ? "—" : `${(pnl.winRate * 100).toFixed(1)}%`, hint: `${pnl.closedTrades} closed lot${pnl.closedTrades === 1 ? "" : "s"}` },
          { label: "Fees tracked", value: usd(pnl.totalFeesUsd), hint: `${data.feeBps / 100}% on swaps` },
          { label: "Best trade", value: compactUsd(pnl.bestTrade?.realizedPnlUsd ?? null), hint: pnl.bestTrade ? `${pnl.bestTrade.tokenSymbol ?? "Token"} · ${new Date(pnl.bestTrade.createdAt).toLocaleDateString("en-US")}` : "no closed trades" },
          { label: "Worst trade", value: compactUsd(pnl.worstTrade?.realizedPnlUsd ?? null), hint: pnl.worstTrade ? `${pnl.worstTrade.tokenSymbol ?? "Token"} · ${new Date(pnl.worstTrade.createdAt).toLocaleDateString("en-US")}` : "no closed trades" },
        ].map((item) => (
          <div key={item.label} className="panel px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-ink-3">{item.label}</div>
            <div className="num mt-0.5 text-[14px] font-semibold text-ink">{item.value}</div>
            <div className="truncate text-[9.5px] text-ink-3">{item.hint}</div>
          </div>
        ))}
      </div>

      {data.wallets.length === 0 ? (
        <div className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-6">
          <div>
            <div className="text-[13px] font-medium text-ink">No wallet linked yet</div>
            <p className="mt-0.5 text-[11px] text-ink-3">Link a public wallet address to read balances and build a portfolio. Clouds never asks for a private key.</p>
          </div>
          <Button asChild size="sm"><Link href="/wallets"><Wallet className="h-3.5 w-3.5" /> Link wallet</Link></Button>
        </div>
      ) : null}

      {noCostBasis && data.wallets.length > 0 ? (
        <div className="rounded-md border border-line bg-surface/60 px-3 py-2 text-[11px] leading-relaxed text-ink-3">
          No confirmed trade history yet, so realized/unrealized PNL is $0 and holdings show no entry price. Balances alone never create a guessed cost basis. Execute a trade in the terminal and it will appear here with entry, exit, fees, and verified PNL.
        </div>
      ) : null}

      {data.balances.some((balance) => balance.error) ? (
        <div className="rounded-md border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] text-warn">
          <div className="flex items-center gap-1.5 font-medium"><TriangleAlert className="h-3.5 w-3.5" /> Some wallets could not be read</div>
          <ul className="mt-1 space-y-0.5">
            {data.balances.filter((balance) => balance.error).map((balance) => (
              <li key={balance.walletId}>{getChain(balance.chain)?.name ?? balance.chain} · {shortAddress(balance.address, 5, 4)} — {balance.error}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="panel overflow-hidden">
        <Tabs value={tab} onValueChange={setTab}>
          <div className="overflow-x-auto border-b border-line px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsList className="h-9 w-max bg-transparent p-0">
              <TabsTrigger value="overview" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Positions</TabsTrigger>
              <TabsTrigger value="trades" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Trade history</TabsTrigger>
              <TabsTrigger value="cards" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">PNL cards</TabsTrigger>
              <TabsTrigger value="wallets" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Wallets</TabsTrigger>
              <TabsTrigger value="fees" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Fees</TabsTrigger>
              <TabsTrigger value="watchlist" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Watchlist</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="overview" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[1040px]">
                <thead>
                  <tr>
                    <th className="pl-3">Asset</th>
                    <th>Wallet</th>
                    <th className="text-right">Balance</th>
                    <th className="text-right">Price</th>
                    <th className="text-right">Avg entry</th>
                    <th className="text-right">Value</th>
                    <th className="text-right">Unrealized PNL</th>
                    <th className="pr-3 text-right">Unrealized %</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.length === 0 ? (
                    <tr><td colSpan={8} className="px-3 py-10 text-center text-[12px] text-ink-3">
                      No positive balances were found. EVM ERC-20 discovery is limited: native balances are read, while token balances require a tracked token list.
                    </td></tr>
                  ) : null}
                  {positions.map((position) => {
                    const { info, allocatedUnrealized } = pnlForPosition(position);
                    const pct = info?.unrealizedPnlPct ?? null;
                    return (
                      <tr key={position.key}>
                        <td className="pl-3">
                          <div className="flex items-center gap-2">
                            <TokenAvatar symbol={position.symbol} imageUrl={position.imageUrl} address={position.isNative ? null : position.mint} chain={position.chain} size={22} />
                            <div className="min-w-0">
                              {position.isNative ? (
                                <div className="text-[12px] font-medium">{position.symbol}</div>
                              ) : (
                                <Link href={`/trade/${position.chain}/${position.mint}`} className="text-[12px] font-medium hover:text-brand-bright">{position.symbol}</Link>
                              )}
                              <div className="text-[10px] text-ink-3">{getChain(position.chain)?.name ?? position.chain}</div>
                            </div>
                          </div>
                        </td>
                        <td className="text-[11px] text-ink-3">
                          {position.walletLabel ?? shortAddress(position.address, 4, 4)}
                        </td>
                        <td className="num text-right text-[11px] text-ink-2">{position.amount.toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                        <td className="text-right text-[11px]"><Price value={position.priceUsd} /></td>
                        <td className="num text-right text-[11px] text-ink-2" title={info?.avgEntryUsd == null ? "No tracked cost basis for this token" : "Average cost from confirmed buys"}>
                          {priceText(info?.avgEntryUsd ?? null)}
                        </td>
                        <td className="num text-right text-[11px] text-ink-2">{usd(position.valueUsd)}</td>
                        <td className={cn("num text-right text-[11px] font-medium", pnlTone(allocatedUnrealized))} title={allocatedUnrealized == null ? "Needs a tracked cost basis and live price" : undefined}>
                          {allocatedUnrealized == null ? "—" : signedUsd(allocatedUnrealized)}
                        </td>
                        <td className={cn("num pr-3 text-right text-[11px]", pnlTone(allocatedUnrealized))}>
                          {allocatedUnrealized == null ? "—" : signedPct(pct)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">
              Unpriced tokens are excluded from totals rather than assigned a guessed value. {data.notes[1]} {data.notes[2]}
            </p>
          </TabsContent>

          <TabsContent value="trades" className="m-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[11px] text-ink-3">
              <span>{data.tradeHistory.length} confirmed trade{data.tradeHistory.length === 1 ? "" : "s"} · newest first · entry/exit prices resolved from token decimals and confirmed amounts</span>
              <span className="num">Realized net {signedUsd(pnl.realizedPnlUsd)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="dt min-w-[1180px]">
                <thead>
                  <tr>
                    <th className="pl-3">Side</th>
                    <th>Token</th>
                    <th className="text-right">Amount</th>
                    <th className="text-right">Entry → Exit</th>
                    <th className="text-right">Notional / Cost basis</th>
                    <th className="text-right">Fees</th>
                    <th className="text-right">Realized PNL</th>
                    <th className="text-right">Timestamp</th>
                    <th>Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tradeHistory.length === 0 ? (
                    <tr><td colSpan={9} className="px-3 py-10 text-center text-[12px] text-ink-3">No confirmed trades on this account yet. Trade history appears only after a swap is confirmed on-chain.</td></tr>
                  ) : null}
                  {data.tradeHistory.map((trade) => (
                    <tr key={trade.id}>
                      <td className={cn("pl-3 text-[11px] font-semibold uppercase", trade.side === "buy" ? "text-up" : "text-down")}>{trade.side}</td>
                      <td>
                        <Link href={`/trade/${trade.chain}/${trade.tokenAddress}`} className="text-[11.5px] font-medium text-ink hover:text-brand-bright">
                          {trade.tokenSymbol ?? shortAddress(trade.tokenAddress, 5, 4)}
                        </Link>
                        <div className="text-[10px] text-ink-3">{getChain(trade.chain)?.name ?? trade.chain}</div>
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">
                        {trade.amount == null ? "—" : `${trade.amount.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${trade.tokenSymbol ?? ""}`}
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">
                        {trade.side === "buy" ? (
                          <span>{priceText(trade.priceUsd)}</span>
                        ) : trade.entryPriceUsd != null || trade.exitPriceUsd != null ? (
                          <span>
                            {priceText(trade.entryPriceUsd)} <ArrowRight className="inline h-2.5 w-2.5 text-ink-3" /> {priceText(trade.exitPriceUsd)}
                          </span>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">
                        {usd(trade.notionalUsd)}
                        {trade.costBasisUsd != null ? <div className="text-[9.5px] text-ink-3">cost {usd(trade.costBasisUsd)}</div> : null}
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">{usd(trade.feeUsd)}</td>
                      <td
                        className={cn("num text-right text-[11px] font-medium", trade.realizedPnlUsd == null ? "text-ink-3" : trade.realizedPnlUsd > 0 ? "text-up" : trade.realizedPnlUsd < 0 ? "text-down" : "text-ink-2")}
                        title={trade.note ?? undefined}
                      >
                        {trade.realizedPnlUsd == null ? (
                          <span className="text-[10px] font-normal">—</span>
                        ) : (
                          <>
                            {signedUsd(trade.realizedPnlUsd)}
                            {trade.realizedPnlPct != null ? <div className="text-[9.5px] font-normal">{signedPct(trade.realizedPnlPct)}</div> : null}
                          </>
                        )}
                        {trade.note ? <div className="max-w-[130px] whitespace-normal text-[9px] font-normal leading-tight text-ink-3">{trade.note}</div> : null}
                      </td>
                      <td className="num text-right text-[10px] text-ink-3" suppressHydrationWarning>
                        {new Date(trade.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <span className="num text-[10px] text-ink-3" title={trade.txHash}>{shortAddress(trade.txHash, 4, 4)}</span>
                          {getChain(trade.chain)?.explorer ? (
                            <a
                              href={`${getChain(trade.chain)!.explorer!.tx}${trade.txHash}`}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="text-ink-3 hover:text-ink-2"
                              aria-label={`Open ${trade.txHash} in explorer`}
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">{data.notes[2]}</p>
          </TabsContent>

          <TabsContent value="cards" className="m-0">
            <PnlCardGenerator portfolio={data} />
          </TabsContent>

          <TabsContent value="wallets" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[680px]">
                <thead>
                  <tr>
                    <th className="pl-3">Wallet</th>
                    <th>Chain</th>
                    <th className="text-right">Value</th>
                    <th className="text-right">Tokens</th>
                    <th className="pr-3 text-right">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {data.balances.map((balance) => (
                    <tr key={balance.walletId}>
                      <td className="pl-3">
                        <div className="text-[12px] text-ink">{balance.label ?? shortAddress(balance.address, 6, 5)}</div>
                        <div className="num text-[10px] text-ink-3">{shortAddress(balance.address, 8, 8)}</div>
                      </td>
                      <td className="text-[11px] text-ink-2">{getChain(balance.chain)?.name ?? balance.chain}</td>
                      <td className={cn("num text-right text-[11px]", balance.error ? "text-down" : "text-ink-2")}>{balance.error ? "Failed" : usd(balance.totalUsd)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{balance.tokens.length}</td>
                      <td className="pr-3 text-right text-[10px] text-ink-3">{balance.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.notes[0] ? <p className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">{data.notes[0]}</p> : null}
          </TabsContent>

          <TabsContent value="fees" className="m-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[11px]">
              <span className="text-ink-3">Fee ledger · {data.fees.length} entries · {data.feeBps / 100}% of completed swap notional</span>
              <span className="num text-ink">Ledger total ${feeTotal.toFixed(2)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="dt min-w-[620px]">
                <thead>
                  <tr>
                    <th className="pl-3">Chain</th>
                    <th className="text-right">Notional</th>
                    <th className="text-right">Fee</th>
                    <th>Status</th>
                    <th>Transaction</th>
                    <th className="pr-3 text-right">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.fees.length === 0 ? (
                    <tr><td colSpan={6} className="px-3 py-10 text-center text-[12px] text-ink-3">No fees have accrued. Fees appear only after a swap is confirmed on-chain.</td></tr>
                  ) : null}
                  {data.fees.map((fee) => (
                    <tr key={fee.id}>
                      <td className="pl-3 text-[11px] text-ink-2">{getChain(fee.chain)?.name ?? fee.chain}</td>
                      <td className="num text-right text-[11px] text-ink-2">{usd(Number(fee.grossNotionalUsdCents) / 100)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{usd(Number(fee.feeUsdCents) / 100)}</td>
                      <td className="text-[10px] uppercase text-ink-3">{fee.status}</td>
                      <td className="num text-[10px] text-ink-3">{shortAddress(fee.txHash, 6, 4)}</td>
                      <td className="num pr-3 text-right text-[10px] text-ink-3">{new Date(fee.createdAt).toLocaleDateString("en-US")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="watchlist" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[620px]">
                <thead>
                  <tr>
                    <th className="pl-3">Token</th>
                    <th>Chain</th>
                    <th className="text-right">Price</th>
                    <th className="pr-3 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {watchlist.isLoading ? (
                    <tr><td colSpan={4} className="px-3 py-6 text-center text-[12px] text-ink-3">Loading watchlist…</td></tr>
                  ) : null}
                  {!watchlist.isLoading && (watchlist.data?.watches.length ?? 0) === 0 ? (
                    <tr><td colSpan={4} className="px-3 py-10 text-center text-[12px] text-ink-3">
                      Nothing watched yet. Use the star on any market row or open your full <Link href="/watchlist" className="text-brand-bright hover:underline">Watchlist</Link>.
                    </td></tr>
                  ) : null}
                  {watchlist.data?.watches.map((watch) => (
                    <tr key={watch.id}>
                      <td className="pl-3">
                        <Link href={`/trade/${watch.chain}/${watch.tokenAddress}`} className="flex items-center gap-2 hover:text-brand-bright">
                          <TokenAvatar symbol={watch.symbol} imageUrl={watch.imageUrl} address={watch.tokenAddress} chain={watch.chain} size={20} />
                          <span className="text-[12px]">{watch.symbol ?? shortAddress(watch.tokenAddress, 5, 4)}</span>
                        </Link>
                      </td>
                      <td className="text-[11px] text-ink-3">{watch.chainName}</td>
                      <td className="text-right text-[11px]"><Price value={watch.priceUsd} /></td>
                      <td className="pr-3 text-right">
                        <button onClick={() => void removeWatch(watch.id)} className="text-ink-3 hover:text-down" aria-label="Remove from watchlist">
                          <Star className="h-3.5 w-3.5 fill-current" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
