"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Loader2, Search } from "lucide-react";
import { CHAINS, getChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TokenAvatar } from "@/components/common/format";

const ADDRESS_CHAINS = CHAINS.filter((chain) => chain.marketNetwork !== null);

export function DiscoverSearch() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarketPool[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [addressChain, setAddressChain] = useState("solana");

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<{ pools: MarketPool[] }>(`/api/v1/market/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) {
          const seen = new Set<string>();
          setResults(
            data.pools.filter((pool) => {
              const key = `${pool.chain}:${pool.baseToken.address}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            }).slice(0, 16),
          );
          setError(null);
        }
      } catch (requestError) {
        if (!cancelled) {
          setResults([]);
          setError(errorMessage(requestError));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="panel overflow-hidden">
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by token name, ticker, or pool address"
            className="h-10 pl-9 text-[14px]"
            aria-label="Search tokens"
            autoFocus
          />
          {loading ? <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-3" /> : null}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-ink-3">Open by contract address</span>
          <Select value={addressChain} onValueChange={setAddressChain}>
            <SelectTrigger className="h-7 w-[132px] text-[11px]" aria-label="Address chain">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ADDRESS_CHAINS.map((chain) => (
                <SelectItem key={chain.id} value={chain.id}>{chain.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="Token contract address"
            className="h-7 min-w-[220px] flex-1 text-[12px]"
            aria-label="Token contract address"
          />
          <Button
            size="sm"
            className="h-7 text-[11px]"
            disabled={address.trim().length < 20}
            onClick={() => {
              const chain = getChain(addressChain);
              if (!chain?.marketNetwork) return;
              router.push(`/trade/${chain.id}/${address.trim()}`);
            }}
          >
            Open token
          </Button>
        </div>
      </div>

      {error ? <p className="border-b border-line px-3 py-2 text-[12px] text-down">{error}</p> : null}

      {query.trim().length >= 2 ? (
        <div className="max-h-[420px] overflow-y-auto">
          {!loading && results.length === 0 && !error ? (
            <p className="px-3 py-8 text-center text-[12px] text-ink-3">
              No live pair matched “{query.trim()}”. Search indexes tokens with an active DEX pair.
            </p>
          ) : null}
          <ul className="divide-y divide-line">
            {results.map((pool) => {
              const chain = getChain(pool.chain);
              return (
                <li key={`${pool.chain}:${pool.poolAddress}`}>
                  <button
                    onClick={() => router.push(`/trade/${pool.chain}/${pool.baseToken.address}`)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-hover/60"
                  >
                    <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} size={26} />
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
                      <span className="block text-[10px] text-ink-3">24h vol {pool.volume.h24 != null ? `$${Math.round(pool.volume.h24).toLocaleString("en-US")}` : "—"}</span>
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
  );
}
