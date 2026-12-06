import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  canTransition,
  getChain,
  isTriggered,
  platformFee,
  type OrderState,
} from "@clouds/core";
import { getWorkerStore } from "@/lib/db/service";
import { workerSecret } from "@/lib/env";
import { tokenPrices } from "@/lib/market/prices";
import { tokenDecimals } from "@/lib/trading/decimals";
import { confirmEvm, confirmSolana } from "@/lib/trading/confirm";
import { evmFeeRecipient, solanaFeeAccount, treasuryAddress } from "@/lib/treasury";
import type { CopyStrategyRecord, OrderRecord, TradeRecord } from "@/lib/db/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const ORDER_BATCH = 100;
const FEE_BATCH = 250;
const STRATEGY_BATCH = 50;

function authorized(request: Request): { ok: true } | { ok: false; status: number; error: string } {
  const configured = workerSecret();
  if (!configured) {
    return { ok: false, status: 503, error: "WORKER_SECRET is not configured on this deployment." };
  }
  const provided = request.headers.get("x-worker-secret") ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(configured);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Invalid worker secret." };
  }
  return { ok: true };
}

function orderDirection(order: OrderRecord): "above" | "below" {
  if (order.type === "stop_loss" || order.type === "limit_buy" || order.type === "trailing_stop") return "below";
  return "above";
}

async function processOrders(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const orders = await store.listActiveOrders(ORDER_BATCH);
  const unique = [...new Set(orders.map((order) => order.tokenAddress))];
  const prices = unique.length > 0 ? await tokenPrices(unique) : {};

  const result = {
    scanned: orders.length,
    priced: 0,
    unpriced: 0,
    expired: 0,
    triggered: 0,
    trailingUpdated: 0,
    failed: 0,
  };

  for (const order of orders) {
    if (order.expiresAt && new Date(order.expiresAt).getTime() <= Date.now()) {
      if (canTransition(order.status as OrderState, "expired")) {
        await store.updateOrder(order.userId, order.id, {
          status: "expired",
          failureReason: "Order expired before its trigger condition was met.",
        });
        await store.createNotification({
          userId: order.userId,
          type: "order",
          title: `Order expired: ${order.tokenSymbol ?? order.tokenAddress.slice(0, 8)}`,
          body: "The order reached its expiry without triggering. No funds moved.",
          href: "/portfolio",
        });
        result.expired += 1;
      }
      continue;
    }

    const price = prices[order.tokenAddress]?.usd ?? null;
    if (price == null) {
      result.unpriced += 1;
      continue;
    }
    result.priced += 1;

    let peak = order.peakPriceUsd;
    if (order.type === "trailing_stop" && (peak == null || price > peak)) {
      peak = price;
      await store.updateOrder(order.userId, order.id, { peakPriceUsd: peak });
      result.trailingUpdated += 1;
    }

    if (order.type === "dca") {
      // Recurring buys need a delegated signer; this worker never signs for a user.
      continue;
    }

    const trigged = isTriggered({
      type: order.type as Parameters<typeof isTriggered>[0]["type"],
      direction: orderDirection(order),
      triggerPriceUsd: order.triggerPriceUsd,
      currentPriceUsd: price,
      peakPriceUsd: peak,
      trailingBps: order.trailingBps,
    });
    if (!trigged) continue;

    if (!canTransition(order.status as OrderState, "triggered")) continue;
    const updated = await store.updateOrder(order.userId, order.id, {
      status: "triggered",
      peakPriceUsd: peak,
      failureReason: null,
    });
    if (!updated) {
      result.failed += 1;
      continue;
    }

    await store.createNotification({
      userId: order.userId,
      type: "order",
      title: `Trigger reached: ${order.tokenSymbol ?? order.tokenAddress.slice(0, 8)}`,
      body: `Observed price $${price} crossed your trigger $${order.triggerPriceUsd}. Nothing has been signed or sent. Re-validate your balance, quote, slippage, and wallet before executing.`,
      href: `/trade/${order.chain}/${order.tokenAddress}`,
    });
    await store.appendAudit({
      actorId: null,
      action: "order.triggered",
      targetType: "order",
      targetId: order.id,
      metadata: { chain: order.chain, observedPriceUsd: price, triggerPriceUsd: order.triggerPriceUsd },
    });
    result.triggered += 1;
  }

  return result;
}

