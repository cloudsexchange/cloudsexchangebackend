import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { assertAdmin, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getSolanaBalances, getEvmBalances } from "@/lib/balances";
import { getChain } from "@clouds/core";
import type { TradingFeeRecord } from "@/lib/db/types";

export const dynamic = "force-dynamic";

const FEE_LIMIT = 500;
const EXECUTION_LIMIT = 100;
const TRANSFER_LIMIT = 100;
const CSV_LIMIT = 5000;

function csvEscape(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function feeCsv(fees: TradingFeeRecord[]): string {
  const header = [
    "id",
    "created_at",
    "confirmed_at",
    "user_id",
    "chain_id",
    "transaction_hash",
    "trade_type",
    "fee_rate_bps",
    "fee_token_address",
    "fee_token_symbol",
    "fee_amount_base_units",
    "fee_usd_value",
    "treasury_address",
    "status",
  ];
  const rows = fees.map((f) =>
    [
      f.id,
      f.createdAt,
      f.confirmedAt,
      f.userId,
      f.chainId,
      f.transactionHash,
      f.tradeType,
      f.feeRateBps,
      f.feeTokenAddress,
      f.feeTokenSymbol,
      f.feeAmountBaseUnits,
      f.feeUsdValue,
      f.treasuryAddress,
      f.status,
    ]
      .map(csvEscape)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

async function walletBalances(chainId: string, address: string, tokenAddresses: string[]) {
  try {
    if (chainId === "solana") return await getSolanaBalances(address);
    return await getEvmBalances(chainId, address, tokenAddresses);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "balance lookup failed" };
  }
}

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:treasury:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);
  const store = await getStore();
  const url = new URL(req.url);

  const [wallets, feeRate, fees, executions, transfers] = await Promise.all([
    store.listTreasuryWallets(),
    store.getFeeRate("trade"),
    store.listTradingFees(CSV_LIMIT),
    store.listTradeExecutions(EXECUTION_LIMIT),
    store.listTreasuryTransfers(TRANSFER_LIMIT),
  ]);

  if (url.searchParams.get("format") === "csv") {
    const body = feeCsv(fees);
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="clouds-treasury-fees-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      },
    });
  }

  // Live on-chain balances per treasury wallet. Token contracts observed in
  // fee records are included so collected fee tokens show their real balance.
  const feeTokensByChain = new Map<string, Set<string>>();
  for (const fee of fees) {
    if (fee.status !== "confirmed") continue;
    const set = feeTokensByChain.get(fee.chainId) ?? new Set<string>();
    set.add(fee.feeTokenAddress);
    feeTokensByChain.set(fee.chainId, set);
  }
  const walletViews = await Promise.all(
    wallets.map(async (wallet) => {
      const tokens = [...(feeTokensByChain.get(wallet.chainId) ?? [])];
      const balances = await walletBalances(wallet.chainId, wallet.address, tokens);
      return { ...wallet, chainName: wallet.chainName ?? getChain(wallet.chainId)?.name ?? wallet.chainId, balances };
    }),
  );

  const confirmed = fees.filter((f) => f.status === "confirmed");
  const pending = fees.filter((f) => f.status === "pending");
  const sumUsd = (list: TradingFeeRecord[]) => list.reduce((sum, f) => sum + (f.feeUsdValue ?? 0), 0);
  const byChain = new Map<string, { count: number; usd: number; pending: number }>();
  const byToken = new Map<string, { count: number; usd: number }>();
  for (const fee of fees) {
    const c = byChain.get(fee.chainId) ?? { count: 0, usd: 0, pending: 0 };
    c.count += 1;
    c.usd += fee.feeUsdValue ?? 0;
    if (fee.status === "pending") c.pending += 1;
    byChain.set(fee.chainId, c);
    const t = byToken.get(fee.feeTokenSymbol ?? fee.feeTokenAddress) ?? { count: 0, usd: 0 };
    t.count += 1;
    t.usd += fee.feeUsdValue ?? 0;
    byToken.set(fee.feeTokenSymbol ?? fee.feeTokenAddress, t);
  }

  return json(
    {
      wallets: walletViews,
      feeRate: feeRate
        ? { feeType: feeRate.feeType, feeRateBps: feeRate.feeRateBps, enabled: feeRate.enabled, effectiveFrom: feeRate.effectiveFrom }
        : { feeType: "trade", feeRateBps: 75, enabled: true, effectiveFrom: null },
      aggregates: {
        totalFees: fees.length,
        confirmedFees: confirmed.length,
        pendingFees: pending.length,
        totalUsd: sumUsd(confirmed),
        pendingUsd: sumUsd(pending),
        buyUsd: sumUsd(confirmed.filter((f) => f.tradeType === "buy")),
        sellUsd: sumUsd(confirmed.filter((f) => f.tradeType === "sell")),
        byChain: [...byChain.entries()].map(([chainId, v]) => ({ chainId, ...v })).sort((a, b) => b.usd - a.usd),
        byToken: [...byToken.entries()]
          .map(([token, v]) => ({ token, ...v }))
          .sort((a, b) => b.usd - a.usd)
          .slice(0, 20),
      },
      fees: fees.slice(0, FEE_LIMIT),
      executions,
      transfers,
      generatedAt: new Date().toISOString(),
    },
    meta,
  );
});

