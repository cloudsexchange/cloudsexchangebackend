"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Loader2, Search } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/lib/client";
import { formatCompactUsd, formatPct, shortAddress } from "@clouds/core";
import type { MarketPool } from "@/lib/market/types";
import { TokenAvatar } from "@/components/common/format";
import { getChain } from "@clouds/core";

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarketPool[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setError(null);
    }
  }, [open]);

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
        const data = await api<{ pools: MarketPool[] }>(
          `/api/v1/market/search?q=${encodeURIComponent(q)}`,
        );
        if (!cancelled) {
          setResults(data.pools ?? []);
          setError(null);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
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
  }, [query]);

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

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Search tokens and pools">
      <CommandInput
        placeholder="Search by symbol, name, or address…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-[360px]">
        {query.trim().length < 2 ? (
          <div className="px-3 py-8 text-center text-xs text-ink-3">
            Type at least two characters. Results stream live from DexScreener.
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
              No live pair matched “{query.trim()}”.
            </CommandEmpty>
            <CommandGroup heading="Live pairs">
              {grouped.map((pool) => {
                const chain = getChain(pool.chain);
                return (
                  <CommandItem
                    key={`${pool.chain}:${pool.poolAddress}`}
                    value={`${pool.baseToken.symbol} ${pool.baseToken.name} ${pool.baseToken.address} ${pool.chain}`}
                    onSelect={() => {
                      onOpenChange(false);
                      router.push(`/trade/${pool.chain}/${pool.baseToken.address}`);
                    }}
                    className="gap-2.5 py-2"
                  >
                    <TokenAvatar symbol={pool.baseToken.symbol} imageUrl={pool.imageUrl} size={26} />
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
          </>
        )}
      </CommandList>
      <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-ink-3">
        <span className="flex items-center gap-1.5">
          <Search className="h-3 w-3" /> DexScreener search
        </span>
        <span>Press Esc to close</span>
      </div>
    </CommandDialog>
  );
}