async function processReferrals(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const [fees, program] = await Promise.all([store.listAllFees(FEE_BATCH), store.getReferralProgram()]);
  const result = { scanned: fees.length, created: 0, skipped: 0, quoted: 0 };

  for (const fee of fees) {
    if (fee.status !== "collected") continue;
    const attribution = await store.getAttributionByReferredUser(fee.userId);
    if (!attribution || attribution.status === "rejected") {
      result.skipped += 1;
      continue;
    }
    const existing = await store.listReferralRewardsForFee(fee.id);
    if (existing.length > 0) {
      result.skipped += 1;
      continue;
    }
    if (BigInt(fee.feeUsdCents) < BigInt(program.minFeeUsdCents)) {
      result.skipped += 1;
      continue;
    }

    const rewardCents = platformFee(BigInt(fee.feeUsdCents), BigInt(program.rewardBps));
    if (rewardCents <= 0n) {
      result.skipped += 1;
      continue;
    }

    await store.createReferralReward({
      referrerId: attribution.referrerId,
      attributionId: attribution.id,
      feeId: fee.id,
      rewardCents: rewardCents.toString(),
      status: "pending",
    });
    if (attribution.status !== "qualified") {
      await store.updateAttribution(attribution.id, { status: "qualified" });
    }
    await store.createNotification({
      userId: attribution.referrerId,
      type: "referral",
      title: "Referral reward accrued",
      body: `A referred trader generated $${(Number(fee.feeUsdCents) / 100).toFixed(2)} in fees. Your share is $${(Number(rewardCents) / 100).toFixed(2)}. It stays pending until the payout threshold.`,
      href: "/referrals",
    });
    await store.appendAudit({
      actorId: null,
      action: "referral.reward_accrued",
      targetType: "referral_reward",
      targetId: fee.id,
      metadata: { referrerId: attribution.referrerId, feeId: fee.id, rewardCents: rewardCents.toString() },
    });
    result.created += 1;
  }
  result.quoted = result.created;
  return result;
}

interface HeliusTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  mint?: string;
  tokenAmount?: number;
}

interface HeliusTransaction {
  signature?: string;
  timestamp?: number;
  type?: string;
  tokenTransfers?: HeliusTransfer[];
}

function detectedSwap(strategy: CopyStrategyRecord, tx: HeliusTransaction) {
  if (!tx.signature || !tx.timestamp) return null;
  const swapLike = tx.type === "SWAP" || (tx.type ?? "").toUpperCase().includes("SWAP");
  if (!swapLike) return null;
  const transfers = tx.tokenTransfers ?? [];
  const received = transfers.find(
    (t) => t.toUserAccount?.toLowerCase() === strategy.trackedWallet.toLowerCase() && t.mint,
  );
  const sent = transfers.find(
    (t) => t.fromUserAccount?.toLowerCase() === strategy.trackedWallet.toLowerCase() && t.mint,
  );
  const transfer = received ?? sent;
  if (!transfer?.mint) return null;
  return {
    signature: tx.signature,
    timestamp: tx.timestamp,
    side: received ? ("buy" as const) : ("sell" as const),
    tokenAddress: transfer.mint,
  };
}

