/**
 * Solana decoding shared by the Next.js ingestion layer and the standalone
 * Railway indexer worker.
 *
 * This module is pure: no network, no environment access. The worker and the
 * web app must agree on which programs are watched and how a transaction is
 * interpreted, so the logic lives here rather than being duplicated.
 *
 * Everything here works from a single `getTransaction` response encoded as
 * `jsonParsed` (the shape returned by the Solana RPC). Nothing in this file
 * requires Helius' paid enhanced WebSocket / `transactionSubscribe`.
 */

export type SolanaProgramKind = "dex" | "launchpad" | "aggregator";

export interface SolanaProgram {
  id: string;
  label: string;
  kind: SolanaProgramKind;
  /**
   * When false the program is used for transaction classification only and is
   * NOT subscribed to. Jupiter is an aggregator: every routed swap also
   * invokes the underlying DEX program, whose own subscription already
   * delivers the same signature. Subscribing to Jupiter anyway would
   * multiply notification volume (it is the busiest program on Solana) and
   * starve the bounded fetch queue without adding coverage.
   */
  subscribe?: boolean;
}

/** Programs whose transactions are treated as swap candidates. */
export const SOLANA_DEX_PROGRAMS: SolanaProgram[] = [
  { id: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", label: "jupiter", kind: "aggregator", subscribe: false },
  { id: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", label: "raydium-v4", kind: "dex" },
  { id: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", label: "raydium-cpmm", kind: "dex" },
  { id: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", label: "orca-whirlpool", kind: "dex" },
  { id: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", label: "meteora-dlmm", kind: "dex" },
  { id: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", label: "meteora-damm", kind: "dex" },
  { id: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", label: "pumpfun-amm", kind: "dex" },
];

/** Launchpads where a transaction can create a brand-new token mint. */
export const SOLANA_LAUNCHPADS: SolanaProgram[] = [
  { id: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", label: "pumpfun", kind: "launchpad" },
  { id: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", label: "raydium-launchpad", kind: "launchpad" },
  { id: "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", label: "meteora-dbc", kind: "launchpad" },
];

/** Every program the indexers watch for classification (deduplicated by id). */
export const SOLANA_WATCH_PROGRAMS: SolanaProgram[] = (() => {
  const byId = new Map<string, SolanaProgram>();
  for (const program of [...SOLANA_DEX_PROGRAMS, ...SOLANA_LAUNCHPADS]) {
    if (!byId.has(program.id)) byId.set(program.id, program);
  }
  return [...byId.values()];
})();

/** Programs that actually get a logsSubscribe subscription. */
export const SOLANA_SUBSCRIBE_PROGRAMS: SolanaProgram[] = SOLANA_WATCH_PROGRAMS.filter(
  (program) => program.subscribe !== false,
);

const PROGRAM_BY_ID = new Map(SOLANA_WATCH_PROGRAMS.map((program) => [program.id, program]));

/** Mints treated as quote currency — never reported as the traded token. */
export const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", // USD1
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
]);

export const WSOL_MINT = "So11111111111111111111111111111111111111112";

export interface TokenBalanceEntry {
  accountIndex?: number;
  mint?: string;
  owner?: string;
  uiTokenAmount?: { amount?: string; decimals?: number; uiAmount?: number | null };
}

export interface ParsedInstruction {
  programId?: string;
  parsed?: { type?: string; info?: Record<string, unknown> };
  accounts?: string[];
  data?: string;
}

export interface HeliusTransaction {
  signature?: string;
  slot?: number | null;
  blockTime?: number | null;
  transaction?: {
    message?: {
      accountKeys?: unknown[];
      instructions?: ParsedInstruction[];
    };
  };
  meta?: {
    err?: unknown;
    logMessages?: string[];
    preTokenBalances?: TokenBalanceEntry[];
    postTokenBalances?: TokenBalanceEntry[];
    innerInstructions?: { index?: number; instructions?: ParsedInstruction[] }[];
  };
}

export interface ParsedSwap {
  tokenMint: string;
  side: "buy" | "sell";
  tokenUi: number;
  quoteUi: number;
  quoteMint: string | null;
  wallet: string;
  /** Pool address when it can be resolved from the transaction, else null. */
  poolAddress: string | null;
  tokenDecimals: number | null;
}

export type SolanaEventType =
  | "NEW_TOKEN"
  | "NEW_POOL"
  | "NEW_PAIR"
  | "INITIAL_LIQUIDITY"
  | "SWAP"
  | "BUY"
  | "SELL"
  | "PRICE_UPDATE"
  | "LIQUIDITY_UPDATE";

/** A decoded, chain-native event ready for distribution. */
export interface DecodedSolanaEvent {
  /** BUY/SELL for trades; NEW_* for discovery; PRICE/LIQUIDITY for updates. */
  type: SolanaEventType;
  /** Always "SWAP" for BUY/SELL so consumers can branch on category. */
  category: "swap" | "discovery" | "update";
  signature: string;
  slot: number | null;
  blockTime: number | null;
  program: string | null;
  programLabel: string | null;
  tokenMint: string | null;
  poolAddress: string | null;
  side: "buy" | "sell" | null;
  wallet: string | null;
  tokenUi: number | null;
  quoteUi: number | null;
  priceUsd: number | null;
  /** Wall-clock time the worker first saw the notification (ISO). */
  observedAt: string | null;
}

function accountKeyString(key: unknown): string | null {
  if (typeof key === "string") return key;
  if (key && typeof key === "object" && "pubkey" in key) {
    const pubkey = (key as { pubkey?: unknown }).pubkey;
    return typeof pubkey === "string" ? pubkey : null;
  }
  return null;
}

function allInstructions(tx: HeliusTransaction): ParsedInstruction[] {
  const outer = tx.transaction?.message?.instructions ?? [];
  const inner = (tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions ?? []);
  return [...outer, ...inner];
}

function logLines(tx: HeliusTransaction): string[] {
  return tx.meta?.logMessages ?? [];
}

/** The first watched program that appears in the transaction logs. */
export function detectProgram(tx: HeliusTransaction): SolanaProgram | null {
  for (const line of logLines(tx)) {
    const match = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (match) {
      const program = PROGRAM_BY_ID.get(match[1]);
      if (program) return program;
    }
  }
  for (const instruction of allInstructions(tx)) {
    if (!instruction.programId) continue;
    const program = PROGRAM_BY_ID.get(instruction.programId);
    if (program) return program;
  }
  return null;
}

/** Instruction names emitted by Anchor programs in `Program log:` lines. */
function instructionNames(tx: HeliusTransaction): string[] {
  const names: string[] = [];
  for (const line of logLines(tx)) {
    const anchor = /^Program log: Instruction: (\w+)/.exec(line);
    if (anchor) {
      names.push(anchor[1]);
      continue;
    }
    // Native (non-Anchor) programs such as Raydium AMM v4 log bare names.
    const bare = /^Program log: ([A-Za-z_][A-Za-z0-9_]*)$/.exec(line);
    if (bare) names.push(bare[1]);
  }
  return names;
}

function hasAny(names: string[], wanted: string[]): boolean {
  return names.some((name) => wanted.includes(name));
}

/** The mint initialized in this transaction (new token creation), if any. */
export function findInitializedMint(tx: HeliusTransaction): string | null {
  for (const instruction of allInstructions(tx)) {
    if (instruction.parsed?.type !== "initializeMint" && instruction.parsed?.type !== "initializeMint2") {
      continue;
    }
    const mint = instruction.parsed.info?.mint;
    if (typeof mint === "string") return mint;
  }
  return null;
}

/** An account created by `createAccount` and owned by `owner`. */
function findCreatedAccountOwnedBy(tx: HeliusTransaction, owner: string): string | null {
  for (const instruction of allInstructions(tx)) {
    if (instruction.parsed?.type !== "createAccount") continue;
    const info = instruction.parsed.info ?? {};
    if (info.owner !== owner) continue;
    const newAccount = info.newAccount;
    if (typeof newAccount === "string") return newAccount;
  }
  return null;
}

/** Net UI delta per (owner, mint) across pre/post token balances. */
function tokenDeltas(tx: HeliusTransaction): {
  delta: Map<string, number>;
  decimals: Map<string, number>;
} {
  const delta = new Map<string, number>();
  const decimals = new Map<string, number>();
  const pre = tx.meta?.preTokenBalances ?? [];
  const post = tx.meta?.postTokenBalances ?? [];
  for (const [list, sign] of [[pre, -1], [post, 1]] as const) {
    for (const balance of list) {
      if (!balance.mint || !balance.owner) continue;
      const ui = Number(balance.uiTokenAmount?.uiAmount ?? 0);
      if (!Number.isFinite(ui)) continue;
      const key = `${balance.owner}|${balance.mint}`;
      delta.set(key, (delta.get(key) ?? 0) + sign * ui);
      if (balance.uiTokenAmount?.decimals != null) {
        decimals.set(balance.mint, balance.uiTokenAmount.decimals);
      }
    }
  }
  return { delta, decimals };
}

function feePayer(tx: HeliusTransaction): string | null {
  const keys = tx.transaction?.message?.accountKeys ?? [];
  return accountKeyString(keys[0]);
}

/**
 * Decode a jsonParsed transaction into a single swap print. Pure function —
 * exported for tests. Returns null for non-swap transactions.
 *
 * Heuristic: the fee payer is treated as the trader. The traded token is the
 * non-quote mint with the largest absolute UI delta; the quote leg is the
 * delta in a known quote mint. `solPriceUsd` converts WSOL legs to USD.
 */
export function parseHeliusSwap(tx: unknown, solPriceUsd: number | null): ParsedSwap | null {
  if (!tx || typeof tx !== "object") return null;
  const t = tx as HeliusTransaction;
  if (t.meta?.err) return null;
  const wallet = feePayer(t);
  if (!wallet) return null;

  const { delta, decimals } = tokenDeltas(t);
  let tokenMint: string | null = null;
  let tokenUi = 0;
  let quoteUi = 0;
  let quoteMint: string | null = null;

  for (const [key, d] of delta) {
    const separator = key.indexOf("|");
    const owner = key.slice(0, separator);
    const mint = key.slice(separator + 1);
    if (owner !== wallet || d === 0 || !mint) continue;
    if (QUOTE_MINTS.has(mint)) {
      // WSOL is valued via SOL price; stablecoins are ~$1.
      const usd = mint === WSOL_MINT ? (solPriceUsd ?? 0) * d : d;
      quoteUi += usd;
      quoteMint = mint;
      continue;
    }
    if (Math.abs(d) > Math.abs(tokenUi)) {
      tokenMint = mint;
      tokenUi = d;
    }
  }
  if (!tokenMint || tokenUi === 0 || quoteUi === 0 || !quoteMint) return null;

  return {
    tokenMint,
    side: tokenUi > 0 ? "buy" : "sell",
    tokenUi: Math.abs(tokenUi),
    quoteUi: Math.abs(quoteUi),
    quoteMint,
    wallet,
    poolAddress: null,
    tokenDecimals: decimals.get(tokenMint) ?? null,
  };
}

/** Non-quote mint with the largest absolute delta in the transaction. */
function largestTokenDelta(tx: HeliusTransaction): { mint: string | null; ui: number } {
  const { delta } = tokenDeltas(tx);
  let mint: string | null = null;
  let ui = 0;
  for (const [key, d] of delta) {
    const separator = key.indexOf("|");
    const tokenMint = key.slice(separator + 1);
    if (!tokenMint || QUOTE_MINTS.has(tokenMint) || d === 0) continue;
    if (Math.abs(d) > Math.abs(ui)) {
      mint = tokenMint;
      ui = d;
    }
  }
  return { mint, ui };
}

/** Quote-side UI amount moved in the transaction (WSOL converted to USD). */
function quoteDelta(tx: HeliusTransaction, solPriceUsd: number | null): number {
  const { delta } = tokenDeltas(tx);
  let total = 0;
  for (const [key, d] of delta) {
    const separator = key.indexOf("|");
    const mint = key.slice(separator + 1);
    if (!mint || !QUOTE_MINTS.has(mint) || d === 0) continue;
    total += mint === WSOL_MINT ? (solPriceUsd ?? 0) * d : d;
  }
  return Math.abs(total);
}

const POOL_INIT_INSTRUCTIONS: Record<string, string[]> = {
  "raydium-v4": ["initialize2"],
  "raydium-cpmm": ["Initialize"],
  "orca-whirlpool": ["InitializePool"],
  "meteora-dlmm": ["InitializePool"],
  "meteora-damm": ["Initialize"],
  "pumpfun-amm": ["CreatePool"],
  "raydium-launchpad": ["Initialize"],
  "pumpfun": ["Create", "CreateV2"],
};

const TOKEN_CREATE_INSTRUCTIONS: Record<string, string[]> = {
  "pumpfun": ["Create", "CreateV2"],
  "raydium-launchpad": ["Initialize"],
  "meteora-dbc": ["Initialize"],
};

/**
 * Classify one `getTransaction` response into zero or more distribution
 * events. A single transaction can create a token *and* its first pool, or
 * swap *and* change price — callers publish every returned event.
 */
export function decodeSolanaTransaction(
  tx: HeliusTransaction,
  solPriceUsd: number | null,
  observedAt: string | null = null,
): DecodedSolanaEvent[] {
  if (!tx || tx.meta?.err) return [];
  const signature = typeof tx.signature === "string" ? tx.signature : null;
  if (!signature) return [];

  const program = detectProgram(tx);
  const programLabel = program?.label ?? null;
  const names = instructionNames(tx);
  const slot = typeof tx.slot === "number" ? tx.slot : null;
  const blockTime = typeof tx.blockTime === "number" ? tx.blockTime : null;

  const base = {
    signature,
    slot,
    blockTime,
    program: program?.id ?? null,
    programLabel,
    observedAt,
  };

  const events: DecodedSolanaEvent[] = [];

  // --- Swap -------------------------------------------------------------
  const swap = parseHeliusSwap(tx, solPriceUsd);
  if (swap) {
    const priceUsd = swap.tokenUi > 0 ? swap.quoteUi / swap.tokenUi : null;
    events.push({
      ...base,
      type: swap.side === "buy" ? "BUY" : "SELL",
      category: "swap",
      tokenMint: swap.tokenMint,
      poolAddress: swap.poolAddress,
      side: swap.side,
      wallet: swap.wallet,
      tokenUi: swap.tokenUi,
      quoteUi: swap.quoteUi,
      priceUsd,
    });
    if (priceUsd != null && Number.isFinite(priceUsd) && priceUsd > 0) {
      events.push({
        ...base,
        type: "PRICE_UPDATE",
        category: "update",
        tokenMint: swap.tokenMint,
        poolAddress: swap.poolAddress,
        side: swap.side,
        wallet: null,
        tokenUi: null,
        quoteUi: null,
        priceUsd,
      });
    }
  }

  // --- Discovery --------------------------------------------------------
  if (programLabel) {
    const initializedMint = findInitializedMint(tx);
    const delta = largestTokenDelta(tx);
    const tokenMint = initializedMint ?? delta.mint;
    const createdToken = initializedMint != null
      || hasAny(names, TOKEN_CREATE_INSTRUCTIONS[programLabel] ?? []);
    const createdPool = hasAny(names, POOL_INIT_INSTRUCTIONS[programLabel] ?? []);
    const poolAddress = createdPool && program
      ? findCreatedAccountOwnedBy(tx, program.id)
      : null;
    const initialTokenUi = Math.abs(delta.ui) || null;
    const initialQuoteUi = quoteDelta(tx, solPriceUsd) || null;

    if (createdToken && tokenMint) {
      events.push({
        ...base,
        type: "NEW_TOKEN",
        category: "discovery",
        tokenMint,
        poolAddress,
        side: null,
        wallet: feePayer(tx),
        tokenUi: null,
        quoteUi: null,
        priceUsd: null,
      });
    }

    if (createdPool) {
      events.push({
        ...base,
        type: "NEW_POOL",
        category: "discovery",
        tokenMint,
        poolAddress,
        side: null,
        wallet: feePayer(tx),
        tokenUi: initialTokenUi,
        quoteUi: initialQuoteUi,
        priceUsd: null,
      });
      if (tokenMint) {
        events.push({
          ...base,
          type: "NEW_PAIR",
          category: "discovery",
          tokenMint,
          poolAddress,
          side: null,
          wallet: feePayer(tx),
          tokenUi: initialTokenUi,
          quoteUi: initialQuoteUi,
          priceUsd: null,
        });
      }
      if (initialTokenUi != null || initialQuoteUi != null) {
        events.push({
          ...base,
          type: "INITIAL_LIQUIDITY",
          category: "discovery",
          tokenMint,
          poolAddress,
          side: null,
          wallet: feePayer(tx),
          tokenUi: initialTokenUi,
          quoteUi: initialQuoteUi,
          priceUsd: null,
        });
        events.push({
          ...base,
          type: "LIQUIDITY_UPDATE",
          category: "update",
          tokenMint,
          poolAddress,
          side: null,
          wallet: null,
          tokenUi: initialTokenUi,
          quoteUi: initialQuoteUi,
          priceUsd: null,
        });
      }
    }
  }

  return events;
}
