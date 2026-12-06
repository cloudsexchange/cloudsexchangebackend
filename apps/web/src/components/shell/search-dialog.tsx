"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Loader2, Search, Zap } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/lib/client";
import { formatCompactUsd, formatPct, getChain, isEvmAddress, isSolanaAddress, shortAddress } from "@clouds/core";
import type { MarketPool } from "@/lib/market/types";
import type { LiveToken } from "@/lib/market/live";
import { TokenAvatar } from "@/components/common/format";

interface SearchResponse {
  pools: MarketPool[];
  live?: LiveToken[];
  query: string;
}

/** Stub tokens carry no metadata yet — show the mint, never "?". */
function liveLabel(token: LiveToken): { symbol: string; name: string } {
  const raw = token.symbol.trim();
  const symbol = !raw || raw === "?" ? shortAddress(token.tokenAddress, 4, 4) : raw;
  const name = token.name.trim();
  const looksLikeAddress = name.length <= 12 && /^[a-zA-Z0-9]+$/.test(name) && name === token.tokenAddress.slice(0, name.length);
  return { symbol, name: !name || name === "?" || looksLikeAddress ? "Unnamed token" : name };
}

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarketPool[]>([]);
  const [live, setLive] = useState<LiveToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setLive([]);
      setError(null);
    }
  }, [open]);

  const trimmed = query.trim();
  const addressChain = useMemo(() => {
    if (trimmed.length < 20) return null;
    if (isSolanaAddress(trimmed)) return "solana";
    if (isEvmAddress(trimmed)) return "ethereum";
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
          setResults(data.pools ?? []);
          setLive(data.live ?? []);
          setError(null);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setLive([]);
          setError("Search is temporarily unavailable. Try again in a moment.");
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

  const grouped = useMemo(() => {
    const seen = new Set<string>();
    const unique = results.filter((pool) => {
      const key = `${pool.chain}:${pool.baseToken.address}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return unique.slice(0, 12);
  }, [results]);

  const go = (chain: string, address: string) => {
    onOpenChange(false);
    router.push(`/trade/${chain}/${address}`);
  };

  const hasResults = grouped.length > 0 || live.length > 0;

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Search tokens and pools">
      <CommandInput
        placeholder="Search by symbol, name, or address…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-[380px]">
        {trimmed.length < 2 ? (
          <div className="px-3 py-8 text-center text-xs text-ink-3">
            Type at least two characters, or paste a contract address.
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-3">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching live pairs…
          </div>
        ) : error ? (
          <div className="px-3 py-8 text-center text-xs text-down">{error}</div>
        ) : (
          <>
            <CommandEmpty className="py-8 text-xs text-ink-3">
              No token matched “{trimmed}”.
            </CommandEmpty>
            {addressChain ? (
              <CommandGroup heading="Contract address">
                <CommandItem
                  value={`open ${trimmed}`}
                  onSelect={() => go(addressChain, trimmed)}
                  className="gap-2.5 py-2"
                >
                  <Search className="h-4 w-4 text-ink-3" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">Open {getChain(addressChain)?.name ?? addressChain} token</div>
                    <div className="num truncate text-[11px] text-ink-3">{shortAddress(trimmed, 10, 8)}</div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-ink-3" />
                </CommandItem>
              </CommandGroup>
            ) : null}
            {live.length > 0 ? (
              <CommandGroup heading="Just discovered">
                {live.map((token) => {
                  const chain = getChain(token.chain);
                  const { symbol, name } = liveLabel(token);
                  return (
                    <CommandItem
                      key={`live:${token.chain}:${token.tokenAddress}`}
                      value={`${symbol} ${name} ${token.tokenAddress} live ${token.chain}`}
                      onSelect={() => go(token.chain, token.tokenAddress)}
                      className="gap-2.5 py-2"
                    >
                      <TokenAvatar symbol={symbol} imageUrl={token.imageUrl} address={token.tokenAddress} chain={token.chain} size={26} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium">{symbol}</span>
                          <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">
                            {chain?.shortName ?? token.chain}
                          </span>
                          <span className="inline-flex items-center gap-0.5 rounded bg-brand/15 px-1 text-[9px] font-medium uppercase text-brand-bright">
                            <Zap className="h-2.5 w-2.5" /> live
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-ink-3">
                          {name} · {shortAddress(token.tokenAddress, 4, 4)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="num text-[12px]">{formatCompactUsd(token.marketCapUsd ?? token.fdvUsd)}</div>
                        <div className={`num text-[10px] ${token.change.h24 != null && token.change.h24 > 0 ? "text-up" : token.change.h24 != null && token.change.h24 < 0 ? "text-down" : "text-ink-3"}`}>
                          {formatPct(token.change.h24, 1, true)}
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-ink-3" />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ) : null}
            {grouped.length > 0 ? (
              <CommandGroup heading="Live pairs">
                {grouped.map((pool) => {
                  const chain = getChain(pool.chain);
                  return (
                    <CommandItem
                      key={`${pool.chain}:${pool.poolAddress}`}
                      value={`${pool.baseToken.symbol} ${pool.baseToken.name} ${pool.baseToken.address} ${pool.chain}`}
                      onSelect={() => go(pool.chain, pool.baseToken.address)}
                      className="gap-2.5 py-2"
                    >
                      <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} address={pool.baseToken.address} chain={pool.chain} size={26} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium">{pool.baseToken.symbol}</span>
                          <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">
                            {chain?.shortName ?? pool.chain}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-ink-3">
                          {pool.baseToken.name} · {shortAddress(pool.baseToken.address, 4, 4)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="num text-[12px]">{formatCompactUsd(pool.marketCapUsd ?? pool.fdvUsd)}</div>
                        <div
                          className={
                            pool.change.h24 == null
                              ? "num text-[10px] text-ink-3"
                              : pool.change.h24 > 0
                                ? "num text-[10px] text-up"
                                : "num text-[10px] text-down"
                          }
                        >
                          {formatPct(pool.change.h24, 2, true)}
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-ink-3" />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ) : null}
          </>
        )}
      </CommandList>
      <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-ink-3">
        <span className="flex items-center gap-1.5">
          <Search className="h-3 w-3" /> {hasResults ? "Live feed + DexScreener" : "Clouds live feed"}
        </span>
        <span>Press Esc to close</span>
      </div>
    </CommandDialog>
  );
}
