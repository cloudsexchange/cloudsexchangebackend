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

  push(primary);

  if (!chain || !address) return urls;
  const trimmed = address.trim();
  if (!trimmed) return urls;

  const dex = DEXSCREENER_SLUG[chain];
  if (dex) {
    // The CDN serves Solana base58 verbatim and EVM tokens case-insensitively.
    push(`https://dd.dexscreener.com/ds-data/tokens/${dex}/${trimmed.toLowerCase()}.png`);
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
