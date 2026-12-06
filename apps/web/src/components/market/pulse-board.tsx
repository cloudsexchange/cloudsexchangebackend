"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Search, SlidersHorizontal, Star, Trash2 } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { MarketTable, PoolSummary } from "@/components/market/market-table";
import { IntervalPicker, useDiscoveryInterval } from "@/components/market/discovery-interval";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export type FeedId = "trending" | "new" | "volume" | "gainers" | "activity";

export const FEEDS: { id: FeedId; label: string; hint: string }[] = [
  { id: "trending", label: "Trending", hint: "Turnover relative to liquidity" },
  { id: "new", label: "New pools", hint: "Newest live liquidity pools" },
  { id: "volume", label: "Volume", hint: "Highest 24h volume" },
  { id: "gainers", label: "Gainers", hint: "Largest gains in the current window" },
  { id: "activity", label: "Activity", hint: "Most transactions" },
];

interface PoolsResponse {
  pools: MarketPool[];
  stats: {
    totalPools: number;
    totalVolume24h: number;
    totalLiquidity: number;
    gainers: number;
    losers: number;
  };
  failures: { chain: string; name: string }[];
  partial: boolean;
  feed: FeedId;
  fetchedAt: string;
  source: string;
}

interface Preset {
  id: string;
  name: string;
  feed: FeedId;
  chains: string[];
  minLiquidity: string;
}

const PRESET_KEY = "clouds.market.presets.v1";
const MARKET_CHAINS = CHAINS.filter((chain) => chain.marketNetwork !== null && chain.status !== "coming_soon");

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    return raw ? (JSON.parse(raw) as Preset[]) : [];
  } catch {
    return [];
  }
}

