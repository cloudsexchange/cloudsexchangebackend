import { z } from "zod";
import type { PortfolioSnapshot } from "@/lib/portfolio-service";

export const PNL_THEMES = ["midnight", "emerald", "crimson", "gold", "ocean", "mono"] as const;
export const PNL_BACKGROUNDS = ["gradient", "solid", "grid", "glow"] as const;
export const PNL_LAYOUTS = ["landscape", "portrait"] as const;
export const PNL_METRICS = [
  "entry",
  "exit",
  "investment",
  "returnUsd",
  "returnPct",
  "duration",
  "pnl",
  "token",
] as const;

export type PnlCardTheme = (typeof PNL_THEMES)[number];
export type PnlCardBackground = (typeof PNL_BACKGROUNDS)[number];
export type PnlCardLayout = (typeof PNL_LAYOUTS)[number];
export type PnlCardMetric = (typeof PNL_METRICS)[number];

export const pnlCardConfigSchema = z
  .object({
    theme: z.enum(PNL_THEMES).default("midnight"),
    background: z.enum(PNL_BACKGROUNDS).default("gradient"),
    layout: z.enum(PNL_LAYOUTS).default("landscape"),
    metrics: z.array(z.enum(PNL_METRICS)).min(1).max(PNL_METRICS.length).default(["entry", "exit", "returnUsd", "returnPct", "duration"]),
    username: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9_]+$/).optional(),
    headline: z.string().trim().max(80).optional(),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    showBranding: z.boolean().default(true),
  })
  .strict();

export type PnlCardConfig = z.infer<typeof pnlCardConfigSchema>;

export interface PnlCardSnapshot {
  tokenSymbol: string;
  tokenName: string | null;
  tokenImageUrl: string | null;
  entryPriceUsd: number;
  exitPriceUsd: number;
  investmentUsd: number;
  valueUsd: number;
  pnlUsd: number;
  returnPct: number;
  durationSeconds: number;
  realized: boolean;
  openedAt: string;
  closedAt: string | null;
  username: string;
  headline: string | null;
  generatedAt: string;
}

export function normalizeCardConfig(raw: unknown): PnlCardConfig {
  return pnlCardConfigSchema.parse(raw ?? {});
}

interface CardSelection {
  chain: string;
  tokenAddress: string;
  tradeId?: string | null;
}

type TokenLike = { mint: string; uiAmount: number; valueUsd: number | null; symbol: string | null; name: string | null; imageUrl: string | null };

function tokenMeta(snapshot: PortfolioSnapshot, chain: string, address: string): Partial<TokenLike> {
  for (const balance of snapshot.balances) {
    if (balance.error || balance.chain !== chain) continue;
    const tokens: TokenLike[] = [
      ...(balance.native ? [{ ...balance.native }] : []),
      ...balance.tokens,
    ];
    const found = tokens.find((t) => t.mint.toLowerCase() === address.toLowerCase());
    if (found) return found;
  }
  return {};
}

/**
 * Build the public card snapshot from real data only. Returns a reason string
 * when the account has no matching real trade/holding to visualize.
 */
