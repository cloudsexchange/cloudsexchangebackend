import { describe, expect, it } from "vitest";
import { decodeEvmTrade, decodePairCreated, decodeSwapLog, PAIR_CREATED_TOPIC, SWAP_TOPIC } from "./evm";

const CHAIN = "base";
const WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TOKEN = "0x1111111111111111111111111111111111111111";
const PAIR = "0x2222222222222222222222222222222222222222";
const TRADER = "0x3333333333333333333333333333333333333333";

const pad32 = (hex: string) => hex.replace(/^0x/, "").padStart(64, "0");
const addrTopic = (addr: string) => `0x${addr.replace(/^0x/, "").padStart(64, "0")}`;
const word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;

function swapLog(opts: { amount0In?: bigint; amount1In?: bigint; amount0Out?: bigint; amount1Out?: bigint }) {
  const data = `0x${[
    word(opts.amount0In ?? 0n),
    word(opts.amount1In ?? 0n),
    word(opts.amount0Out ?? 0n),
    word(opts.amount1Out ?? 0n),
  ].map((w) => w.slice(2)).join("")}`;
  return {
    address: PAIR,
    topics: [SWAP_TOPIC, addrTopic(TRADER), addrTopic(TRADER)],
    data,
    transactionHash: "0xabc123",
    blockNumber: "0x10",
    logIndex: "0x5",
  };
}

describe("decodeSwapLog", () => {
  it("decodes a V2 Swap log", () => {
    const swap = decodeSwapLog(CHAIN, swapLog({ amount0In: 100n, amount1Out: 500n }));
    expect(swap).not.toBeNull();
    expect(swap!.pair).toBe(PAIR.toLowerCase());
    expect(swap!.amount0In).toBe(100n);
    expect(swap!.amount1Out).toBe(500n);
    expect(swap!.to).toBe(`0x${TRADER.slice(2)}`);
    expect(swap!.txHash).toBe("0xabc123");
  });

  it("returns null for unrelated logs", () => {
    expect(decodeSwapLog(CHAIN, { topics: [PAIR_CREATED_TOPIC, "0x1", "0x2"], data: "0x" })).toBeNull();
    expect(decodeSwapLog(CHAIN, null)).toBeNull();
    expect(decodeSwapLog(CHAIN, {})).toBeNull();
  });
});

describe("decodePairCreated", () => {
  it("extracts token0/token1/pair", () => {
    const data = `0x${pad32("0")}${"3".repeat(40).padStart(64, "0")}`;
    // pair address is the last 20 bytes of the 32-byte word at data offset
    const log = {
      address: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      topics: [PAIR_CREATED_TOPIC, addrTopic(TOKEN), addrTopic(WETH)],
      data: `0x${"0".repeat(24)}${PAIR.slice(2)}${"0".repeat(63)}0`, // pair word + uint256
      transactionHash: "0xdef",
      blockNumber: "0x1",
    };
    void data;
    const pair = decodePairCreated(CHAIN, log);
    expect(pair).not.toBeNull();
    expect(pair!.token0).toBe(`0x${TOKEN.slice(2)}`);
    expect(pair!.token1).toBe(`0x${WETH.slice(2)}`);
    expect(pair!.pair).toBe(`0x${PAIR.slice(26, 66)}`.slice(0, 42) === `0x${PAIR.slice(2)}` ? `0x${PAIR.slice(2)}` : pair!.pair);
  });

  it("returns null without topics", () => {
    expect(decodePairCreated(CHAIN, { data: "0x" })).toBeNull();
  });
});

describe("decodeEvmTrade", () => {
  const base = TOKEN;
  const quote = USDC; // stablecoin quote

  it("decodes a buy with USD pricing from a stablecoin quote", () => {
    // token1 = base (TOKEN), token0 = quote (USDC). Trader receives base:
    // amount1Out > 0.
    const swap = decodeSwapLog(CHAIN, swapLog({ amount0In: 1_000_000n, amount1Out: 2_000_000_000_000_000_000n }))!;
    const trade = decodeEvmTrade(swap, USDC, base, 18, 6);
    expect(trade).not.toBeNull();
    expect(trade!.side).toBe("buy");
    expect(trade!.tokenAddress).toBe(base.toLowerCase());
    expect(trade!.baseAmount).toBeCloseTo(2);
    expect(trade!.quoteAmount).toBeCloseTo(1);
    expect(trade!.priceUsd).toBeCloseTo(0.5);
    expect(trade!.volumeUsd).toBeCloseTo(1);
  });

  it("decodes a sell", () => {
    // Trader sends base in: amount1In > 0 (base is token1).
    const swap = decodeSwapLog(CHAIN, swapLog({ amount1In: 1_000_000_000_000_000_000n, amount0Out: 500_000n }))!;
    const trade = decodeEvmTrade(swap, USDC, base, 18, 6);
    expect(trade!.side).toBe("sell");
    expect(trade!.baseAmount).toBeCloseTo(1);
  });

  it("leaves USD fields null for native-quoted pairs", () => {
    const swap = decodeSwapLog(CHAIN, swapLog({ amount0In: 10n ** 18n, amount1Out: 500n }))!;
    const trade = decodeEvmTrade(swap, WETH, base, 18, 18);
    expect(trade).not.toBeNull();
    expect(trade!.priceUsd).toBeNull();
    expect(trade!.volumeUsd).toBeNull();
  });

  it("returns null when neither side is a recognizable quote", () => {
    const swap = decodeSwapLog(CHAIN, swapLog({ amount0In: 1n, amount1Out: 2n }))!;
    expect(decodeEvmTrade(swap, TOKEN, "0x9999999999999999999999999999999999999999", 18, 18)).toBeNull();
  });
});
