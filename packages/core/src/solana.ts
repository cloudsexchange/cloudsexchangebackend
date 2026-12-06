/**
 * Solana swap decoding shared by the Next.js ingestion layer and the
 * standalone Railway indexer worker.
 *
 * This module is pure: no network, no environment access. The worker and the
 * web app must agree on which programs are watched and how a transaction is
 * interpreted, so the logic lives here rather than being duplicated.
 */

/** Programs whose transactions are treated as swap candidates. */
export const SOLANA_DEX_PROGRAMS: { id: string; label: string }[] = [
  { id: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", label: "jupiter" },
  { id: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", label: "raydium-v4" },
  { id: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", label: "raydium-cpmm" },
  { id: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", label: "orca-whirlpool" },
  { id: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", label: "meteora-dlmm" },
  { id: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", label: "meteora-damm" },
  { id: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", label: "pumpfun" },
];

/** Mints treated as quote currency — never reported as the traded token. */
export const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", // USD1
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
]);

export interface TokenBalanceEntry {
  accountIndex?: number;
  mint?: string;
  owner?: string;
  uiTokenAmount?: { amount?: string; decimals?: number; uiAmount?: number | null };
}

export interface ParsedSwap {
  tokenMint: string;
  side: "buy" | "sell";
  tokenUi: number;
  quoteUi: number;
  quoteMint: string | null;
  wallet: string;
}

/**
 * Decode a jsonParsed transaction into a single swap print. Pure function —
 * exported for tests. Returns null for non-swap transactions.
 *
 * Heuristic: the fee payer is treated as the trader. The traded token is the
 * non-quote mint with the largest absolute UI delta; the quote leg is the
 * delta in a known quote mint. `solPriceUsd` converts WSOL legs to USD.
 */
export function parseHeliusSwap(
  tx: unknown,
  solPriceUsd: number | null,
): ParsedSwap | null {
  if (!tx || typeof tx !== "object") return null;
  const t = tx as {
    signature?: string;
    blockTime?: number;
    transaction?: { message?: { accountKeys?: unknown[] } };
    meta?: {
      err?: unknown;
      preTokenBalances?: TokenBalanceEntry[];
      postTokenBalances?: TokenBalanceEntry[];
    };
  };
  if (t.meta?.err) return null;
  const keys = t.transaction?.message?.accountKeys ?? [];
  const first = keys[0];
  const wallet =
    typeof first === "string"
      ? first
      : first && typeof first === "object" && "pubkey" in first
        ? String((first as { pubkey: unknown }).pubkey)
        : null;
  if (!wallet) return null;

  const pre = t.meta?.preTokenBalances ?? [];
  const post = t.meta?.postTokenBalances ?? [];
  const delta = new Map<string, number>(); // `${owner}|${mint}` -> ui delta
  const decimals = new Map<string, number>();
  for (const [list, sign] of [[pre, -1], [post, 1]] as const) {
    for (const b of list) {
      if (!b.mint || !b.owner) continue;
      const ui = Number(b.uiTokenAmount?.uiAmount ?? 0);
      if (!Number.isFinite(ui)) continue;
      const k = `${b.owner}|${b.mint}`;
      delta.set(k, (delta.get(k) ?? 0) + sign * ui);
      if (b.uiTokenAmount?.decimals != null) decimals.set(b.mint, b.uiTokenAmount.decimals);
    }
  }

  // Token legs owned by the trader.
  let tokenMint: string | null = null;
  let tokenUi = 0;
  let quoteUi = 0;
  let quoteMint: string | null = null;
  let quoteIsSol = false;

  for (const [k, d] of delta) {
    const [owner, mint] = k.split("|");
    if (owner !== wallet || d === 0 || !mint) continue;
    if (QUOTE_MINTS.has(mint)) {
      // WSOL is valued via SOL price; stablecoins are ~$1.
      const usd = mint === "So11111111111111111111111111111111111111112"
        ? (solPriceUsd ?? 0) * d
        : d;
      quoteUi += usd;
      quoteMint = mint;
      quoteIsSol = mint === "So11111111111111111111111111111111111111112";
      continue;
    }
    if (Math.abs(d) > Math.abs(tokenUi)) {
      tokenMint = mint;
      tokenUi = d;
    }
  }
  void quoteIsSol;
  void decimals;
  if (!tokenMint || tokenUi === 0 || quoteUi === 0 || !quoteMint) return null;

  return {
    tokenMint,
    side: tokenUi > 0 ? "buy" : "sell",
    tokenUi: Math.abs(tokenUi),
    quoteUi: Math.abs(quoteUi),
    quoteMint,
    wallet,
  };
}
