/**
 * Shared Mobula.io enrichment contract.
 *
 * Mobula is a supplementary, background-only provider: it must never sit on
 * the frontend or trading hot path. Both the Vercel app (enqueue side) and the
 * Railway solana-indexer (processor side) share these pure helpers so job
 * scoring and chain mapping stay identical.
 */

/** Our chain id -> Mobula `blockchain` identifier. Unsupported chains return null. */
export const MOBULA_CHAINS: Record<string, string> = {
  solana: "solana",
  ethereum: "evm:1",
  base: "evm:8453",
  bsc: "evm:56",
  arbitrum: "evm:42161",
  polygon: "evm:137",
  optimism: "evm:10",
  avalanche: "evm:43114",
  linea: "evm:59144",
  mantle: "evm:5000",
  scroll: "evm:534352",
  unichain: "evm:130",
  sonic: "evm:146",
  berachain: "evm:80094",
};

export function mobulaBlockchain(chain: string): string | null {
  return MOBULA_CHAINS[chain] ?? null;
}

export type MobulaJobKind = "meta" | "price";

/**
 * Job priorities (higher runs sooner):
 *  4 - token detail page requested while metadata was incomplete (user interest)
 *  3 - discovery enrichment found missing name/symbol/logo
 *  2 - stale metadata refresh sweep
 *  1 - indexer discovery backfill (lowest, expires first under budget pressure)
 */
export const MOBULA_PRIORITY = { userView: 4, missingMeta: 3, stale: 2, discovery: 1 } as const;

export interface MobulaJob {
  v: 1;
  kind: MobulaJobKind;
  chain: string;
  address: string;
  priority: number;
  enqueuedAt: number;
  attempts: number;
  /** Epoch ms before which the job must not run (retry backoff). */
  notBefore?: number;
}

export const MOBULA_QUEUE_KEY = "clouds:mobula:queue";
export const MOBULA_RETRY_KEY = "clouds:mobula:retry";
export const MOBULA_STATS_KEY = "clouds:mobula:stats";
export const MOBULA_SLOT_KEY = "clouds:mobula:ratelimit:slot";
/**
 * Batch price queue: members are `{kind:"price",chain,address}` jobs drained
 * by the worker into single POST /api/2/token/price calls (up to 500 items).
 * Results land on `mobula:price:{chain}:{address}` for the web merge path.
 */
export const MOBULA_PRICE_QUEUE_KEY = "clouds:mobula:prices";
/** Per-token price snapshot written by the worker; short TTL, constantly refreshed. */
export function mobulaPriceKey(chain: string, address: string): string {
  return `mobula:price:${chain}:${mobulaAddressKey(chain, address)}`;
}

/** Price snapshot consumed by the web enrich/merge path. */
export interface MobulaPriceRecord {
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  /** ISO timestamp of the Mobula price observation. */
  at: string;
}

/** Canonical address form per chain: EVM lowercases, Solana base58 is case-sensitive. */
export function mobulaAddressKey(chain: string, address: string): string {
  return MOBULA_CHAINS[chain] === "solana" ? address : address.toLowerCase();
}

/** Redis key prefixes shared by producer (web) and consumer (indexer). */
export function mobulaSeenKey(kind: MobulaJobKind, chain: string, address: string): string {
  return `clouds:mobula:seen:${kind}:${chain}:${mobulaAddressKey(chain, address)}`;
}
export function mobulaDoneKey(kind: MobulaJobKind, chain: string, address: string): string {
  return `clouds:mobula:done:${kind}:${chain}:${mobulaAddressKey(chain, address)}`;
}
export function mobulaLockKey(kind: MobulaJobKind, chain: string, address: string): string {
  return `clouds:mobula:lock:${kind}:${chain}:${mobulaAddressKey(chain, address)}`;
}
export function mobulaMetaKey(chain: string, address: string): string {
  return `mobula:meta:${chain}:${mobulaAddressKey(chain, address)}`;
}
export function mobulaDayKey(now = Date.now()): string {
  const d = new Date(now);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  // `v2`: the v1 counter was incremented per scheduler tick instead of per HTTP
  // request, so it inflated to thousands and locked enrichment out for the rest
  // of the day. The version bump retires those inflated counters.
  return `clouds:mobula:day:v2:${ymd}`;
}

/**
 * ZSET score: priority dominates, then newest-first within a priority.
 *
 * Newest-first matters because the daily credit budget is tiny next to the
 * discovery rate: the launches a user can actually see must be enriched before
 * yesterday's backlog, which would otherwise expire unprocessed anyway.
 * Safe for epoch-ms timestamps (~1.7e12) since doubles stay exact to 2^53.
 */
export function mobulaScore(priority: number, enqueuedAt: number): number {
  const clampedPriority = Math.max(0, Math.min(9, Math.floor(priority)));
  return clampedPriority * 1e15 + enqueuedAt;
}

/** TTL for a completed-enrichment marker, by outcome. */
export function mobulaDoneTtlSeconds(outcome: "ok" | "missing" | "error"): number {
  if (outcome === "ok") return 7 * 24 * 3600; // metadata is stable; recheck weekly
  if (outcome === "missing") return 3600; // token may not be indexed yet; retry later
  return 1800; // transient failure; retry sooner
}

