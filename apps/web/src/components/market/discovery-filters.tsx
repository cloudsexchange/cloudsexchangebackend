"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api } from "@/lib/client";
import type { MarketPool } from "@/lib/market/types";
import type { LiveToken } from "@/lib/market/live";
import {
  liveChange,
  liveTxns,
  liveVolume,
  poolChange,
  poolTxns,
  poolVolume,
  type DiscoveryInterval,
} from "@/lib/market/intervals";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface DiscoveryFilters {
  minMc: string;
  maxMc: string;
  minLiq: string;
  maxLiq: string;
  minVol: string;
  maxVol: string;
  minTxns: string;
  minBuys: string;
  minSells: string;
  minRiskScore: string;
  maxRiskScore: string;
  minChange: string;
  maxChange: string;
  age: "all" | "5m" | "1h" | "6h" | "24h" | "older";
  minHolders: string;
  chains: string[];
  dexes: string[];
  hideRisky: boolean;
  watchlistOnly: boolean;
}

export const EMPTY_FILTERS: DiscoveryFilters = {
  minMc: "",
  maxMc: "",
  minLiq: "",
  maxLiq: "",
  minVol: "",
  maxVol: "",
  minTxns: "",
  minBuys: "",
  minSells: "",
  minRiskScore: "",
  maxRiskScore: "",
  minChange: "",
  maxChange: "",
  age: "all",
  minHolders: "",
  chains: [],
  dexes: [],
  hideRisky: false,
  watchlistOnly: false,
};

const FILTERS_KEY = "clouds.discovery.filters.v1";

export function loadDiscoveryFilters(): DiscoveryFilters {
  if (typeof window === "undefined") return EMPTY_FILTERS;
  try {
    const raw = window.localStorage.getItem(FILTERS_KEY);
    if (!raw) return EMPTY_FILTERS;
    const parsed = JSON.parse(raw) as Partial<DiscoveryFilters>;
    return { ...EMPTY_FILTERS, ...parsed, chains: parsed.chains ?? [], dexes: parsed.dexes ?? [] };
  } catch {
    return EMPTY_FILTERS;
  }
}

export function useDiscoveryFilters(): [DiscoveryFilters, (next: DiscoveryFilters) => void] {
  const [filters, setFilters] = useState<DiscoveryFilters>(EMPTY_FILTERS);
  useEffect(() => {
    setFilters(loadDiscoveryFilters());
  }, []);
  const update = useCallback((next: DiscoveryFilters) => {
    setFilters(next);
    try {
      window.localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
  }, []);
  return [filters, update];
}

export function activeFilterCount(f: DiscoveryFilters): number {
  let count = 0;
  if (f.minMc || f.maxMc) count += 1;
  if (f.minLiq || f.maxLiq) count += 1;
  if (f.minVol || f.maxVol) count += 1;
  if (f.minTxns) count += 1;
  if (f.minBuys || f.minSells) count += 1;
  if (f.minRiskScore || f.maxRiskScore) count += 1;
  if (f.minChange || f.maxChange) count += 1;
  if (f.age !== "all") count += 1;
  if (f.minHolders) count += 1;
  if (f.chains.length > 0) count += 1;
  if (f.dexes.length > 0) count += 1;
  if (f.hideRisky) count += 1;
  if (f.watchlistOnly) count += 1;
  return count;
}

interface WatchlistResponse {
  watches: { chain: string; tokenAddress: string }[];
}

/** Set of "chain:address" (lowercased) keys for the signed-in user's watchlist. */
export function useWatchlistKeys(): Set<string> {
  const query = useQuery({
    queryKey: ["watchlist-keys"],
    queryFn: () => api<WatchlistResponse>("/api/v1/watchlist"),
    staleTime: 60_000,
    retry: false,
  });
  const watches = query.data?.watches;
  return useMemo(
    () => new Set((watches ?? []).map((w) => `${w.chain}:${w.tokenAddress.toLowerCase()}`)),
    [watches],
  );
}

const num = (v: string) => {
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) ? n : null;
};

const RISKY_LEVELS = new Set(["elevated", "high", "critical"]);
const AGE_MS: Record<Exclude<DiscoveryFilters["age"], "all" | "older">, number> = {
  "5m": 5 * 60_000,
  "1h": 3_600_000,
  "6h": 6 * 3_600_000,
  "24h": 24 * 3_600_000,
};