const walletSchema = z.object({
  action: z.literal("upsert_wallet"),
  chainId: z.string().trim().min(1).max(40),
  address: z.string().trim().min(10).max(120),
  asset: z.string().trim().min(1).max(40).default("native"),
  status: z.enum(["active", "disabled"]).default("active"),
});

const rateSchema = z.object({
  action: z.literal("set_fee_rate"),
  feeRateBps: z.number().int().min(0).max(10000),
  enabled: z.boolean().default(true),
});

const transferSchema = z.object({
  action: z.literal("record_transfer"),
  chainId: z.string().trim().min(1).max(40),
  tokenAddress: z.string().trim().min(1).max(120),
  amount: z.string().trim().min(1).max(80),
  destinationAddress: z.string().trim().min(10).max(120),
});

const schema = z.discriminatedUnion("action", [walletSchema, rateSchema, transferSchema]);

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`admin:treasury:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  assertAdmin(user);
  const input = await readJson(req, schema);
  const store = await getStore();

  if (input.action === "upsert_wallet") {
    if (!getChain(input.chainId)) {
      throw new ApiError(422, "unknown_chain", `Unknown chain "${input.chainId}".`);
    }
    const wallet = await store.upsertTreasuryWallet({
      chainId: input.chainId,
      chainName: getChain(input.chainId)?.name ?? null,
      address: input.address,
      asset: input.asset,
      status: input.status,
    });
    await store.appendAudit({
      actorId: user.id,
      action: "treasury.wallet_upserted",
      targetType: "treasury_wallet",
      targetId: wallet.id,
      metadata: { chainId: wallet.chainId, address: wallet.address, status: wallet.status },
    });
    return json({ wallet }, meta, 201);
  }

  if (input.action === "set_fee_rate") {
    const rate = await store.setFeeRate({
      feeType: "trade",
      feeRateBps: input.feeRateBps,
      enabled: input.enabled,
      effectiveFrom: new Date().toISOString(),
    });
    await store.appendAudit({
      actorId: user.id,
      action: "treasury.fee_rate_changed",
      targetType: "fee_rate",
      targetId: rate.id,
      metadata: { feeRateBps: rate.feeRateBps, enabled: rate.enabled },
    });
    return json({ feeRate: rate }, meta, 201);
  }

  // record_transfer: registers an admin-initiated treasury movement. The
  // actual signing/broadcast happens in the treasury's own secure signing
  // infrastructure — this records the intent and audit trail only.
  const transfer = await store.recordTreasuryTransfer({
    chainId: input.chainId,
    tokenAddress: input.tokenAddress,
    amount: input.amount,
    destinationAddress: input.destinationAddress,
    transactionHash: null,
    status: "pending",
    initiatedBy: user.id,
  });
  await store.appendAudit({
    actorId: user.id,
    action: "treasury.transfer_recorded",
    targetType: "treasury_transfer",
    targetId: transfer.id,
    metadata: { chainId: transfer.chainId, tokenAddress: transfer.tokenAddress, amount: transfer.amount },
  });
  return json({ transfer }, meta, 201);
});