export function buildPnlCardSnapshot(
  snapshot: PortfolioSnapshot,
  selection: CardSelection,
  config: PnlCardConfig,
): { ok: true; card: PnlCardSnapshot } | { ok: false; error: string } {
  const chain = selection.chain;
  const address = selection.tokenAddress;
  const matchKey = (c: string, a: string) => c === chain && a.toLowerCase() === address.toLowerCase();
  const meta = tokenMeta(snapshot, chain, address);
  const username = config.username ?? "";
  const now = Date.now();

  if (selection.tradeId) {
    const sell = snapshot.tradeHistory.find((row) => row.id === selection.tradeId);
    if (!sell) return { ok: false, error: "Trade not found in your history." };
    if (!matchKey(sell.chain, sell.tokenAddress)) {
      return { ok: false, error: "Selected trade does not match the chosen token." };
    }
    if (
      sell.side !== "sell" ||
      !sell.matched ||
      sell.realizedPnlUsd == null ||
      sell.entryPriceUsd == null ||
      sell.exitPriceUsd == null ||
      sell.costBasisUsd == null ||
      sell.proceedsUsd == null
    ) {
      return { ok: false, error: "Choose a matched sell with realized PNL to generate a realized card." };
    }
    const closeMs = new Date(sell.createdAt).getTime();
    const earlierBuys = snapshot.tradeHistory
      .filter(
        (row) =>
          row.side === "buy" &&
          matchKey(row.chain, row.tokenAddress) &&
          new Date(row.createdAt).getTime() <= closeMs,
      )
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const openedAt = earlierBuys[0]?.createdAt ?? sell.createdAt;
    const durationSeconds = Math.max(0, Math.round((closeMs - new Date(openedAt).getTime()) / 1000));
    return {
      ok: true,
      card: {
        tokenSymbol: sell.tokenSymbol ?? meta.symbol ?? address.slice(0, 6),
        tokenName: meta.name ?? null,
        tokenImageUrl: meta.imageUrl ?? null,
        entryPriceUsd: sell.entryPriceUsd,
        exitPriceUsd: sell.exitPriceUsd,
        investmentUsd: round2(sell.costBasisUsd),
        valueUsd: round2(sell.proceedsUsd),
        pnlUsd: round2(sell.realizedPnlUsd),
        returnPct: sell.costBasisUsd > 0 ? Math.round((sell.realizedPnlUsd / sell.costBasisUsd) * 1e6 * 100) / 1e6 : 0,
        durationSeconds,
        realized: true,
        openedAt,
        closedAt: sell.createdAt,
        username,
        headline: config.headline ?? "Realized PNL",
        generatedAt: new Date().toISOString(),
      },
    };
  }

  const lot = snapshot.openLots.find((l) => matchKey(l.chain, l.tokenAddress));
  if (!lot || lot.costBasisUsd <= 0 || lot.avgEntryUsd == null || lot.quantity == null || lot.quantity <= 0) {
    return {
      ok: false,
      error: "No tracked open cost basis for this token. Only confirmed buys create a cost basis; transfers and deposits are excluded.",
    };
  }
  let quantity = 0;
  let valueUsd = 0;
  let priced = false;
  for (const balance of snapshot.balances) {
    if (balance.error || balance.chain !== chain) continue;
    const tokens = [...(balance.native ? [balance.native] : []), ...balance.tokens];
    for (const token of tokens) {
      if (token.uiAmount <= 0 || token.mint.toLowerCase() !== address.toLowerCase()) continue;
      quantity += token.uiAmount;
      if (token.valueUsd != null) {
        valueUsd += token.valueUsd;
        priced = true;
      }
    }
  }
  if (quantity <= 0) {
    return { ok: false, error: "No live balance matches this open lot. Link the wallet holding the token first." };
  }
  if (!priced || valueUsd <= 0) {
    return { ok: false, error: "This holding has no live USD price yet; unrealized cards need a priced balance." };
  }
  const exitPrice = valueUsd / quantity;
  const pnlUsd = valueUsd - lot.costBasisUsd;
  const openedMs = new Date(lot.firstBuyAt).getTime();
  return {
    ok: true,
    card: {
      tokenSymbol: lot.tokenSymbol ?? meta.symbol ?? address.slice(0, 6),
      tokenName: meta.name ?? null,
      tokenImageUrl: meta.imageUrl ?? null,
      entryPriceUsd: lot.avgEntryUsd,
      exitPriceUsd: round6(exitPrice),
      investmentUsd: round2(lot.costBasisUsd),
      valueUsd: round2(valueUsd),
      pnlUsd: round2(pnlUsd),
      returnPct: lot.costBasisUsd > 0 ? Math.round((pnlUsd / lot.costBasisUsd) * 1e6 * 100) / 1e6 : 0,
      durationSeconds: Math.max(0, Math.round((now - openedMs) / 1000)),
      realized: false,
      openedAt: lot.firstBuyAt,
      closedAt: null,
      username,
      headline: config.headline ?? "Unrealized PNL",
      generatedAt: new Date().toISOString(),
    },
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