export function PulseBoard() {
  const [feed, setFeed] = useState<FeedId>("trending");
  const [chains, setChains] = useState<string[]>([]);
  const [minLiquidity, setMinLiquidity] = useState("0");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [presets, setPresets] = useState<Preset[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [quickBuy, setQuickBuy] = useState("0.25");
  const [activePresetSlot, setActivePresetSlot] = useState<"P1" | "P2" | "P3">("P1");
  const [interval, setInterval] = useDiscoveryInterval();
  const mounted = useRef(false);

  useEffect(() => {
    setPresets(loadPresets());
    mounted.current = true;
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const chainParam = chains.length > 0 ? chains.join(",") : MARKET_CHAINS.map((c) => c.id).join(",");

  const query = useQuery({
    queryKey: ["pools", feed, chainParam, minLiquidity, debounced],
    queryFn: () =>
      api<PoolsResponse>(
        `/api/v1/market/pools?feed=${feed}&chains=${encodeURIComponent(chainParam)}&limit=120&minLiquidity=${minLiquidity}${
          debounced ? `&q=${encodeURIComponent(debounced)}` : ""
        }`,
      ),
    refetchInterval: 45_000,
  });

  const toggleChain = (id: string) => {
    setChains((current) =>
      current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
    );
  };

  const persist = (next: Preset[]) => {
    setPresets(next);
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(next));
    } catch {
      toast.error("Could not save presets in this browser.");
    }
  };

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    persist([...presets, { id: crypto.randomUUID(), name, feed, chains, minLiquidity }]);
    setPresetName("");
    setSaveOpen(false);
    toast.success("Filter preset saved");
  };

  const applyPreset = (id: string) => {
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setFeed(preset.feed);
    setChains(preset.chains);
    setMinLiquidity(preset.minLiquidity);
  };

  const updatedLabel = useMemo(() => {
    if (!query.dataUpdatedAt) return null;
    const seconds = Math.max(0, Math.round((Date.now() - query.dataUpdatedAt) / 1000));
    return seconds < 5 ? "just now" : `${seconds}s ago`;
  }, [query.dataUpdatedAt]);

  const error = query.error ? errorMessage(query.error) : null;

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-px" role="tablist" aria-label="Market feed">
            {FEEDS.map((item) => (
              <button
                key={item.id}
                role="tab"
                aria-selected={feed === item.id}
                title={item.hint}
                onClick={() => setFeed(item.id)}
                className={cn(
                  "focus-ring h-7 rounded px-2.5 text-[12px] transition-colors",
                  feed === item.id ? "bg-hover font-medium text-ink" : "text-ink-2 hover:bg-hover/60 hover:text-ink",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <IntervalPicker value={interval} onChange={setInterval} />
            <div className="flex h-7 items-center rounded-md border border-line bg-elevated px-1.5 text-[11px]">
              <span className="mr-1.5 text-ink-3">Quick Buy</span>
              <input
                type="text"
                inputMode="decimal"
                value={quickBuy}
                onChange={(event) => setQuickBuy(event.target.value)}
                className="num w-11 bg-transparent text-right text-ink outline-none"
                aria-label="Quick buy amount"
              />
              <div className="ml-1.5 flex items-center gap-0.5 border-l border-line pl-1.5">
                {(
                  [
                    { id: "P1", amount: "0.25" },
                    { id: "P2", amount: "0.5" },
                    { id: "P3", amount: "1" },
                  ] as const
                ).map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => {
                      setActivePresetSlot(slot.id);
                      setQuickBuy(slot.amount);
                    }}
                    className={cn(
                      "rounded px-1 py-0.5 text-[10px] font-medium transition-colors",
                      activePresetSlot === slot.id
                        ? "bg-brand text-white"
                        : "text-ink-3 hover:text-ink",
                    )}
                  >
                    {slot.id}
                  </button>
                ))}
              </div>
            </div>
            {presets.length > 0 ? (
              <Select onValueChange={applyPreset}>
                <SelectTrigger className="h-7 w-[136px] text-[11px]" aria-label="Apply filter preset">
                  <SelectValue placeholder="Presets" />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      <span className="flex items-center gap-2">
                        {preset.name}
                        <Trash2
                          className="h-3 w-3 text-ink-3"
                          onClick={(event) => {
                            event.stopPropagation();
                            persist(presets.filter((p) => p.id !== preset.id));
                          }}
                        />
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px]" onClick={() => setSaveOpen(true)}>
              <Star className="h-3 w-3" /> Save preset
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void query.refetch()}
              aria-label="Refresh market data"
              title="Refresh"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => setChains([])}
              className={cn(
                "focus-ring h-6 rounded border px-2 text-[11px] transition-colors",
                chains.length === 0
                  ? "border-brand/50 bg-brand-dim text-brand-bright"
                  : "border-line text-ink-2 hover:text-ink",
              )}
            >
              All chains
            </button>
            {MARKET_CHAINS.map((chain) => (
              <button
                key={chain.id}
                onClick={() => toggleChain(chain.id)}
                title={chain.status === "limited" ? `${chain.name} — limited support` : chain.name}
                className={cn(
                  "focus-ring h-6 rounded border px-2 text-[11px] transition-colors",
                  chains.includes(chain.id)
                    ? "border-brand/50 bg-brand-dim text-brand-bright"
                    : "border-line text-ink-2 hover:text-ink",
                )}
              >
                {chain.shortName}
                {chain.status === "limited" ? <span className="ml-1 text-[9px] text-warn">lim</span> : null}
              </button>
            ))}
          </div>

          <div className="relative ml-auto w-full max-w-[220px]">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Symbol, name, pool, address"
              className="h-7 pl-7 text-[12px]"
              aria-label="Filter pools"
            />
          </div>

          <Select value={minLiquidity} onValueChange={setMinLiquidity}>
            <SelectTrigger className="h-7 w-[132px] text-[11px]" aria-label="Minimum liquidity">
              <SlidersHorizontal className="mr-1 h-3 w-3" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Any liquidity</SelectItem>
              <SelectItem value="10000">≥ $10K</SelectItem>
              <SelectItem value="50000">≥ $50K</SelectItem>
              <SelectItem value="250000">≥ $250K</SelectItem>
              <SelectItem value="1000000">≥ $1M</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {query.data ? <PoolSummary pools={query.data.pools} /> : null}

        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-down/10 px-3 py-2 text-[12px] text-down">
            <span>{error}</span>
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}

        {query.data?.partial ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-warn/10 px-3 py-2 text-[11px] text-warn">
            <Badge variant="outline" className="border-warn/40 text-[10px] text-warn">Partial feed</Badge>
            <span>
              {query.data.failures.map((failure) => failure.name).join(", ")} did not respond (rate limit or outage).
              Rows from {query.data.failures.length === 1 ? "the other chain" : "other chains"} are shown.
            </span>
          </div>
        ) : null}

        <MarketTable pools={query.data?.pools ?? []} loading={query.isLoading} quickBuyAmount={quickBuy} interval={interval} />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-[11px] text-ink-3">
          <span>
            {query.data?.source ?? "GeckoTerminal + DexScreener"} · {FEEDS.find((f) => f.id === feed)?.hint}
          </span>
          <span suppressHydrationWarning>
            {query.data ? `${query.data.pools.length} live pools` : "Loading live pools"} · Updated {updatedLabel ?? "…"}
            {query.data?.partial ? " · partial" : ""}
          </span>
        </div>
      </div>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save filter preset</DialogTitle>
            <DialogDescription>
              Presets are stored in this browser. They keep the current feed, chains, and liquidity filter.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="preset-name">Preset name</Label>
            <Input
              id="preset-name"
              value={presetName}
              maxLength={40}
              onChange={(event) => setPresetName(event.target.value)}
              placeholder="Solana momentum"
              onKeyDown={(event) => {
                if (event.key === "Enter") savePreset();
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button onClick={savePreset} disabled={!presetName.trim()}>Save preset</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
