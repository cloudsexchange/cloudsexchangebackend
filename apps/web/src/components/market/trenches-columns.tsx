"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Rocket, Zap } from "lucide-react";
import { getChain } from "@clouds/core";
import { api } from "@/lib/client";
import { sparklinePoints, useTokenSparklines } from "@/lib/client/sparklines";
import type { LiveToken } from "@/lib/market/live";
import { displayMarketCap } from "@/lib/market/plausible";
import { TokenAvatar, Price, Change, MarketCapValue } from "@/components/common/format";
import { Sparkline } from "@/components/common/sparkline";

interface LiveSnapshot {
  view: string;
  tokens: LiveToken[];
  providers: { name: string; configured: boolean; status: string; lastEventAt: string | null; detail?: string }[];
  fetchedAt: string;
}

const compact = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

function age(iso: string | null, now: number) {
  if (!iso) return "—";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 60_000) return `${Math.max(1, Math.floor(ms / 1000))}s`;
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

type ColumnSort = "newest" | "marketCap" | "volume" | "liquidity" | "txns";

function sortValue(t: LiveToken, key: ColumnSort): number {
  switch (key) {
    case "marketCap": return displayMarketCap(t.marketCapUsd, t.fdvUsd)?.value ?? -Infinity;
    case "volume": return t.volume.h24 ?? t.volume.h1 ?? -Infinity;
    case "liquidity": return t.liquidityUsd ?? -Infinity;
    case "txns": return t.txns.h24.buys + t.txns.h24.sells;
    default: return new Date(t.discoveredAt || t.createdAt || 0).getTime();
  }
}

