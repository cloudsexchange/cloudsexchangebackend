import { getAddress } from "viem";

/**
 * Chain slugs for the two keyless, public logo sources we can rely on:
 *
 * - DexScreener's CDN mirrors the artwork attached to indexed pairs.
 * - Trust Wallet's assets repository holds verified project logos.
 *
 * Neither covers every memecoin, so the avatar always ends at monogram
 * initials. These are real logo stores, never generated or invented artwork.
 */
const DEXSCREENER_SLUG: Record<string, string> = {
  ethereum: "ethereum",
  solana: "solana",
  bsc: "bsc",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  base: "base",
  avalanche: "avalanche",
  linea: "linea",
  mantle: "mantle",
  scroll: "scroll",
};

const TRUSTWALLET_SLUG: Record<string, string> = {
  ethereum: "ethereum",
  solana: "solana",
  bsc: "smartchain",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  base: "base",
  avalanche: "avalanche",
  linea: "linea",
  mantle: "mantle",
  scroll: "scroll",
};

function checksum(address: string): string | null {
  try {
    return getAddress(address);
  } catch {
    return null;
  }
}

/**
 * Ordered list of artwork URLs for a token. The first entry is the provider
 * image when present; later entries are deterministic public stores. The
 * caller walks the list and falls back to initials when all fail.
 */
export function tokenImageCandidates(
  chain: string | null | undefined,
  address: string | null | undefined,
  primary?: string | null,
): string[] {
  const urls: string[] = [];
  const push = (url: string | null | undefined) => {
    if (url && !urls.includes(url)) urls.push(url);
  };

  // Decentralized-storage artwork needs a gateway to render in <img>.
  // Emit gateway-resolved variants so IPFS/Arweave logos actually load —
  // the raw ipfs:// or ar:// URI can never render and is skipped entirely.
  const gatewayUrls = (url: string | null | undefined): string[] => {
    if (!url) return [];
    const trimmedUrl = url.trim();
    if (!trimmedUrl || /\s/.test(trimmedUrl)) return [];
    if (trimmedUrl.startsWith("ipfs://")) {
      const cid = trimmedUrl.slice(7).replace(/^ipfs\//, "").replace(/^\/+/, "");
      if (!cid) return [];
      return [
        `https://ipfs.io/ipfs/${cid}`,
        `https://dweb.link/ipfs/${cid}`,
      ];
    }
    if (trimmedUrl.startsWith("ar://")) {
      const id = trimmedUrl.slice(5).replace(/^\/+/, "");
      return id ? [`https://arweave.net/${id}`] : [];
    }
    // Only absolute HTTP(S) artwork can actually render in an <img>; anything
    // else (relative path, data:, javascript:) is ignored rather than tried.
    return /^https?:\/\//i.test(trimmedUrl) ? [trimmedUrl] : [];
  };
  for (const u of gatewayUrls(primary)) push(u);

  if (!chain || !address) return urls;
  const trimmed = address.trim();
  if (!trimmed) return urls;

  const dex = DEXSCREENER_SLUG[chain];
  if (dex) {
    // EVM addresses are case-insensitive and canonicalized to lowercase. A
    // Solana base58 mint is case-sensitive: never lowercase it into a
    // different address, which could resolve another token's artwork.
    const key = chain === "solana" ? trimmed : trimmed.toLowerCase();
    push(`https://dd.dexscreener.com/ds-data/tokens/${dex}/${key}.png`);
  }

  const trust = TRUSTWALLET_SLUG[chain];
  if (trust) {
    // Trust Wallet requires checksummed EVM addresses but base58 verbatim.
    const resolved = chain === "solana" ? trimmed : checksum(trimmed);
    if (resolved) {
      push(`https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${trust}/assets/${resolved}/logo.png`);
    }
  }

  return urls;
}
