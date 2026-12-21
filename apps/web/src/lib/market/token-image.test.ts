import { describe, expect, it } from "vitest";
import { tokenImageCandidates } from "./token-image";

describe("tokenImageCandidates", () => {
  it("orders provider artwork first, then deterministic chain+address stores", () => {
    const urls = tokenImageCandidates("solana", "So11111111111111111111111111111111111111112", "https://cdn.example/logo.png");
    expect(urls[0]).toBe("https://cdn.example/logo.png");
    expect(urls).toContain(
      "https://dd.dexscreener.com/ds-data/tokens/solana/So11111111111111111111111111111111111111112.png",
    );
    expect(urls).not.toContain(
      "https://dd.dexscreener.com/ds-data/tokens/solana/so11111111111111111111111111111111111111112.png",
    );
    expect(urls).toContain(
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/So11111111111111111111111111111111111111112/logo.png",
    );
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("keys EVM artwork by chain and checksummed contract address, never ticker", () => {
    const urls = tokenImageCandidates("base", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(urls).toEqual([
      "https://dd.dexscreener.com/ds-data/tokens/base/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.png",
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/assets/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913/logo.png",
    ]);
  });

  it("resolves IPFS/Arweave gateways and ignores unusable schemes", () => {
    expect(tokenImageCandidates("solana", "mint", "ipfs://bafy/test").slice(0, 2)).toEqual([
      "https://ipfs.io/ipfs/bafy/test",
      "https://dweb.link/ipfs/bafy/test",
    ]);
    expect(tokenImageCandidates("solana", "mint", "ar://abc")[0]).toBe("https://arweave.net/abc");
    const unsafe = tokenImageCandidates("solana", "mint", "javascript:alert(1)");
    expect(unsafe.some((url) => url.startsWith("javascript:"))).toBe(false);
    expect(tokenImageCandidates("unknown-chain", null, null)).toEqual([]);
  });
});
