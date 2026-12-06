import { describe, expect, it } from "vitest";
import {
  decodeSolanaTransaction,
  detectProgram,
  findInitializedMint,
  parseHeliusSwap,
  SOLANA_SUBSCRIBE_PROGRAMS,
  SOLANA_WATCH_PROGRAMS,
  type HeliusTransaction,
} from "../src/solana";

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN = "TokenMint1111111111111111111111111111111111";
const TRADER = "TraderWallet1111111111111111111111111111111";
const POOL = "PoolAccount111111111111111111111111111111111";
const PUMPFUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const RAYDIUM_V4 = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";

function balance(mint: string, owner: string, ui: number, decimals = 6) {
  return { mint, owner, uiTokenAmount: { uiAmount: ui, decimals } };
}

function swapTx(): HeliusTransaction {
  return {
    signature: "sig-swap",
    slot: 1,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: [{ pubkey: TRADER }], instructions: [] } },
    meta: {
      err: null,
      logMessages: [
        `Program ${RAYDIUM_V4} invoke [1]`,
        "Program log: swap",
      ],
      preTokenBalances: [balance(USDC, TRADER, 100), balance(TOKEN, POOL, 1000)],
      postTokenBalances: [
        balance(USDC, TRADER, 90),
        balance(TOKEN, TRADER, 500),
        balance(TOKEN, POOL, 500),
      ],
    },
  };
}

describe("parseHeliusSwap (shared core)", () => {
  it("decodes a buy from the fee payer's balance deltas", () => {
    const swap = parseHeliusSwap(swapTx(), 150);
    expect(swap).not.toBeNull();
    expect(swap!.side).toBe("buy");
    expect(swap!.tokenMint).toBe(TOKEN);
    expect(swap!.tokenUi).toBe(500);
    expect(swap!.quoteUi).toBeCloseTo(10);
    expect(swap!.wallet).toBe(TRADER);
  });

  it("returns null for failed transactions", () => {
    const tx = swapTx();
    tx.meta!.err = { InstructionError: [0, "Custom"] };
    expect(parseHeliusSwap(tx, 150)).toBeNull();
  });
});

describe("subscription program list", () => {
  it("keeps Jupiter for classification but excludes it from subscriptions", () => {
    const jupiter = SOLANA_WATCH_PROGRAMS.find((p) => p.label === "jupiter");
    expect(jupiter).toBeDefined();
    expect(SOLANA_SUBSCRIBE_PROGRAMS.some((p) => p.label === "jupiter")).toBe(false);
    // Every other watched program still gets a subscription.
    for (const program of SOLANA_WATCH_PROGRAMS) {
      if (program.subscribe === false) continue;
      expect(SOLANA_SUBSCRIBE_PROGRAMS.some((p) => p.id === program.id)).toBe(true);
    }
  });
});

describe("detectProgram", () => {
  it("finds the watched program that invoked in the logs", () => {
    expect(detectProgram(swapTx())?.label).toBe("raydium-v4");
  });
});

describe("decodeSolanaTransaction", () => {
  it("emits a side-specific trade plus a price update for a swap", () => {
    const events = decodeSolanaTransaction(swapTx(), 150, "2026-01-01T00:00:00.000Z");
    const types = events.map((event) => event.type);
    expect(types).toContain("BUY");
    expect(types).toContain("PRICE_UPDATE");
    const buy = events.find((event) => event.type === "BUY")!;
    expect(buy.category).toBe("swap");
    expect(buy.tokenMint).toBe(TOKEN);
    expect(buy.priceUsd).toBeCloseTo(10 / 500);
    expect(buy.programLabel).toBe("raydium-v4");
  });

  it("emits discovery events for a pump.fun token creation", () => {
    const tx: HeliusTransaction = {
      signature: "sig-create",
      slot: 2,
      blockTime: 1_700_000_100,
      transaction: {
        message: {
          accountKeys: [{ pubkey: TRADER }],
          instructions: [
            {
              programId: "11111111111111111111111111111111",
              parsed: { type: "createAccount", info: { newAccount: POOL, owner: PUMPFUN } },
            },
            {
              programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
              parsed: { type: "initializeMint2", info: { mint: TOKEN } },
            },
          ],
        },
      },
      meta: {
        err: null,
        logMessages: [
          `Program ${PUMPFUN} invoke [1]`,
          "Program log: Instruction: Create",
          `Program ${PUMPFUN} success`,
        ],
        preTokenBalances: [],
        postTokenBalances: [balance(TOKEN, TRADER, 1000)],
        innerInstructions: [],
      },
    };

    expect(findInitializedMint(tx)).toBe(TOKEN);
    const events = decodeSolanaTransaction(tx, 150, "2026-01-01T00:00:00.000Z");
    const types = events.map((event) => event.type);
    expect(types).toContain("NEW_TOKEN");
    expect(types).toContain("NEW_POOL");
    expect(types).toContain("NEW_PAIR");
    expect(types).toContain("INITIAL_LIQUIDITY");
    expect(types).toContain("LIQUIDITY_UPDATE");
    const token = events.find((event) => event.type === "NEW_TOKEN")!;
    expect(token.tokenMint).toBe(TOKEN);
    expect(token.poolAddress).toBe(POOL);
    expect(token.programLabel).toBe("pumpfun");
  });

  it("emits NEW_POOL for a Raydium AMM v4 initialize2", () => {
    const tx: HeliusTransaction = {
      signature: "sig-pool",
      slot: 3,
      blockTime: 1_700_000_200,
      transaction: {
        message: {
          accountKeys: [{ pubkey: TRADER }],
          instructions: [
            {
              programId: "11111111111111111111111111111111",
              parsed: { type: "createAccount", info: { newAccount: POOL, owner: RAYDIUM_V4 } },
            },
          ],
        },
      },
      meta: {
        err: null,
        logMessages: [
          `Program ${RAYDIUM_V4} invoke [1]`,
          "Program log: initialize2",
          `Program ${RAYDIUM_V4} success`,
        ],
        preTokenBalances: [balance(WSOL, TRADER, 10)],
        postTokenBalances: [balance(WSOL, TRADER, 0), balance(TOKEN, POOL, 1_000_000)],
        innerInstructions: [],
      },
    };

    const events = decodeSolanaTransaction(tx, 150, null);
    const types = events.map((event) => event.type);
    expect(types).toContain("NEW_POOL");
    expect(types).toContain("NEW_PAIR");
    const pool = events.find((event) => event.type === "NEW_POOL")!;
    expect(pool.poolAddress).toBe(POOL);
    expect(pool.tokenMint).toBe(TOKEN);
  });

  it("returns no events for a failed transaction", () => {
    const tx = swapTx();
    tx.meta!.err = { InstructionError: [0, "Custom"] };
    expect(decodeSolanaTransaction(tx, 150)).toEqual([]);
  });

  it("returns no events for a transaction with no watched program", () => {
    expect(decodeSolanaTransaction({ signature: "sig-none", meta: { err: null } }, 150)).toEqual([]);
  });
});