async function processCopyStrategies(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const strategies = await store.listActiveStrategies(STRATEGY_BATCH);
  const heliusKey = process.env.HELIUS_API_KEY;
  const result = {
    active: strategies.length,
    detected: 0,
    recorded: 0,
    detection: heliusKey ? "helius" : "not_configured",
    note: heliusKey
      ? "Detected swaps are recorded as skipped because automated signing is intentionally unavailable without a delegated embedded-wallet session."
      : "Set HELIUS_API_KEY to detect Solana swaps. Without an embedded-wallet delegation provider, detected swaps can only notify, not sign.",
    failures: [] as string[],
  };

  if (!heliusKey) return result;

  for (const strategy of strategies) {
    if (strategy.chain !== "solana") {
      result.failures.push(`${strategy.name}: only Solana wallet detection is implemented in this worker.`);
      continue;
    }
    try {
      const response = await fetch(
        `https://api.helius.xyz/v0/addresses/${encodeURIComponent(strategy.trackedWallet)}/transactions?api-key=${encodeURIComponent(heliusKey)}&limit=10`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        result.failures.push(`${strategy.name}: Helius returned ${response.status}.`);
        continue;
      }
      const transactions = (await response.json()) as HeliusTransaction[];
      if (!Array.isArray(transactions)) {
        result.failures.push(`${strategy.name}: unexpected Helius response.`);
        continue;
      }

      const lastSeen = strategy.lastEventAt ? new Date(strategy.lastEventAt).getTime() : 0;
      const novel = transactions
        .map((tx) => ({ tx, swap: detectedSwap(strategy, tx) }))
        .filter((entry): entry is { tx: HeliusTransaction; swap: NonNullable<ReturnType<typeof detectedSwap>> } => Boolean(entry.swap))
        .filter((entry) => (entry.tx.timestamp ?? 0) * 1000 > lastSeen)
        .sort((a, b) => (b.tx.timestamp ?? 0) - (a.tx.timestamp ?? 0));

      if (novel.length === 0) continue;

      for (const entry of novel) {
        result.detected += 1;
        await store.createCopyEvent({
          strategyId: strategy.id,
          userId: strategy.userId,
          sourceTxHash: entry.swap.signature,
          side: entry.swap.side,
          tokenAddress: entry.swap.tokenAddress,
          decision: "skipped",
          reason:
            "Swap detected on the tracked wallet. Not mirrored because no embedded-wallet delegated signer is configured. Open the token to mirror manually.",
          notionalUsd: null,
          txHash: null,
        });
        result.recorded += 1;
      }

      await store.createNotification({
        userId: strategy.userId,
        type: "copy",
        title: `Copy signal: ${strategy.name}`,
        body: `The tracked wallet made ${novel.length === 1 ? "a swap" : `${novel.length} swaps`}. They were recorded but not signed automatically.`,
        href: "/copy-trading",
      });
      await store.updateStrategy(strategy.userId, strategy.id, {
        lastEventAt: new Date(Math.max(...novel.map((entry) => (entry.tx.timestamp ?? 0) * 1000))).toISOString(),
      });
    } catch (error) {
      result.failures.push(`${strategy.name}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  return result;
}

/**
 * Reconcile pending trades: re-check the chain for finality, verify the
 * treasury fee transfer, and backfill trade_executions / trading_fees.
 * Upserts on (chain, tx hash) make retries and duplicate runs idempotent.
 */
async function processTreasuryReconciliation(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const trades = await store.listPendingTrades(50);
  const result = { scanned: trades.length, confirmed: 0, failed: 0, stillPending: 0, feesRecorded: 0, errors: [] as string[] };
  if (trades.length === 0) return result;

  for (const trade of trades) {
    try {
      const feeRoute = trade.chain === "solana" ? await solanaFeeAccount(trade.outputMint) : null;
      const evmRecipient = trade.chain === "solana" ? null : await evmFeeRecipient(trade.chain);
      const treasury =
        trade.chain === "solana"
          ? await treasuryAddress("solana")
          : evmRecipient
            ? { address: evmRecipient.address }
            : null;

      const confirmation =
        trade.chain === "solana"
          ? await confirmSolana(trade.txHash, trade.outputMint, trade.walletAddress, feeRoute?.treasuryOwner || null)
          : await confirmEvm(
              trade.chain,
              trade.txHash,
              trade.outputMint,
              trade.walletAddress,
              evmRecipient?.address ?? null,
              trade.outputMint,
            );

      if (confirmation.status === "pending") {
        result.stillPending += 1;
        continue;
      }

      if (confirmation.status === "failed") {
        await store.updateTrade(trade.id, { status: "failed", error: confirmation.error });
        if (treasury) {
          await store.recordTradingFee({
            tradeId: trade.id,
            executionId: null,
            userId: trade.userId,
            chainId: trade.chain,
            transactionHash: trade.txHash,
            tradeType: trade.side,
            feeRateBps: trade.feeBps ?? 75,
            feeTokenAddress: trade.outputMint,
            feeTokenSymbol: trade.tokenSymbol,
            feeAmountBaseUnits: "0",
            feeUsdValue: null,
            treasuryAddress: treasury.address,
            status: "void",
          });
        }
        result.failed += 1;
        continue;
      }

      // Confirmed on-chain.
      await store.updateTrade(trade.id, {
        status: "confirmed",
        confirmedAt: new Date().toISOString(),
        outputAmount: confirmation.receivedAmount ?? trade.outputAmount,
      });

      const execution = await store.recordTradeExecution({
        userId: trade.userId,
        chainId: trade.chain,
        transactionHash: trade.txHash,
        tradeType: trade.side,
        inputToken: trade.inputMint,
        outputToken: trade.outputMint,
        inputAmount: trade.inputAmount,
        grossOutputAmount: trade.outputAmount,
        netOutputAmount: confirmation.receivedAmount ?? trade.outputAmount,
        executionStatus: "confirmed",
      });

      if (treasury) {
        const feeTokenAddress = confirmation.feeToken ?? trade.outputMint;
        const feeAmountBase = confirmation.feeAmount ?? platformFee(BigInt(trade.outputAmount || "0"), BigInt(trade.feeBps ?? 75)).toString();
        const decimals = await tokenDecimals(trade.chain, feeTokenAddress);
        const feeHuman = decimals != null ? Number(feeAmountBase) / 10 ** decimals : null;
        const prices = await tokenPrices([feeTokenAddress]);
        const feeUsd = feeHuman != null && prices[feeTokenAddress]?.usd != null ? feeHuman * prices[feeTokenAddress]!.usd! : null;
        await store.recordTradingFee({
          tradeId: trade.id,
          executionId: execution.id,
          userId: trade.userId,
          chainId: trade.chain,
          transactionHash: trade.txHash,
          tradeType: trade.side,
          feeRateBps: trade.feeBps ?? 75,
          feeTokenAddress,
          feeTokenSymbol:
            feeTokenAddress === trade.outputMint || feeTokenAddress === trade.inputMint
              ? trade.tokenSymbol
              : null,
          feeAmountBaseUnits: feeAmountBase,
          feeUsdValue: feeUsd,
          treasuryAddress: treasury.address,
          status: confirmation.feeAmount != null ? "confirmed" : "pending",
        });
        result.feesRecorded += 1;
      }

      if (trade.notionalUsd != null && trade.notionalUsd > 0) {
        const grossCents = BigInt(Math.round(trade.notionalUsd * 100));
        const feeCents = platformFee(grossCents, BigInt(trade.feeBps ?? 75));
        await store.recordFee({
          userId: trade.userId,
          tradeId: trade.id,
          chain: trade.chain,
          txHash: trade.txHash,
          grossNotionalUsdCents: grossCents.toString(),
          feeUsdCents: feeCents.toString(),
          feeAsset: "USD",
          feeBps: trade.feeBps ?? 75,
          basis: "Reconciled by worker after on-chain confirmation.",
          status: "collected",
        });
        await store.updateTrade(trade.id, { feeUsdCents: feeCents.toString() });
      }
      result.confirmed += 1;
    } catch (error) {
      result.errors.push(`${trade.txHash.slice(0, 12)}…: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  return result;
}

export async function POST(request: Request) {
  const auth = authorized(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const store = await getWorkerStore();
    const startedAt = Date.now();
    const [orders, referrals, copy, treasury] = await Promise.all([
      processOrders(store),
      processReferrals(store),
      processCopyStrategies(store),
      processTreasuryReconciliation(store),
    ]);
    await store.appendAudit({
      actorId: null,
      action: "worker.run",
      targetType: "system",
      targetId: null,
      metadata: { orders, referrals, copy, treasury, durationMs: Date.now() - startedAt },
    });
    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      orders,
      referrals,
      copy,
      treasury,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Worker run failed." },
      { status: 500 },
    );
  }
}

export async function GET() {
  const configured = Boolean(workerSecret());
  return NextResponse.json({
    ok: configured,
    endpoint: "POST /api/v1/internal/worker/run",
    configured,
    chains: ["solana", "ethereum", "base", "bsc", "arbitrum", "polygon", "optimism", "avalanche", "linea", "mantle", "scroll"].filter(
      (id) => Boolean(getChain(id)),
    ),
    note: "Requires the x-worker-secret header. GET only reports readiness.",
  });
}
