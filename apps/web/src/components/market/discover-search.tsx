"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CornerDownLeft, Loader2, Search, Zap } from "lucide-react";
import { CHAINS, getChain, isEvmAddress, isSolanaAddress, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import type { LiveToken } from "@/lib/market/live";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TokenAvatar, Price, Change } from "@/components/common/format";
import { cn } from "@/lib/utils";

const ADDRESS_CHAINS = CHAINS.filter((chain) => chain.marketNetwork !== null);

interface SearchResponse {
  pools: MarketPool[];
  live?: LiveToken[];
  query: string;
}

const compact = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};

/** Stub tokens carry no metadata yet — show the mint, never "?". */
function liveLabel(token: LiveToken): { symbol: string; name: string } {
  const raw = token.symbol.trim();
  const symbol = !raw || raw === "?" ? shortAddress(token.tokenAddress, 4, 4) : raw;
  const name = token.name.trim();
  const looksLikeAddress = name.length <= 12 && /^[a-zA-Z0-9]+$/.test(name) && name === token.tokenAddress.slice(0, name.length);
  return { symbol, name: !name || name === "?" || looksLikeAddress ? "Unnamed token" : name };
}

export function DiscoverSearch() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarketPool[]>([]);
  const [live, setLive] = useState<LiveToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addressChain, setAddressChain] = useState("solana");

  const trimmed = query.trim();
  const looksLikeAddress = useMemo(() => {
    const q = trimmed;
    if (q.length < 20) return null;
    if (isEvmAddress(q)) {
      // EVM address: let the user pick any EVM chain, default ethereum.
      return ADDRESS_CHAINS.filter((c) => c.family === "evm").map((c) => c.id);
    }
    if (isSolanaAddress(q)) return ["solana"];
    return null;
  }, [trimmed]);

  useEffect(() => {
    const q = trimmed;
    if (q.length < 2) {
      setResults([]);
      setLive([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<SearchResponse>(`/api/v1/market/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) {
          const seen = new Set<string>();
          setResults(
            (data.pools ?? []).filter((pool) => {
              const key = `${pool.chain}:${pool.baseToken.address}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            }).slice(0, 16),
          );
          setLive(data.live ?? []);
          setError(null);
        }
      } catch (requestError) {
        if (!cancelled) {
          setResults([]);
          setLive([]);
          setError(errorMessage(requestError));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const openToken = (chain: string, address: string) => {
    router.push(`/trade/${chain}/${address}`);
  };

  return (
    <div className="panel overflow-hidden">
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && looksLikeAddress?.length === 1) {
                openToken(looksLikeAddress[0], trimmed);
              }
            }}
            placeholder="Search name, ticker, contract or pair address…"
            className="h-10 pl-9 text-[14px]"
            aria-label="Search tokens"
            autoFocus
          />
          {loading ? <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-3" /> : null}
        </div>

        {looksLikeAddress ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-ink-3">Contract address detected</span>
            {looksLikeAddress.length > 1 ? (
              <Select value={addressChain} onValueChange={setAddressChain}>
                <SelectTrigger className="h-7 w-[140px] text-[11px]" aria-label="Address chain">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {looksLikeAddress.map((id) => {
                    const chain = getChain(id);
                    return <SelectItem key={id} value={id}>{chain?.name ?? id}</SelectItem>;
                  })}
                </SelectContent>
              </Select>
            ) : null}
            <Button
              size="sm"
              className="h-7 gap-1 text-[11px]"
              onClick={() => openToken(looksLikeAddress.length === 1 ? looksLikeAddress[0] : addressChain, trimmed)}
            >
              <CornerDownLeft className="h-3 w-3" /> Open token
            </Button>
            <span className="num text-[10px] text-ink-3">{shortAddress(trimmed, 8, 8)}</span>
          </div>
        ) : null}
      </div>

      {error ? <p className="border-b border-line px-3 py-2 text-[12px] text-down">{error} — indexed results may be incomplete.</p> : null}

      {trimmed.length >= 2 ? (
        <div className="max-h-[440px] overflow-y-auto">
          {!loading && results.length === 0 && live.length === 0 && !error ? (
            <p className="px-3 py-8 text-center text-[12px] text-ink-3">
              No live pair matched “{trimmed}”. Search covers indexed DEX pairs and freshly discovered tokens.
            </p>
          ) : null}

          {live.length > 0 ? (
            <div>
              <div className="flex items-center gap-1.5 border-b border-line bg-elevated/50 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-3">
                <Zap className="h-3 w-3 text-brand-bright" /> Just discovered
              </div>
              <ul className="divide-y divide-line">
                {live.map((token) => {
                  const chain = getChain(token.chain);
                  const { symbol, name } = liveLabel(token);
                  return (
                    <li key={`live:${token.chain}:${token.tokenAddress}`}>
                      <button
                        onClick={() => openToken(token.chain, token.tokenAddress)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-hover/60"
                      >
                        <TokenAvatar symbol={symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={28} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                            <span className="truncate">{symbol}</span>
                            <span className={cn("rounded border border-line px-1 text-[9px] uppercase text-ink-3")}>
                              {chain?.shortName ?? token.chain}
                            </span>
                            <span className="rounded bg-brand/15 px-1 text-[9px] font-medium uppercase text-brand-bright">live</span>
                          </span>
                          <span className="block truncate text-[11px] text-ink-3">
                            {name} · {shortAddress(token.tokenAddress, 5, 5)}
                          </span>
                        </span>
                        <span className="hidden text-right sm:block">
                          <span className="num block text-[12px] text-ink-2">{compact(token.marketCapUsd ?? token.fdvUsd)}</span>
                          <span className="block text-[10px] text-ink-3"><Change value={token.change.h24} digits={1} /></span>
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {results.length > 0 ? (
            <div>
              {live.length > 0 ? (
                <div className="border-b border-line bg-elevated/50 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-3">
                  Indexed pairs
                </div>
              ) : null}
              <ul className="divide-y divide-line">
                {results.map((pool) => {
                  const chain = getChain(pool.chain);
                  return (
                    <li key={`${pool.chain}:${pool.poolAddress}`}>
                      <button
                        onClick={() => openToken(pool.chain, pool.baseToken.address)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-hover/60"
                      >
                        <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} address={pool.baseToken.address} chain={pool.chain} size={28} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                            <span className="truncate">{pool.baseToken.symbol}</span>
                            <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">
                              {chain?.shortName ?? pool.chain}
                            </span>
                          </span>
                          <span className="block truncate text-[11px] text-ink-3">
                            {pool.baseToken.name} · {shortAddress(pool.baseToken.address, 5, 5)} · {pool.dex}
                          </span>
                        </span>
                        <span className="hidden text-right sm:block">
                          <span className="num block text-[12px] text-ink-2">
                            {pool.liquidityUsd != null ? `$${Math.round(pool.liquidityUsd).toLocaleString("en-US")} liq` : "—"}
                          </span>
                          <span className="block text-[10px] text-ink-3">
                            24h <Change value={pool.change.h24} digits={1} className="text-[10px]" />
                          </span>
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 px-3 py-3">
          <p className="mr-1 text-[11px] text-ink-3">Paste a contract address, or search by name, ticker, or pair address.</p>
          {[
            { href: "/trenches", label: "Trenches", hint: "Live new-token stream" },
            { href: "/new-pairs", label: "New pairs", hint: "Fresh pool creations" },
            { href: "/trending", label: "Trending", hint: "Rising momentum" },
          ].map((view) => (
            <button
              key={view.href}
              onClick={() => router.push(view.href)}
              className="focus-ring group inline-flex h-8 items-center gap-2 rounded-md border border-line bg-elevated px-3 text-[12px] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink"
            >
              {view.label}
              <span className="text-[10px] text-ink-3 group-hover:text-ink-2">{view.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
