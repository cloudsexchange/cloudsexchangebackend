"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, RefreshCw, Star, TriangleAlert, Wallet } from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Panel, Price, TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { WalletBalances } from "@/lib/balances";
import { cn } from "@/lib/utils";

interface PortfolioResponse {
  wallets: { id: string; chain: string; address: string; label: string | null }[];
  balances: (WalletBalances & { walletId: string; label: string | null; error: string | null })[];
  totalUsd: number | null;
  pricedWallets: number;
  trades: {
    id: string;
    chain: string;
    txHash: string;
    side: "buy" | "sell";
    tokenAddress: string;
    tokenSymbol: string | null;
    notionalUsd: number | null;
    feeUsdCents: string | null;
    feeBps: number;
    status: string;
    createdAt: string;
    error: string | null;
  }[];
  fees: {
    id: string;
    chain: string;
    txHash: string;
    grossNotionalUsdCents: string;
    feeUsdCents: string;
    status: string;
    createdAt: string;
  }[];
  feeTotalCents: string;
  feeBps: number;
  notes: string[];
}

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

const usd = (value: number | null) =>
  value == null ? "—" : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function PortfolioView() {
  const [tab, setTab] = useState("positions");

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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
          <Badge variant="outline" className="text-[10px]">{data.pricedWallets} priced wallets</Badge>
          <span>Balances read from public RPC. USD values use live DexScreener prices.</span>
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" onClick={() => void portfolio.refetch()}>
          <RefreshCw className={cn("h-3 w-3", portfolio.isFetching && "animate-spin")} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Portfolio value", value: data.totalUsd == null ? "Unpriced" : usd(data.totalUsd) },
          { label: "Linked wallets", value: String(data.wallets.length) },
          { label: "Open positions", value: String(positions.length) },
          { label: "Fees paid", value: `$${feeTotal.toFixed(2)}`, hint: `${data.feeBps / 100}% on completed swaps` },
        ].map((item) => (
          <div key={item.label} className="panel px-3 py-2.5">
            <div className="text-[10px] uppercase tracking-wide text-ink-3">{item.label}</div>
            <div className="num mt-0.5 text-[16px] font-medium text-ink">{item.value}</div>
            {"hint" in item && item.hint ? <div className="text-[10px] text-ink-3">{item.hint}</div> : null}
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
          <div className="border-b border-line px-2">
            <TabsList className="h-9 bg-transparent p-0">
              <TabsTrigger value="positions" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Positions</TabsTrigger>
              <TabsTrigger value="wallets" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Wallets</TabsTrigger>
              <TabsTrigger value="trades" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Trades</TabsTrigger>
              <TabsTrigger value="fees" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Fees</TabsTrigger>
              <TabsTrigger value="watchlist" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">Watchlist</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="positions" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[720px]">
                <thead>
                  <tr>
                    <th className="pl-3">Asset</th>
                    <th>Wallet</th>
                    <th className="text-right">Balance</th>
                    <th className="text-right">Price</th>
                    <th className="pr-3 text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-10 text-center text-[12px] text-ink-3">
                      No positive balances were found. EVM ERC-20 discovery is limited: native balances are read, while token balances require a tracked token list.
                    </td></tr>
                  ) : null}
                  {positions.map((position) => (
                    <tr key={position.key}>
                      <td className="pl-3">
                        <div className="flex items-center gap-2">
                          <TokenAvatar symbol={position.symbol} imageUrl={position.imageUrl} chain={position.chain} size={22} />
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
                      <td className="num pr-3 text-right text-[11px] text-ink-2">{usd(position.valueUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">
              Unpriced tokens are excluded from totals rather than assigned a guessed value. {data.notes[1]}
            </p>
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

          <TabsContent value="trades" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[760px]">
                <thead>
                  <tr>
                    <th className="pl-3">Side</th>
                    <th>Token</th>
                    <th className="text-right">Notional</th>
                    <th className="text-right">Fee (75 bps)</th>
                    <th>Status</th>
                    <th>Time</th>
                    <th className="pr-3" />
                  </tr>
                </thead>
                <tbody>
                  {data.trades.length === 0 ? (
                    <tr><td colSpan={7} className="px-3 py-10 text-center text-[12px] text-ink-3">No completed trades on this account yet.</td></tr>
                  ) : null}
                  {data.trades.map((trade) => (
                    <tr key={trade.id}>
                      <td className={cn("pl-3 text-[11px] font-medium uppercase", trade.side === "buy" ? "text-up" : "text-down")}>{trade.side}</td>
                      <td className="text-[11px] text-ink-2">
                        <Link href={`/trade/${trade.chain}/${trade.tokenAddress}`} className="hover:text-brand-bright">{trade.tokenSymbol ?? shortAddress(trade.tokenAddress, 5, 4)}</Link>
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">{usd(trade.notionalUsd)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{trade.feeUsdCents ? usd(Number(trade.feeUsdCents) / 100) : "—"}</td>
                      <td className="text-[10px] uppercase text-ink-3">{trade.status}</td>
                      <td className="num text-[10px] text-ink-3">{new Date(trade.createdAt).toLocaleDateString("en-US")}</td>
                      <td className="pr-3 text-right">
                        {getChain(trade.chain)?.explorer ? (
                          <a href={`${getChain(trade.chain)!.explorer!.tx}${trade.txHash}`} target="_blank" rel="noreferrer noopener" className="text-ink-3 hover:text-ink-2" aria-label="Open transaction">
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="fees" className="m-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[11px]">
              <span className="text-ink-3">Fee ledger · {data.fees.length} entries · 75 bps of completed swap notional</span>
              <span className="num text-ink">Total ${feeTotal.toFixed(2)}</span>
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
                      Nothing watched yet. Use the star on any market row.
                    </td></tr>
                  ) : null}
                  {watchlist.data?.watches.map((watch) => (
                    <tr key={watch.id}>
                      <td className="pl-3">
                        <Link href={`/trade/${watch.chain}/${watch.tokenAddress}`} className="flex items-center gap-2 hover:text-brand-bright">
                          <TokenAvatar symbol={watch.symbol} imageUrl={watch.imageUrl} size={20} />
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
