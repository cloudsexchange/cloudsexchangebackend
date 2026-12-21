import { cached } from "@/lib/cache";
import { fetchJson } from "@/lib/http";

/**
 * pump.fun coin metadata resolver.
 *
 * Almost every new launch on the terminal is a pump.fun mint. Before
 * DexScreener/Birdeye index a bonding-curve token, the only authoritative
 * source for its name, symbol and logo is pump.fun's own record plus the
 * IPFS metadata JSON it points to. This module resolves that chain:
 *
 *   mint -> frontend-api coin record -> metadata `uri` -> JSON -> image
 *
 * Both hops are public and keyless; results are cached so a busy feed costs
 * one upstream call per token per TTL window. Everything is best-effort —
 * a dead gateway or malformed URI yields nulls, never an exception.
 */

const COIN_API = "https://frontend-api-v3.pump.fun/coins";
const FETCH_TIMEOUT_MS = 8_000;

export interface PumpFunMeta {
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  description: string | null;
  twitter: string | null;
  telegram: string | null;
  website: string | null;
  createdAt: string | null;
}

interface PumpFunCoinRecord {
  name?: unknown;
  symbol?: unknown;
  uri?: unknown;
  description?: unknown;
  twitter?: unknown;
  telegram?: unknown;
  website?: unknown;
  created_timestamp?: unknown;
  complete?: unknown;
}

interface PumpFunTokenMetadata {
  name?: unknown;
  symbol?: unknown;
  image?: unknown;
  description?: unknown;
  external_url?: unknown;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Turn an ipfs:// / ar:// / https URI into a fetchable https URL. IPFS gets
 * two gateway fallbacks (ipfs.io then dweb.link) because either can be slow
 * or blocked; the caller tries them in order.
 */
function uriCandidates(uri: string | null): string[] {
  if (!uri) return [];
  const trimmed = uri.trim();
  if (!trimmed || /\s/.test(trimmed)) return [];
  if (trimmed.startsWith("ipfs://")) {
    const cid = trimmed.slice(7).replace(/^ipfs\//, "").replace(/^\/+/, "");
    return cid
      ? [`https://ipfs.io/ipfs/${cid}`, `https://dweb.link/ipfs/${cid}`]
      : [];
  }
  if (trimmed.startsWith("ar://")) {
    const id = trimmed.slice(5).replace(/^\/+/, "");
    return id ? [`https://arweave.net/${id}`] : [];
  }
  return /^https?:\/\//i.test(trimmed) ? [trimmed] : [];
}

async function fetchJsonAny(url: string): Promise<unknown | null> {
  try {
    return await fetchJson<unknown>(url, { timeoutMs: FETCH_TIMEOUT_MS, retries: 0 });
  } catch {
    return null;
  }
}

async function fetchFirstJson(urls: string[]): Promise<unknown | null> {
  for (const url of urls) {
    const value = await fetchJsonAny(url);
    if (value != null && typeof value === "object") return value;
  }
  return null;
}

/**
 * Resolve pump.fun identity metadata for a Solana mint. Returns null when the
 * mint is not a pump.fun coin or nothing resolves — callers treat null as
 * "no data", never as an error.
 */
export async function pumpFunCoinMeta(mint: string): Promise<PumpFunMeta | null> {
  if (typeof mint !== "string" || mint.length < 32 || mint.length > 64) return null;
  try {
    const result = await cached(
      `pumpfun:meta:${mint}`,
      600,
      async () => {
        const coin = (await fetchJsonAny(`${COIN_API}/${mint}`)) as PumpFunCoinRecord | null;
        if (!coin || typeof coin !== "object") return null;

        // The coin record's `uri` points at the token's Metaplex-style
        // metadata JSON, which carries the canonical name/symbol/image.
        let metaName = str(coin.name);
        let metaSymbol = str(coin.symbol);
        let imageUrl: string | null = null;
        const metaJson = (await fetchFirstJson(uriCandidates(str(coin.uri)))) as
          | PumpFunTokenMetadata
          | null;
        if (metaJson && typeof metaJson === "object") {
          metaName = metaName ?? str(metaJson.name);
          metaSymbol = metaSymbol ?? str(metaJson.symbol);
          imageUrl = str(metaJson.image);
        }

        const out: PumpFunMeta = {
          name: metaName,
          symbol: metaSymbol,
          // Normalize ipfs/ar schemes to a loadable https URL for <img>.
          imageUrl: imageUrl ? (uriCandidates(imageUrl)[0] ?? null) : null,
          description: str(coin.description) ?? str(metaJson?.description),
          twitter: str(coin.twitter),
          telegram: str(coin.telegram),
          website: str(coin.website) ?? str(metaJson?.external_url),
          createdAt:
            typeof coin.created_timestamp === "number" && Number.isFinite(coin.created_timestamp)
              ? new Date(coin.created_timestamp).toISOString()
              : null,
        };
        // A record with no usable fields is not worth caching as a hit.
        if (!out.name && !out.symbol && !out.imageUrl) return null;
        return out;
      },
      1800,
    );
    return result.value;
  } catch {
    return null;
  }
}