/** Normalized metadata produced from Mobula `/api/2/token/details` (1 credit). */
export interface MobulaTokenMeta {
  provider: "mobula";
  chain: string;
  address: string;
  blockchain: string;
  name: string | null;
  symbol: string | null;
  description: string | null;
  logo: string | null;
  decimals: number | null;
  createdAt: string | null;
  launchpad: string | null;
  website: string | null;
  twitter: string | null;
  telegram: string | null;
  socials: Record<string, string>;
  holdersCount: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  athUsd: number | null;
  atlUsd: number | null;
  poolAddress: string | null;
  /** Supplementary flags from the embedded `security` object; absent fields mean "unknown", never "safe". */
  security: Record<string, unknown> | null;
  fetchedAt: string;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}
function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Normalize a Mobula `GET /api/2/token/details` response (`{data: {...}}`).
 * Returns null when the payload has no usable token identity — callers treat
 * that as "not found / not indexed" rather than an error.
 */
export function normalizeMobulaTokenDetails(
  chain: string,
  address: string,
  payload: unknown,
): MobulaTokenMeta | null {
  const root = obj(payload);
  const data = obj(root?.data) ?? obj(root);
  if (!data) return null;
  const name = str(data.name);
  const symbol = str(data.symbol);
  const contract = str(data.address) ?? str(data.contractAddress) ?? str(data.mintAddress) ?? address;
  if (!name && !symbol && !str(data.logo)) return null;

  const socialsRaw = obj(data.socials);
  const socials: Record<string, string> = {};
  if (socialsRaw) {
    for (const [k, v] of Object.entries(socialsRaw)) {
      const s = str(v);
      if (s) socials[k] = s;
    }
  }
  const exchange = obj(data.exchange);
  const security = obj(data.security);

  return {
    provider: "mobula",
    chain,
    address: contract,
    blockchain: str(data.blockchain) ?? mobulaBlockchain(chain) ?? chain,
    name,
    symbol,
    description: str(data.description),
    logo: str(data.logo) ?? str(data.icon) ?? str(data.image),
    decimals: num(data.decimals),
    createdAt: str(data.createdAt) ?? str(data.deployedAt),
    launchpad: str(data.source) ?? str(exchange?.name),
    website: socials.website ?? socials.uri ?? str(data.website),
    twitter: socials.twitter ?? str(data.twitter),
    telegram: socials.telegram ?? str(data.telegram),
    socials,
    holdersCount: num(data.holdersCount),
    marketCapUsd: num(data.marketCapUSD) ?? num(data.marketCapUsd),
    fdvUsd: num(data.marketCapDilutedUSD) ?? num(data.fdvUsd),
    liquidityUsd: num(data.liquidityUSD) ?? num(data.liquidityUsd),
    athUsd: num(data.athUSD) ?? num(data.athUsd),
    atlUsd: num(data.atlUSD) ?? num(data.atlUsd),
    poolAddress: str(data.poolAddress),
    security: security ? (security as Record<string, unknown>) : null,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Normalize one item of a Mobula `POST /api/2/token/price` response.
 * The `payload` array is positional to the request `items`, but each item also
 * echoes `address`/`chainId`, so callers should match by address when possible
 * and fall back to index. Returns null when the item carries an `error` or no
 * usable price — a missing price is data, not a failure.
 */
export function normalizeMobulaPriceItem(item: unknown): MobulaPriceRecord | null {
  const data = obj(item);
  if (!data) return null;
  if (str(data.error)) return null;
  const priceUsd = num(data.priceUSD) ?? num(data.priceUsd) ?? num(data.price);
  const marketCapUsd = num(data.marketCapUSD) ?? num(data.marketCapUsd);
  const fdvUsd = num(data.marketCapDilutedUSD) ?? num(data.fdvUsd);
  const liquidityUsd = num(data.liquidityUSD) ?? num(data.liquidityUsd);
  if (priceUsd == null && marketCapUsd == null && liquidityUsd == null) return null;
  return { priceUsd, marketCapUsd, fdvUsd, liquidityUsd, at: new Date().toISOString() };
}

/** Extract the item array from a Mobula batch-price response body. */
export function mobulaPriceItems(payload: unknown): unknown[] {
  const root = obj(payload);
  const list = root?.payload ?? root?.data ?? root?.items;
  return Array.isArray(list) ? list : [];
}

/** Retry classification for the worker loop. */
export type MobulaErrorKind = "ratelimit" | "server" | "network" | "client" | "invalid";

export function classifyMobulaHttp(status: number): MobulaErrorKind {
  if (status === 429) return "ratelimit";
  if (status >= 500) return "server";
  if (status === 404 || status === 400) return "client";
  if (status >= 400) return "client";
  return "invalid";
}

/** Exponential backoff with jitter, capped. `attempt` is 1-based. */
export function mobulaBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(5 * 60_000, 1000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.5 + random() * 0.5));
}
