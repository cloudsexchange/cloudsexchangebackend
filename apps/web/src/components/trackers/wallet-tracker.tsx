"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Radar, Trash2 } from "lucide-react";
import { isAddressForChain } from "@clouds/core";
import { api } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { WalletBalances } from "@/lib/balances";
import type { TrackedActivity } from "@/app/api/v1/trackers/route";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "clouds.tracked-wallets.v1";
const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum"] as const;

interface TrackedWallet {
  chain: string;
  address: string;
  label: string;
}

interface TrackerResponse {
  transactions: TrackedActivity[];
  note?: string;
  configured?: boolean;
  stale?: boolean;
}

function loadTracked(): TrackedWallet[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as TrackedWallet[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function timeAgo(ts: number | null): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function WalletCard({ wallet, onRemove }: { wallet: TrackedWallet; onRemove: () => void }) {
  const balances = useQuery({
    queryKey: ["tracker-balances", wallet.chain, wallet.address],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${wallet.chain}&address=${wallet.address}`),
    staleTime: 30_000,
    retry: false,
  });
  const activity = useQuery({
    queryKey: ["tracker-activity", wallet.chain, wallet.address],
    queryFn: () => api<TrackerResponse>(`/api/v1/trackers?chain=${wallet.chain}&address=${wallet.address}`),
    staleTime: 30_000,
    retry: 1,
  });

  const native = balances.data?.native;
  const topTokens = (balances.data?.tokens ?? []).filter((t) => !t.isNative && (t.valueUsd ?? 0) > 0).slice(0, 4);

  return (
    <section className="overflow-hidden rounded-lg border border-line bg-panel">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Radar className="h-3.5 w-3.5 text-brand-bright" />
        <div className="min-w-0">
          <div className="truncate text-[12px] font-semibold text-ink">{wallet.label}</div>
          <div className="truncate font-mono text-[9px] text-ink-3">{wallet.address}</div>
        </div>
        <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">{wallet.chain}</span>
        <button onClick={onRemove} className="ml-auto rounded p-1 text-ink-3 hover:bg-hover hover:text-down" aria-label="Stop tracking">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </header>

      <div className="border-b border-line px-3 py-2">
        {balances.isLoading ? (
          <div className="h-4 w-40 animate-pulse rounded bg-elevated" />
        ) : native ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <span className="num font-medium text-ink">
              {native.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 4 })} {native.symbol ?? ""}
            </span>
            {native.valueUsd != null ? <span className="num text-ink-3">{native.valueUsd >= 1000 ? `$${(native.valueUsd / 1000).toFixed(1)}K` : `$${native.valueUsd.toFixed(2)}`}</span> : null}
            {topTokens.map((t) => (
              <span key={t.mint} className="num text-ink-3" title={t.name ?? t.mint}>
                {t.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} {t.symbol ?? t.mint.slice(0, 4)}
              </span>
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-ink-3">Balance unavailable</div>
        )}
      </div>

      <div className="max-h-72 overflow-y-auto">
        {activity.isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-9 animate-pulse border-b border-line/60 bg-elevated/50" />)
        ) : activity.data?.note ? (
          <div className="px-3 py-4 text-[11px] text-ink-3">{activity.data.note}</div>
        ) : (activity.data?.transactions ?? []).length === 0 ? (
          <div className="px-3 py-4 text-[11px] text-ink-3">No recent on-chain activity.</div>
        ) : (
          activity.data!.transactions.map((tx) => (
            <div key={tx.signature} className="flex items-center gap-2 border-b border-line/60 px-3 py-2 text-[11px]">
              <span className={cn(
                "w-14 shrink-0 rounded px-1 text-center text-[9px] font-medium uppercase",
                tx.type === "SWAP" ? "bg-brand-dim text-brand-bright" : "bg-elevated text-ink-3",
              )}>
                {tx.type ?? "tx"}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-ink-2">{tx.description ?? (tx.swaps.length > 0 ? tx.swaps.map((s) => `${s.side === "buy" ? "Bought" : "Sold"} ${s.mint.slice(0, 6)}…`).join(", ") : "Transaction")}</div>
                <div className="num text-[9px] text-ink-3">
                  {tx.swaps.slice(0, 2).map((s) => (
                    <Link key={s.mint} href={`/trade/solana/${s.mint}`} className="mr-2 hover:text-brand-bright">
                      {s.side === "buy" ? "▲" : "▼"} {s.mint.slice(0, 4)}…{s.amount != null ? ` ${s.amount.toPrecision(3)}` : ""}
                    </Link>
                  ))}
                </div>
              </div>
              <span className="num shrink-0 text-[9px] text-ink-3">{timeAgo(tx.timestamp)}</span>
              <a
                href={`https://solscan.io/tx/${tx.signature}`}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-ink-3 hover:text-ink"
                aria-label="View on Solscan"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export function WalletTracker() {
  const [tracked, setTracked] = useState<TrackedWallet[]>([]);
  const [chain, setChain] = useState<string>("solana");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setTracked(loadTracked()), []);

  const persist = useCallback((list: TrackedWallet[]) => {
    setTracked(list);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }, []);

  const add = () => {
    const value = address.trim();
    if (!isAddressForChain(chain, value)) {
      setError("That doesn't look like a valid address for this chain.");
      return;
    }
    setError(null);
    const exists = tracked.some((t) => t.chain === chain && t.address === value);
    if (!exists) {
      persist([...tracked, { chain, address: value, label: `${value.slice(0, 4)}…${value.slice(-4)}` }]);
    }
    setAddress("");
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={chain}
          onChange={(e) => setChain(e.target.value)}
          className="focus-ring h-9 rounded-md border border-line bg-panel px-2 text-[12px] text-ink outline-none"
          aria-label="Chain"
        >
          {CHAINS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <Input
          value={address}
          onChange={(e) => { setAddress(e.target.value); setError(null); }}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Wallet address to track…"
          className="h-9 w-72 font-mono text-[12px]"
        />
        <Button size="sm" className="h-9" onClick={add} disabled={!address.trim()}>
          Track wallet
        </Button>
        {error ? <span className="text-[11px] text-down">{error}</span> : null}
        <span className="ml-auto hidden text-[10px] text-ink-3 sm:inline">
          Activity tracking is live on Solana via Helius; other chains show balances.
        </span>
      </div>

      {tracked.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-4 py-10 text-center text-[12px] text-ink-3">
          Track any wallet to monitor its balances and recent on-chain swaps. Tracked wallets are stored in this browser only.
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {tracked.map((wallet) => (
            <WalletCard
              key={`${wallet.chain}:${wallet.address}`}
              wallet={wallet}
              onRemove={() => persist(tracked.filter((t) => !(t.chain === wallet.chain && t.address === wallet.address)))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