function agePasses(createdAt: string | null, age: DiscoveryFilters["age"], now: number): boolean {
  if (age === "all") return true;
  if (!createdAt) return false;
  const ms = now - new Date(createdAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return false;
  if (age === "older") return ms > AGE_MS["24h"];
  return ms <= AGE_MS[age];
}

function rangePasses(value: number | null | undefined, min: string, max: string): boolean {
  const lo = num(min);
  const hi = num(max);
  if (lo == null && hi == null) return true;
  if (value == null || !Number.isFinite(value)) return false;
  if (lo != null && value < lo) return false;
  if (hi != null && value > hi) return false;
  return true;
}

export interface PoolFilterContext {
  interval: DiscoveryInterval;
  holders?: (pool: MarketPool) => number | null;
  securityLevel?: (pool: MarketPool) => string | null;
  securityScore?: (pool: MarketPool) => number | null;
  /** Required when a buys/sells filter is active. */
  txns?: (pool: MarketPool) => { buys: number; sells: number } | null;
  watchlisted?: Set<string>;
  now?: number;
}

function buysSellsPasses(
  txns: { buys: number; sells: number } | null,
  f: DiscoveryFilters,
): boolean {
  const minBuys = num(f.minBuys);
  const minSells = num(f.minSells);
  if (minBuys == null && minSells == null) return true;
  if (txns == null) return false;
  if (minBuys != null && txns.buys < minBuys) return false;
  if (minSells != null && txns.sells < minSells) return false;
  return true;
}

function riskScorePasses(
  score: number | null | undefined,
  f: DiscoveryFilters,
): boolean {
  const lo = num(f.minRiskScore);
  const hi = num(f.maxRiskScore);
  if (lo == null && hi == null) return true;
  if (score == null || !Number.isFinite(score)) return false;
  if (lo != null && score < lo) return false;
  if (hi != null && score > hi) return false;
  return true;
}

export function poolPassesFilters(pool: MarketPool, f: DiscoveryFilters, ctx: PoolFilterContext): boolean {
  if (f.watchlistOnly && !ctx.watchlisted?.has(`${pool.chain}:${pool.baseToken.address.toLowerCase()}`)) return false;
  if (f.chains.length > 0 && !f.chains.includes(pool.chain)) return false;
  if (f.dexes.length > 0 && !f.dexes.includes((pool.dex ?? "").toLowerCase())) return false;
  if (!rangePasses(pool.marketCapUsd, f.minMc, f.maxMc)) return false;
  if (!rangePasses(pool.liquidityUsd, f.minLiq, f.maxLiq)) return false;
  if (!rangePasses(poolVolume(pool, ctx.interval), f.minVol, f.maxVol)) return false;
  const txns = poolTxns(pool, ctx.interval);
  const minTxns = num(f.minTxns);
  if (minTxns != null && (txns == null || txns.buys + txns.sells < minTxns)) return false;
  if (!buysSellsPasses(ctx.txns ? ctx.txns(pool) : txns, f)) return false;
  if (!rangePasses(poolChange(pool, ctx.interval), f.minChange, f.maxChange)) return false;
  if (!agePasses(pool.createdAt, f.age, ctx.now ?? Date.now())) return false;
  const minHolders = num(f.minHolders);
  if (minHolders != null) {
    const holders = ctx.holders?.(pool) ?? null;
    if (holders == null || holders < minHolders) return false;
  }
  if (!riskScorePasses(ctx.securityScore?.(pool) ?? null, f)) return false;
  if (f.hideRisky) {
    const level = ctx.securityLevel?.(pool);
    if (level != null && RISKY_LEVELS.has(level.toLowerCase())) return false;
  }
  return true;
}

export interface LiveFilterContext {
  interval: DiscoveryInterval;
  watchlisted?: Set<string>;
  securityScore?: (token: LiveToken) => number | null;
  now?: number;
}

export function livePassesFilters(token: LiveToken, f: DiscoveryFilters, ctx: LiveFilterContext): boolean {
  if (f.watchlistOnly && !ctx.watchlisted?.has(`${token.chain}:${token.tokenAddress.toLowerCase()}`)) return false;
  if (f.chains.length > 0 && !f.chains.includes(token.chain)) return false;
  if (f.dexes.length > 0 && !f.dexes.includes((token.dex ?? "").toLowerCase())) return false;
  if (!rangePasses(token.marketCapUsd, f.minMc, f.maxMc)) return false;
  if (!rangePasses(token.liquidityUsd, f.minLiq, f.maxLiq)) return false;
  if (!rangePasses(liveVolume(token, ctx.interval), f.minVol, f.maxVol)) return false;
  const txns = liveTxns(token, ctx.interval);
  const minTxns = num(f.minTxns);
  if (minTxns != null && (txns == null || txns.buys + txns.sells < minTxns)) return false;
  if (!buysSellsPasses(txns, f)) return false;
  if (!rangePasses(liveChange(token, ctx.interval), f.minChange, f.maxChange)) return false;
  if (!agePasses(token.createdAt ?? token.discoveredAt, f.age, ctx.now ?? Date.now())) return false;
  const minHolders = num(f.minHolders);
  if (minHolders != null && (token.holders == null || token.holders < minHolders)) return false;
  if (!riskScorePasses(ctx.securityScore?.(token) ?? null, f)) return false;
  // Live tokens carry no security report — hideRisky cannot be evaluated and
  // therefore does not exclude them.
  return true;
}

function RangeInputs({
  label,
  min,
  max,
  onMin,
  onMax,
  prefix = "$",
}: {
  label: string;
  min: string;
  max: string;
  onMin: (v: string) => void;
  onMax: (v: string) => void;
  prefix?: string;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-[10px] uppercase tracking-wide text-ink-3">{label}</Label>
      <div className="flex items-center gap-1">
        <span className="text-[10px] text-ink-3">{prefix}</span>
        <Input value={min} onChange={(e) => onMin(e.target.value)} inputMode="decimal" placeholder="min" className="h-7 w-full text-[11px]" />
        <span className="text-[10px] text-ink-3">–</span>
        <Input value={max} onChange={(e) => onMax(e.target.value)} inputMode="decimal" placeholder="max" className="h-7 w-full text-[11px]" />
      </div>
    </div>
  );
}

export function FilterPopover({
  filters,
  onChange,
  chainOptions,
  dexOptions,
  watchlistCount,
}: {
  filters: DiscoveryFilters;
  onChange: (next: DiscoveryFilters) => void;
  chainOptions: { id: string; label: string }[];
  dexOptions: string[];
  watchlistCount: number;
}) {
  const set = <K extends keyof DiscoveryFilters>(key: K, value: DiscoveryFilters[K]) =>
    onChange({ ...filters, [key]: value });
  const active = activeFilterCount(filters);

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "focus-ring relative inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors",
            active > 0
              ? "border-brand/50 bg-brand-dim text-brand-bright"
              : "border-line bg-elevated text-ink-2 hover:text-ink",
          )}
          aria-label="Discovery filters"
        >
          <SlidersHorizontal className="h-3 w-3" />
          Filters
          {active > 0 ? (
            <span className="num grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-semibold text-white">
              {active}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[380px] space-y-3 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-ink">Filters</span>
          <button
            type="button"
            className="text-[11px] text-brand-bright hover:underline"
            onClick={() => onChange(EMPTY_FILTERS)}
            disabled={active === 0}
          >
            Reset all
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <RangeInputs label="Market cap" min={filters.minMc} max={filters.maxMc} onMin={(v) => set("minMc", v)} onMax={(v) => set("maxMc", v)} />
          <RangeInputs label="Liquidity" min={filters.minLiq} max={filters.maxLiq} onMin={(v) => set("minLiq", v)} onMax={(v) => set("maxLiq", v)} />
          <RangeInputs label="Volume" min={filters.minVol} max={filters.maxVol} onMin={(v) => set("minVol", v)} onMax={(v) => set("maxVol", v)} />
          <RangeInputs label="Holders" min={filters.minHolders} max="" onMin={(v) => set("minHolders", v)} onMax={() => undefined} prefix="≥" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Min txns</Label>
            <Input value={filters.minTxns} onChange={(e) => set("minTxns", e.target.value)} inputMode="numeric" placeholder="any" className="h-7 text-[11px]" />
          </div>
          <div className="grid grid-cols-2 gap-1">
            <div className="space-y-1">
              <Label className="text-[10px] uppercase tracking-wide text-ink-3">Min buys</Label>
              <Input value={filters.minBuys} onChange={(e) => set("minBuys", e.target.value)} inputMode="numeric" placeholder="any" className="h-7 text-[11px]" />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] uppercase tracking-wide text-ink-3">Min sells</Label>
              <Input value={filters.minSells} onChange={(e) => set("minSells", e.target.value)} inputMode="numeric" placeholder="any" className="h-7 text-[11px]" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Risk score (0–100)</Label>
            <div className="flex items-center gap-1">
              <Input value={filters.minRiskScore} onChange={(e) => set("minRiskScore", e.target.value)} inputMode="numeric" placeholder="min" className="h-7 text-[11px]" />
              <span className="text-[10px] text-ink-3">–</span>
              <Input value={filters.maxRiskScore} onChange={(e) => set("maxRiskScore", e.target.value)} inputMode="numeric" placeholder="max" className="h-7 text-[11px]" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Token age</Label>
            <select
              value={filters.age}
              onChange={(e) => set("age", e.target.value as DiscoveryFilters["age"])}
              className="focus-ring h-7 w-full rounded-md border border-line bg-elevated px-2 text-[11px] text-ink outline-none"
            >
              <option value="all">Any age</option>
              <option value="5m">Under 5 minutes</option>
              <option value="1h">Under 1 hour</option>
              <option value="6h">Under 6 hours</option>
              <option value="24h">Under 24 hours</option>
              <option value="older">Older than 24h</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Min change %</Label>
            <Input value={filters.minChange} onChange={(e) => set("minChange", e.target.value)} inputMode="decimal" placeholder="any" className="h-7 text-[11px]" />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Max change %</Label>
            <Input value={filters.maxChange} onChange={(e) => set("maxChange", e.target.value)} inputMode="decimal" placeholder="any" className="h-7 text-[11px]" />
          </div>
        </div>

        {chainOptions.length > 0 ? (
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">Chains</Label>
            <div className="flex flex-wrap gap-1">
              {chainOptions.map((chain) => (
                <button
                  key={chain.id}
                  type="button"
                  onClick={() => set("chains", toggleIn(filters.chains, chain.id))}
                  className={cn(
                    "focus-ring h-6 rounded border px-2 text-[10px] transition-colors",
                    filters.chains.includes(chain.id)
                      ? "border-brand/50 bg-brand-dim text-brand-bright"
                      : "border-line text-ink-3 hover:text-ink",
                  )}
                >
                  {chain.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {dexOptions.length > 0 ? (
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-ink-3">DEX</Label>
            <div className="flex flex-wrap gap-1">
              {dexOptions.slice(0, 12).map((dex) => (
                <button
                  key={dex}
                  type="button"
                  onClick={() => set("dexes", toggleIn(filters.dexes, dex))}
                  className={cn(
                    "focus-ring h-6 rounded border px-2 text-[10px] transition-colors",
                    filters.dexes.includes(dex)
                      ? "border-brand/50 bg-brand-dim text-brand-bright"
                      : "border-line text-ink-3 hover:text-ink",
                  )}
                >
                  {dex}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5 border-t border-line pt-2">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-ink-2">
            <input
              type="checkbox"
              checked={filters.hideRisky}
              onChange={(e) => set("hideRisky", e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--brand)]"
            />
            Hide tokens flagged risky
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-ink-2">
            <input
              type="checkbox"
              checked={filters.watchlistOnly}
              onChange={(e) => set("watchlistOnly", e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--brand)]"
            />
            Watchlist only{watchlistCount > 0 ? ` (${watchlistCount})` : ""}
          </label>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const FILTER_CHAIN_OPTIONS = CHAINS.filter(
  (chain) => chain.marketNetwork !== null && chain.status !== "coming_soon",
).map((chain) => ({ id: chain.id, label: chain.shortName }));

/**
 * Standalone filters trigger used by the Trade sidebar. Shares the same
 * stored filter state and popover as Discover/Trenches.
 */
export function DiscoveryFiltersButton({
  filters,
  onChange,
}: {
  filters: DiscoveryFilters;
  onChange: (next: DiscoveryFilters) => void;
}) {
  const watchlistKeys = useWatchlistKeys();
  return (
    <FilterPopover
      filters={filters}
      onChange={onChange}
      chainOptions={FILTER_CHAIN_OPTIONS}
      dexOptions={[]}
      watchlistCount={watchlistKeys.size}
    />
  );
}
