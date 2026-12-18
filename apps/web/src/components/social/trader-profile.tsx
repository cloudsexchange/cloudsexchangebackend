"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  ExternalLink,
  Loader2,
  LockKeyhole,
  Wallet as WalletIcon,
  Users,
} from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import type { CalloutView, TraderStatsView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { CalloutCard, formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProfilePnlWindow {
  realizedPnlUsd: number;
  realizedPnlPct: number | null;
  volumeUsd: number;
  tradeCount: number;
  closedTrades: number;
  winRate: number | null;
}

interface ProfilePnlPosition {
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  tokenName: string | null;
  imageUrl: string | null;
  quantity: number;
  avgEntryUsd: number;
  costBasisUsd: number;
  liveBalance: number | null;
  livePriceUsd: number | null;
  valueUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  firstBuyAt: string | null;
}

interface ProfileTradeRow {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  side: "buy" | "sell";
  createdAt: string;
  txHash: string;
  walletAddress?: string;
  notionalUsd: number | null;
  feeUsd: number;
  priceUsd: number | null;
  entryPriceUsd: number | null;
  exitPriceUsd: number | null;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  matched: boolean;
  note: string | null;
}

interface ProfilePnl {
  windows: {
    "24h": ProfilePnlWindow;
    "7d": ProfilePnlWindow;
    "30d": ProfilePnlWindow;
    all: ProfilePnlWindow & { unrealizedPnlUsd: number; totalPnlUsd: number };
  };
  totals: {
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    allTimePnlUsd: number;
    realizedPnlPct: number | null;
    volumeUsd: number;
    tradeCount: number;
    buyCount: number;
    sellCount: number;
    totalFeesUsd: number;
    winRate: number | null;
    closedTrades: number;
    unmatchedSells: number;
    portfolioValueUsd: number | null;
    positionsCount: number;
  };
  positions: ProfilePnlPosition[];
  tradeHistory: ProfileTradeRow[];
  notes: string[];
}

interface ProfileResponse {
  profile: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    bio: string | null;
    role: "user" | "admin" | "moderator";
    createdAt: string;
    publicProfile: boolean;
    publicWallets: boolean;
    publicActivity: boolean;
  };
  stats: TraderStatsView;
  callouts: CalloutView[];
  isFollowing: boolean;
  isSelf: boolean;
  activityVisible: boolean;
  walletsVisible: boolean;
  wallets: { chain: string; address: string }[];
  pnl: ProfilePnl | null;
}

const usd = (value: number | null | undefined): string =>
  value == null ? "—" : `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const signedUsd = (value: number | null | undefined): string =>
  value == null ? "—" : `${value > 0 ? "+" : value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const signedPct = (value: number | null | undefined): string =>
  value == null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;

const priceText = (value: number | null | undefined): string => {
  if (value == null) return "—";
  const abs = Math.abs(value);
  if (abs >= 1) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  if (abs === 0) return "$0";
  return `$${value.toPrecision(4)}`;
};

const qtyText = (value: number | null | undefined): string => {
  if (value == null) return "—";
  if (Math.abs(value) >= 1) return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return Number(value.toPrecision(4)).toLocaleString("en-US");
};

const tone = (value: number | null | undefined) =>
  value == null || value === 0 ? "text-ink" : value > 0 ? "text-up" : "text-down";

function explorerUrl(chain: string, txHash: string): string | null {
  const def = getChain(chain);
  if (!def?.explorer?.tx) return null;
  return `${def.explorer.tx}${txHash}`;
}

function addressUrl(chain: string, address: string): string | null {
  const def = getChain(chain);
  if (!def?.explorer?.address) return null;
  return `${def.explorer.address}${address}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Avatar({ src, name, className }: { src: string | null; name: string; className?: string }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-elevated text-[11px] font-semibold uppercase text-ink-2",
        className ?? "h-6 w-6",
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        (name || "?").slice(0, 1)
      )}
    </span>
  );
}

function PnlPanel({ pnl, isSelf }: { pnl: ProfilePnl | null; isSelf: boolean }) {
  if (!pnl) {
    return (
      <div className="panel px-4 py-8 text-center text-[12px] text-ink-3">
        {isSelf
          ? "Trading performance is unavailable right now."
          : "This trader's trading performance is not available right now."}
      </div>
    );
  }
  const { totals } = pnl;
  const cards = [
    { label: "Portfolio value", value: usd(totals.portfolioValueUsd), toneClass: "text-ink", hint: `${totals.positionsCount} open position${totals.positionsCount === 1 ? "" : "s"}` },
    { label: "All-time PNL", value: signedUsd(totals.allTimePnlUsd), toneClass: tone(totals.allTimePnlUsd), hint: `Realized ${signedUsd(totals.realizedPnlUsd)} · Unrealized ${signedUsd(totals.unrealizedPnlUsd)}` },
    { label: "Realized PNL", value: signedUsd(totals.realizedPnlUsd), toneClass: tone(totals.realizedPnlUsd), hint: totals.realizedPnlPct != null ? `${signedPct(totals.realizedPnlPct)} on closed cost` : `${totals.closedTrades} closed lot${totals.closedTrades === 1 ? "" : "s"}` },
    { label: "Unrealized PNL", value: signedUsd(totals.unrealizedPnlUsd), toneClass: tone(totals.unrealizedPnlUsd), hint: "Open lots vs live prices" },
    { label: "Win rate", value: totals.winRate == null ? "—" : `${(totals.winRate * 100).toFixed(1)}%`, toneClass: "text-ink", hint: `${totals.closedTrades} realized close${totals.closedTrades === 1 ? "" : "s"}` },
    { label: "Volume", value: usd(totals.volumeUsd), toneClass: "text-ink", hint: `${totals.tradeCount} trade${totals.tradeCount === 1 ? "" : "s"} · ${usd(totals.totalFeesUsd)} fees` },
  ];
  const windowRows: { label: string; row: ProfilePnlWindow }[] = [
    { label: "24H", row: pnl.windows["24h"] },
    { label: "7D", row: pnl.windows["7d"] },
    { label: "30D", row: pnl.windows["30d"] },
    { label: "All time", row: pnl.windows.all },
  ];
  const recentTrades = pnl.tradeHistory.slice(0, 25);

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <span className="text-[12px] font-medium text-ink-2">Trading performance</span>
          <span className="text-[10px] text-ink-3">Confirmed trades only · unrealized matched to live balances</span>
        </header>
        <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-3 lg:grid-cols-6">
          {cards.map((card) => (
            <div key={card.label} className="bg-panel px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wide text-ink-3">{card.label}</div>
              <div className={cn("num mt-0.5 text-[15px] font-semibold", card.toneClass)}>{card.value}</div>
              <div className="mt-0.5 text-[10px] leading-snug text-ink-3">{card.hint}</div>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[560px] text-left text-[11px]">
            <thead className="bg-elevated/50 text-[10px] uppercase tracking-wide text-ink-3">
              <tr>
                <th className="px-3 py-1.5 font-medium">Window</th>
                <th className="px-3 py-1.5 text-right font-medium">Realized PNL</th>
                <th className="px-3 py-1.5 text-right font-medium">Return</th>
                <th className="px-3 py-1.5 text-right font-medium">Win rate</th>
                <th className="px-3 py-1.5 text-right font-medium">Volume</th>
                <th className="px-3 py-1.5 text-right font-medium">Trades</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {windowRows.map(({ label, row }) => (
                <tr key={label}>
                  <td className="px-3 py-1.5 font-medium text-ink-2">{label}</td>
                  <td className={cn("num px-3 py-1.5 text-right font-medium", tone(row.realizedPnlUsd))}>{signedUsd(row.realizedPnlUsd)}</td>
                  <td className={cn("num px-3 py-1.5 text-right", tone(row.realizedPnlPct))}>{signedPct(row.realizedPnlPct)}</td>
                  <td className="num px-3 py-1.5 text-right text-ink-2">{row.winRate == null ? "—" : `${(row.winRate * 100).toFixed(1)}%`}</td>
                  <td className="num px-3 py-1.5 text-right text-ink-2">{usd(row.volumeUsd)}</td>
                  <td className="num px-3 py-1.5 text-right text-ink-2">{row.tradeCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pnl.notes.length > 0 ? (
          <details className="border-t border-line px-3 py-2 text-[10.5px] text-ink-3">
            <summary className="cursor-pointer select-none hover:text-ink-2">How these figures are calculated</summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-relaxed">
              {pnl.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      <div className="panel overflow-hidden">
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <span className="text-[12px] font-medium text-ink-2">Open positions</span>
          <span className="text-[11px] text-ink-3">{pnl.positions.length} tracked lot{pnl.positions.length === 1 ? "" : "s"}</span>
        </header>
        {pnl.positions.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-ink-3">No open cost-basis lots from tracked buys.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[11px]">
              <thead className="bg-elevated/50 text-[10px] uppercase tracking-wide text-ink-3">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Token</th>
                  <th className="px-3 py-1.5 text-right font-medium">Quantity</th>
                  <th className="px-3 py-1.5 text-right font-medium">Avg entry</th>
                  <th className="px-3 py-1.5 text-right font-medium">Live price</th>
                  <th className="px-3 py-1.5 text-right font-medium">Value</th>
                  <th className="px-3 py-1.5 text-right font-medium">Unrealized PNL</th>
                  <th className="px-3 py-1.5 text-right font-medium">PNL %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pnl.positions.map((position) => (
                  <tr key={`${position.chain}:${position.tokenAddress}`}>
                    <td className="px-3 py-1.5">
                      <Link
                        href={`/trade/${position.chain}/${position.tokenAddress}`}
                        className="inline-flex items-center gap-2 hover:text-brand-bright"
                      >
                        <Avatar src={position.imageUrl} name={position.tokenSymbol ?? position.tokenAddress} />
                        <span className="min-w-0">
                          <span className="block font-medium text-ink">
                            {position.tokenSymbol ?? shortAddress(position.tokenAddress, 4, 4)}
                          </span>
                          <span className="block text-[9.5px] uppercase text-ink-3">{position.chain}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="num px-3 py-1.5 text-right text-ink-2">
                      {qtyText(position.liveBalance ?? position.quantity)}
                      {position.liveBalance != null && Math.abs(position.liveBalance - position.quantity) > 0.0001 ? (
                        <span className="block text-[9.5px] text-ink-3">lot {qtyText(position.quantity)}</span>
                      ) : null}
                    </td>
                    <td className="num px-3 py-1.5 text-right text-ink-2">{priceText(position.avgEntryUsd)}</td>
                    <td className="num px-3 py-1.5 text-right text-ink-2">{priceText(position.livePriceUsd)}</td>
                    <td className="num px-3 py-1.5 text-right text-ink-2">{usd(position.valueUsd)}</td>
                    <td className={cn("num px-3 py-1.5 text-right font-medium", tone(position.unrealizedPnlUsd))}>
                      {signedUsd(position.unrealizedPnlUsd)}
                    </td>
                    <td className={cn("num px-3 py-1.5 text-right", tone(position.unrealizedPnlPct))}>
                      {signedPct(position.unrealizedPnlPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel overflow-hidden">
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <span className="text-[12px] font-medium text-ink-2">Trade history</span>
          <span className="text-[11px] text-ink-3">{recentTrades.length} of {pnl.tradeHistory.length}</span>
        </header>
        {recentTrades.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-ink-3">No confirmed trades yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[11px]">
              <thead className="bg-elevated/50 text-[10px] uppercase tracking-wide text-ink-3">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Time</th>
                  <th className="px-3 py-1.5 font-medium">Token</th>
                  <th className="px-3 py-1.5 font-medium">Side</th>
                  <th className="px-3 py-1.5 text-right font-medium">Price</th>
                  <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                  <th className="px-3 py-1.5 text-right font-medium">Realized PNL</th>
                  <th className="px-3 py-1.5 text-right font-medium">Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {recentTrades.map((trade) => {
                  const tx = explorerUrl(trade.chain, trade.txHash);
                  return (
                    <tr key={trade.id}>
                      <td className="num whitespace-nowrap px-3 py-1.5 text-ink-3">{formatDate(trade.createdAt)}</td>
                      <td className="px-3 py-1.5">
                        <Link
                          href={`/trade/${trade.chain}/${trade.tokenAddress}`}
                          className="font-medium text-ink hover:text-brand-bright"
                        >
                          {trade.tokenSymbol ?? shortAddress(trade.tokenAddress, 4, 4)}
                        </Link>
                        <span className="ml-1.5 text-[9.5px] uppercase text-ink-3">{trade.chain}</span>
                      </td>
                      <td className="px-3 py-1.5">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[9.5px] font-medium uppercase",
                            trade.side === "buy" ? "bg-up/10 text-up" : "bg-down/10 text-down",
                          )}
                        >
                          {trade.side}
                        </span>
                      </td>
                      <td className="num px-3 py-1.5 text-right text-ink-2">
                        {priceText(trade.side === "sell" ? trade.exitPriceUsd ?? trade.priceUsd : trade.priceUsd)}
                        {trade.side === "sell" && trade.entryPriceUsd != null ? (
                          <span className="block text-[9.5px] text-ink-3">entry {priceText(trade.entryPriceUsd)}</span>
                        ) : null}
                      </td>
                      <td className="num px-3 py-1.5 text-right text-ink-2">{usd(trade.notionalUsd)}</td>
                      <td className={cn("num px-3 py-1.5 text-right", tone(trade.realizedPnlUsd))}>
                        {trade.side === "sell" ? (
                          <>
                            {signedUsd(trade.realizedPnlUsd)}
                            {trade.realizedPnlPct != null ? (
                              <span className="block text-[9.5px] opacity-80">{signedPct(trade.realizedPnlPct)}</span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {tx ? (
                          <a
                            href={tx}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 font-mono text-[10px] text-ink-3 hover:text-brand-bright"
                            aria-label="View transaction"
                          >
                            {trade.txHash.slice(0, 5)}…{trade.txHash.slice(-4)}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function TraderProfile({ username }: { username: string }) {
  const { user } = useSession();
  const router = useRouter();
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["profile", username],
    queryFn: () => api<ProfileResponse>(`/api/v1/social/users/${encodeURIComponent(username)}`),
  });

  const toggleFollow = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/u/${username}`)}`);
      return;
    }
    if (!query.data) return;
    setBusy(true);
    try {
      const result = await api<{ following: boolean }>("/api/v1/social/follow", {
        method: "POST",
        body: JSON.stringify({ userId: query.data.profile.id }),
      });
      setFollowing(result.following);
      toast.success(result.following ? `Following @${username}` : `Unfollowed @${username}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="mx-auto max-w-[860px] space-y-3">
        <div className="h-28 animate-pulse rounded-lg border border-line bg-panel" />
        <div className="h-52 animate-pulse rounded-lg border border-line bg-panel" />
      </div>
    );
  }

  if (query.error || !query.data) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-[18px] font-semibold">Trader unavailable</h1>
        <p className="mt-2 text-[13px] text-ink-2">{errorMessage(query.error)}</p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/social?tab=leaderboard">Browse leaderboard</Link>
        </Button>
      </div>
    );
  }

  const { profile, stats, callouts, isSelf, activityVisible, walletsVisible, wallets, pnl } = query.data;
  const isFollowing = following ?? query.data.isFollowing;
  const metrics = [
    { label: "Win rate", value: stats.winRate == null ? "—" : `${(stats.winRate * 100).toFixed(1)}%` },
    { label: "Avg return", value: formatBps(stats.avgReturnBps), tone: (stats.avgReturnBps ?? 0) >= 0 ? "up" : "down" },
    { label: "Best return", value: formatBps(stats.bestReturnBps), tone: (stats.bestReturnBps ?? 0) >= 0 ? "up" : "down" },
    { label: "Scored callouts", value: String(stats.scored) },
    { label: "Callouts", value: String(stats.callouts) },
    { label: "Followers", value: stats.followers.toLocaleString("en-US") },
  ];

  return (
    <div className="mx-auto max-w-[980px] space-y-3">
      <Link
        href="/social?tab=leaderboard"
        className="inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink-2"
      >
        <ArrowLeft className="h-3 w-3" /> Leaderboard
      </Link>

      <div className="panel p-4">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid h-14 w-14 place-items-center overflow-hidden rounded-full border border-line bg-elevated text-[18px] font-semibold text-ink-2">
            {profile.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              profile.displayName.slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-semibold leading-tight">{profile.displayName}</h1>
              {profile.role !== "user" ? (
                <Badge variant="outline" className="gap-1 border-brand/40 text-[10px] text-brand-bright">
                  <BadgeCheck className="h-3 w-3" /> {profile.role}
                </Badge>
              ) : null}
              {wallets.length > 0 ? (
                <Badge variant="outline" className="gap-1 text-[10px] text-ink-2">
                  <WalletIcon className="h-3 w-3" /> {wallets.length} linked wallet{wallets.length === 1 ? "" : "s"}
                </Badge>
              ) : null}
            </div>
            <div className="text-[12px] text-ink-3">@{profile.username}</div>
            {profile.bio ? <p className="mt-1.5 max-w-xl text-[12px] leading-relaxed text-ink-2">{profile.bio}</p> : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3 w-3" /> {stats.followers} followers · {stats.following} following
              </span>
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3 w-3" /> Joined {new Date(profile.createdAt).toLocaleDateString("en-US")}
              </span>
            </div>
            {walletsVisible && wallets.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] uppercase tracking-wide text-ink-3">
                  {isSelf ? "Your wallets" : "Disclosed wallets"}
                </span>
                {wallets.map((wallet) => {
                  const href = addressUrl(wallet.chain, wallet.address);
                  return (
                    <span
                      key={`${wallet.chain}:${wallet.address}`}
                      className="inline-flex items-center gap-1 rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-2"
                      title={`${wallet.chain} · ${wallet.address}`}
                    >
                      <span className="uppercase text-ink-3">{wallet.chain}</span>
                      {shortAddress(wallet.address, 5, 5)}
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer" aria-label="View wallet on explorer" className="text-ink-3 hover:text-ink">
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
          <div className="flex gap-2">
            {isSelf ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/settings">Edit profile</Link>
              </Button>
            ) : (
              <Button
                size="sm"
                variant={isFollowing ? "outline" : "default"}
                onClick={() => void toggleFollow()}
                disabled={busy}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {isFollowing ? "Following" : "Follow"}
              </Button>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-6">
          {metrics.map((metric) => (
            <div key={metric.label} className="bg-panel px-2.5 py-2">
              <dt className="text-[10px] uppercase tracking-wide text-ink-3">{metric.label}</dt>
              <dd
                className={cn(
                  "num mt-0.5 text-[13px] font-medium",
                  metric.tone === "up" ? "text-up" : metric.tone === "down" ? "text-down" : "text-ink",
                )}
              >
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {activityVisible ? (
        <PnlPanel pnl={pnl} isSelf={isSelf} />
      ) : (
        <div className="panel flex flex-col items-center px-4 py-8 text-center">
          <span className="grid h-9 w-9 place-items-center rounded-full border border-line bg-elevated text-ink-3">
            <LockKeyhole className="h-4 w-4" />
          </span>
          <h2 className="mt-2 text-[13px] font-semibold text-ink">Trading activity is private</h2>
          <p className="mt-1 max-w-md text-[11.5px] leading-relaxed text-ink-3">
            This trader keeps positions, trade history, and PNL private. Callouts and public stats remain visible.
          </p>
        </div>
      )}

      <div className="panel overflow-hidden">
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <span className="text-[12px] font-medium text-ink-2">Callouts</span>
          <span className="text-[11px] text-ink-3">{callouts.length} shown</span>
        </header>
        {callouts.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-ink-3">
            {isSelf ? "You have not published a callout yet." : "This trader has not published a public callout yet."}
            {isSelf ? (
              <div className="mt-3">
                <Button asChild size="sm">
                  <Link href="/social">Publish a callout</Link>
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          callouts.map((callout) => <CalloutCard key={callout.id} callout={callout} />)
        )}
      </div>
    </div>
  );
}
