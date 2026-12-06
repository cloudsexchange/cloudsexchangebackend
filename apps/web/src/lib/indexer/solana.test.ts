import { describe, expect, it } from "vitest";
import { parseHeliusSwap, QUOTE_MINTS } from "./solana";

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN = "TokenMint1111111111111111111111111111111111";
const TRADER = "TraderWallet1111111111111111111111111111111";
const POOL = "PoolVault11111111111111111111111111111111111";

function tx(opts: {
  err?: unknown;
  pre?: { mint: string; owner: string; ui: number }[];
  post?: { mint: string; owner: string; ui: number }[];
}) {
  return {
    signature: "sig123",
    blockTime: 1_700_000_000,
    transaction: {
      message: { accountKeys: [{ pubkey: TRADER }] },
    },
    meta: {
      err: opts.err ?? null,
      preTokenBalances: (opts.pre ?? []).map((b) => ({
        mint: b.mint,
        owner: b.owner,
        uiTokenAmount: { uiAmount: b.ui, decimals: 6 },
      })),
      postTokenBalances: (opts.post ?? []).map((b) => ({
        mint: b.mint,
        owner: b.owner,
        uiTokenAmount: { uiAmount: b.ui, decimals: 6 },
      })),
    },
  };
}

describe("parseHeliusSwap", () => {
  it("detects a buy: trader gains token, loses quote", () => {
    const swap = parseHeliusSwap(
      tx({
        pre: [
          { mint: USDC, owner: TRADER, ui: 100 },
          { mint: TOKEN, owner: POOL, ui: 1000 },
        ],
        post: [
          { mint: USDC, owner: TRADER, ui: 90 },
          { mint: TOKEN, owner: TRADER, ui: 500 },
          { mint: TOKEN, owner: POOL, ui: 500 },
        ],
      }),
      150,
    );
    expect(swap).not.toBeNull();
    expect(swap!.side).toBe("buy");
    expect(swap!.tokenMint).toBe(TOKEN);
    expect(swap!.tokenUi).toBe(500);
    expect(swap!.quoteUi).toBeCloseTo(10);
    expect(swap!.wallet).toBe(TRADER);
  });

  it("detects a sell: trader loses token, gains quote", () => {
    const swap = parseHeliusSwap(
      tx({
        pre: [
          { mint: TOKEN, owner: TRADER, ui: 500 },
          { mint: WSOL, owner: TRADER, ui: 0 },
        ],
        post: [
          { mint: TOKEN, owner: TRADER, ui: 0 },
          { mint: WSOL, owner: TRADER, ui: 0.5 },
        ],
      }),
      150,
    );
    expect(swap).not.toBeNull();
    expect(swap!.side).toBe("sell");
    // WSOL leg valued via solPriceUsd: 0.5 * 150 = 75
    expect(swap!.quoteUi).toBeCloseTo(75);
  });

  it("returns null for failed transactions", () => {
    expect(parseHeliusSwap(tx({ err: { InstructionError: [0, "Custom"] } }), 150)).toBeNull();
  });

  it("returns null for non-swap transactions (no quote leg)", () => {
    expect(
      parseHeliusSwap(
        tx({
          pre: [{ mint: TOKEN, owner: TRADER, ui: 100 }],
          post: [{ mint: TOKEN, owner: TRADER, ui: 50 }],
        }),
        150,
      ),
    ).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(parseHeliusSwap(null, 150)).toBeNull();
    expect(parseHeliusSwap({}, 150)).toBeNull();
    expect(parseHeliusSwap("junk", 150)).toBeNull();
  });

  it("ignores deltas owned by other accounts", () => {
    // Only the pool's balances change — trader untouched.
    expect(
      parseHeliusSwap(
        tx({
          pre: [{ mint: TOKEN, owner: POOL, ui: 1000 }],
          post: [{ mint: TOKEN, owner: POOL, ui: 500 }],
        }),
        150,
      ),
    ).toBeNull();
  });

  it("quote mints are never reported as the traded token", () => {
    for (const mint of QUOTE_MINTS) {
      const swap = parseHeliusSwap(
        tx({
          pre: [{ mint: USDC, owner: TRADER, ui: 100 }],
          post: [{ mint, owner: TRADER, ui: 90 }],
        }),
        150,
      );
      expect(swap === null || swap.tokenMint !== mint).toBe(true);
    }
  });
});
