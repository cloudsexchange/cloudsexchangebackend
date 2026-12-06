import type { MarketPool } from "./types";
import type { LiveToken } from "./live";

/**
 * Discovery interval selector. Each interval maps onto the *real* provider
 * windows where they exist; windows the providers do not supply (1m
 * everything, 30m volume/txns) are filled from observed on-chain trades in
 * the live buffer — never fabricated.
 */
export type DiscoveryInterval = "1m" | "5m" | "30m" | "1h" | "24h";

export const DISCOVERY_INTERVALS: { id: DiscoveryInterval; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "30m", label: "30m" },
  { id: "1h", label: "1h" },
  { id: "24h", label: "24h" },
];

export const INTERVAL_STORAGE_KEY = "clouds.discovery.interval.v1";

/** Stats derived from the live trade buffer for windows providers lack. */
export interface IntervalStat {
  /** % move across priced trades observed inside the window (null if <2). */
  changePct: number | null;
  volumeUsd: number | null;
  buys: number;
  sells: number;
  trades: number;
  /** True when the per-token trade buffer was full — counts are lower bounds. */
  partial: boolean;
}

export type IntervalStats = Partial<Record<DiscoveryInterval, IntervalStat>>;

/* Provider window keys that exactly match a discovery interval. Windows not
 * listed here have no provider equivalent and resolve to live stats only. */
const POOL_CHANGE_WINDOW: Partial<Record<DiscoveryInterval, keyof MarketPool["change"]>> = {
  "5m": "m5",
  "30m": "m30",
  "1h": "h1",
  "24h": "h24",
};
const POOL_VOLUME_WINDOW: Partial<Record<DiscoveryInterval, keyof MarketPool["volume"]>> = {
  "5m": "m5",
  "1h": "h1",
  "24h": "h24",
};
const POOL_TXNS_WINDOW: Partial<Record<DiscoveryInterval, keyof MarketPool["txns"]>> = {
  "5m": "m5",
  "1h": "h1",
  "24h": "h24",
};

export function poolChange(pool: MarketPool, interval: DiscoveryInterval, liveStats?: IntervalStats): number | null {
  const key = POOL_CHANGE_WINDOW[interval];
  return (key ? pool.change[key] : null) ?? liveStats?.[interval]?.changePct ?? pool.intervals?.[interval]?.changePct ?? null;
}

export function poolVolume(pool: MarketPool, interval: DiscoveryInterval, liveStats?: IntervalStats): number | null {
  const key = POOL_VOLUME_WINDOW[interval];
  return (key ? pool.volume[key] : null) ?? liveStats?.[interval]?.volumeUsd ?? pool.intervals?.[interval]?.volumeUsd ?? null;
}

export function poolTxns(pool: MarketPool, interval: DiscoveryInterval, liveStats?: IntervalStats): { buys: number; sells: number } | null {
  const key = POOL_TXNS_WINDOW[interval];
  if (key) return pool.txns[key];
  const stat = liveStats?.[interval] ?? pool.intervals?.[interval];
  return stat ? { buys: stat.buys, sells: stat.sells } : null;
}

const LIVE_CHANGE_WINDOW: Partial<Record<DiscoveryInterval, keyof LiveToken["change"]>> = {
  "5m": "m5",
  "30m": "m30",
  "1h": "h1",
  "24h": "h24",
};
const LIVE_VOLUME_WINDOW: Partial<Record<DiscoveryInterval, keyof LiveToken["volume"]>> = {
  "5m": "m5",
  "1h": "h1",
  "24h": "h24",
};
const LIVE_TXNS_WINDOW: Partial<Record<DiscoveryInterval, keyof LiveToken["txns"]>> = {
  "5m": "m5",
  "1h": "h1",
  "24h": "h24",
};

export function liveChange(token: LiveToken, interval: DiscoveryInterval): number | null {
  const key = LIVE_CHANGE_WINDOW[interval];
  return (key ? token.change[key] : null) ?? token.intervals?.[interval]?.changePct ?? null;
}

export function liveVolume(token: LiveToken, interval: DiscoveryInterval): number | null {
  const key = LIVE_VOLUME_WINDOW[interval];
  return (key ? token.volume[key] : null) ?? token.intervals?.[interval]?.volumeUsd ?? null;
}

export function liveTxns(token: LiveToken, interval: DiscoveryInterval): { buys: number; sells: number } | null {
  const key = LIVE_TXNS_WINDOW[interval];
  if (key) return token.txns[key];
  const stat = token.intervals?.[interval];
  return stat ? { buys: stat.buys, sells: stat.sells } : null;
}