function ColumnRow({ token, now, sparkline }: { token: LiveToken; now: number; sparkline: number[] }) {
  const chain = getChain(token.chain);
  const txns = token.txns.h24.buys + token.txns.h24.sells > 0 ? token.txns.h24 : token.txns.h1;
  const up = sparkline.length >= 2 ? sparkline[sparkline.length - 1] >= sparkline[0] : token.change.h24 != null ? token.change.h24 >= 0 : null;
  return (
    <div className="group flex items-center gap-2.5 border-b border-line/60 px-3 py-2 transition-colors hover:bg-hover/50">
      <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={30} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <Link href={`/trade/${token.chain}/${token.tokenAddress}`} className="truncate text-[12px] font-semibold text-ink hover:text-brand-bright">
            {token.symbol}
          </Link>
          <span className="rounded border border-line px-1 text-[8px] uppercase leading-3.5 text-ink-3">{chain?.shortName ?? token.chain}</span>
          {token.launchpad ? (
            <span className="hidden items-center gap-0.5 rounded border border-line px-1 text-[8px] uppercase text-ink-3 min-[1400px]:inline-flex">
              <Rocket className="h-2 w-2" />{token.launchpad}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-ink-3">
          <span className="max-w-[90px] truncate">{token.name}</span>
          <span className="num">{age(token.discoveredAt ?? token.createdAt, now)}</span>
        </div>
      </div>
      <div className="w-[76px] shrink-0 text-right">
        <div className="num text-[11px] font-medium text-ink"><Price value={token.priceUsd} /></div>
        <Change value={token.change.h1 ?? token.change.h24} digits={1} className="justify-end text-[9px]" />
      </div>
      <div className="hidden w-[68px] shrink-0 text-right min-[1500px]:block">
        <div className="num text-[11px] text-ink-2"><MarketCapValue marketCapUsd={token.marketCapUsd} fdvUsd={token.fdvUsd} /></div>
        <div className="text-[9px] text-ink-3">mcap</div>
      </div>
      <div className="hidden w-[64px] shrink-0 text-right min-[1500px]:block">
        <div className="num text-[11px] text-ink-2">{compact(token.volume.h24 ?? token.volume.h1)}</div>
        <div className="text-[9px] text-ink-3">vol</div>
      </div>
      <div className="hidden w-[58px] shrink-0 text-right min-[1500px]:block">
        <div className="num text-[11px] text-ink-2">{txns.buys + txns.sells > 0 ? (txns.buys + txns.sells).toLocaleString("en-US") : "—"}</div>
        <div className="text-[9px]"><span className="text-up">{txns.buys}</span><span className="text-ink-3">/</span><span className="text-down">{txns.sells}</span></div>
      </div>
      <div className="hidden w-[60px] shrink-0 min-[1500px]:block">
        <Sparkline points={sparkline} positive={up} className="h-5 w-[60px]" />
      </div>
      <Link
        href={`/trade/${token.chain}/${token.tokenAddress}`}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-brand px-2 text-[10px] font-medium text-white transition-colors hover:bg-brand-bright"
        aria-label={`Trade ${token.symbol}`}
      >
        <Zap className="h-3 w-3" />
      </Link>
    </div>
  );
}

const SORT_OPTIONS: { key: ColumnSort; label: string }[] = [
  { key: "newest", label: "Newest" },
  { key: "marketCap", label: "Mkt cap" },
  { key: "volume", label: "Volume" },
  { key: "liquidity", label: "Liquidity" },
  { key: "txns", label: "Txns" },
];

function TrenchesColumn({
  title,
  hint,
  view,
  filter,
  defaultSort,
  now,
}: {
  title: string;
  hint: string;
  view: string;
  filter: (tokens: LiveToken[]) => LiveToken[];
  defaultSort: ColumnSort;
  now: number;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ColumnSort>(defaultSort);
  const [chainFilter, setChainFilter] = useState("all");
  const snapshot = useQuery({
    queryKey: ["trenches-column", view],
    queryFn: () => api<LiveSnapshot>(`/api/v1/market/live?view=${view}&limit=150`),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = filter(snapshot.data?.tokens ?? []).filter(
      (t) => chainFilter === "all" || t.chain === chainFilter,
    );
    const searched = q
      ? base.filter((t) => t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || t.tokenAddress.toLowerCase() === q)
      : base;
    return [...searched].sort((a, b) => sortValue(b, sort) - sortValue(a, sort)).slice(0, 60);
  }, [snapshot.data, filter, query, sort, chainFilter]);

  const chains = useMemo(() => {
    const set = new Set((snapshot.data?.tokens ?? []).map((t) => t.chain));
    return [...set].sort();
  }, [snapshot.data]);

  const sparklineMap = useTokenSparklines(rows);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-panel">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="text-[12px] font-semibold text-ink">{title}</h2>
        <span className="rounded bg-elevated px-1.5 py-0.5 text-[9px] num text-ink-3">{rows.length}</span>
        <span className="hidden truncate text-[9px] text-ink-3 xl:inline">{hint}</span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter…"
          className="focus-ring ml-auto h-6 w-24 rounded border border-line bg-elevated px-1.5 text-[10px] text-ink outline-none"
          aria-label={`Filter ${title}`}
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as ColumnSort)}
          className="focus-ring h-6 rounded border border-line bg-elevated px-1 text-[10px] text-ink outline-none"
          aria-label={`Sort ${title}`}
        >
          {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
        <select
          value={chainFilter}
          onChange={(e) => setChainFilter(e.target.value)}
          className="focus-ring h-6 rounded border border-line bg-elevated px-1 text-[10px] text-ink outline-none"
          aria-label={`Chain filter for ${title}`}
        >
          <option value="all">All chains</option>
          {chains.map((c) => <option key={c} value={c}>{getChain(c)?.shortName ?? c}</option>)}
        </select>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {snapshot.isLoading ? (
          Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2">
              <div className="h-[30px] w-[30px] animate-pulse rounded-full bg-elevated" />
              <div className="h-3 w-24 animate-pulse rounded bg-elevated" />
              <div className="ml-auto h-3 w-14 animate-pulse rounded bg-elevated" />
            </div>
          ))
        ) : rows.length === 0 ? (
          <div className="px-4 py-10 text-center text-[11px] text-ink-3">
            {snapshot.isError ? "This feed is unavailable right now." : "No tokens match yet — new detections appear here automatically."}
          </div>
        ) : (
          rows.map((token) => (
            <ColumnRow
              key={`${token.chain}:${token.tokenAddress}`}
              token={token}
              now={now}
              sparkline={sparklinePoints(token, sparklineMap)}
            />
          ))
        )}
      </div>
    </section>
  );
}

/**
 * Banana-Gun-style three-column trenches board: New Deploys, Near
 * Graduation, and New Pairs — each independently scrollable, filtered and
 * sorted, all backed by the shared live feed (no per-column providers).
 */
const newestFirst = (tokens: LiveToken[]) =>
  [...tokens].sort((a, b) => new Date(b.discoveredAt || b.createdAt || 0).getTime() - new Date(a.discoveredAt || a.createdAt || 0).getTime());
const identity = (tokens: LiveToken[]) => tokens;
const nearGraduation = (tokens: LiveToken[]) =>
  tokens.filter((t) => t.launchpad && (displayMarketCap(t.marketCapUsd, t.fdvUsd)?.value ?? 0) > 0);

export function TrenchesColumns() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex h-[calc(100vh-190px)] min-h-[480px] gap-3 max-lg:h-auto max-lg:flex-col">
      <TrenchesColumn
        title="New Deploys"
        hint="Freshly detected tokens, newest first"
        view="trenches"
        filter={newestFirst}
        defaultSort="newest"
        now={now}
      />
      <TrenchesColumn
        title="Near Graduation"
        hint="Launchpad tokens ranked by market cap — closest to migration first"
        view="trenches"
        filter={nearGraduation}
        defaultSort="marketCap"
        now={now}
      />
      <TrenchesColumn
        title="New Pairs"
        hint="Recently created pairs across DEXes and chains"
        view="new-pairs"
        filter={identity}
        defaultSort="newest"
        now={now}
      />
    </div>
  );
}
