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
import { warmLeaderboardCache } from "@/lib/leaderboard-service";
import { loadPortfolioSnapshot } from "@/lib/portfolio-service";
import {
  alertConditionMet,
  alertKindLabel,
  alertObservedValue,
  getMarketMetrics,
  type MarketMetrics,
} from "@/lib/watchlist-service";
import type {
  CopyStrategyRecord,
  OrderRecord,
  TradeRecord,
  WatchAlertKind,
} from "@/lib/db/types";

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
  rawTokenAmount?: { tokenAmount?: string; decimals?: number };
}

interface HeliusTransaction {
  signature?: string;
  timestamp?: number;
  type?: string;
  description?: string;
  tokenTransfers?: HeliusTransfer[];
  nativeTransfers?: { fromUserAccount?: string; toUserAccount?: string; amount?: number }[];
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

/* -------------------------------------------------------------------------- */
/*  Watchlist alerts                                                          */
/* -------------------------------------------------------------------------- */

const ALERT_BATCH = 150;

function formatAlertValue(kind: WatchAlertKind, value: number): string {
  if (kind === "price_above" || kind === "price_below") {
    return `$${value >= 1 ? value.toPrecision(6) : value.toPrecision(5)}`;
  }
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

/**
 * Evaluate enabled watchlist alerts against live market metrics. An alert
 * fires on the rising edge of its condition (previous observed value did not
 * satisfy it) so a price that stays above the threshold only notifies once.
 * Every evaluation persists the observed value to arm the next check.
 */
async function processWatchAlerts(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const rows = await store.listActiveWatchAlerts(ALERT_BATCH);
  const result = {
    scanned: rows.length,
    priced: 0,
    triggered: 0,
    updated: 0,
    skipped: 0,
    errors: [] as string[],
  };
  if (rows.length === 0) return result;

  const unique = new Map<string, { chain: string; address: string }>();
  for (const row of rows) {
    const key = `${row.watch.chain}:${row.watch.tokenAddress}`;
    if (!unique.has(key) && unique.size < 60) {
      unique.set(key, { chain: row.watch.chain, address: row.watch.tokenAddress });
    }
  }
  const metrics = await getMarketMetrics([...unique.values()], {
    security: false,
    sparkline: false,
    limit: 60,
  }).catch((): Record<string, MarketMetrics> => ({}));

  for (const { alert, watch } of rows) {
    try {
      const key = `${watch.chain}:${watch.tokenAddress.toLowerCase()}`;
      const observed = metrics[key] ? alertObservedValue(alert.kind, metrics[key]) : null;
      if (observed == null) {
        result.skipped += 1;
        continue;
      }
      result.priced += 1;
      const previous = alert.lastObservedValue;
      const met = alertConditionMet(alert.kind, alert.threshold, observed);
      const wasMet = previous != null && alertConditionMet(alert.kind, alert.threshold, previous);
      if (met && !wasMet) {
        const label =
          watch.symbol ?? watch.name ?? `${watch.tokenAddress.slice(0, 4)}…${watch.tokenAddress.slice(-4)}`;
        const message = `${alertKindLabel(alert.kind)} ${formatAlertValue(alert.kind, alert.threshold)} triggered for ${label} — observed ${formatAlertValue(alert.kind, observed)} on ${watch.chain}.`;
        await store.createWatchAlertEvent({
          alertId: alert.id,
          userId: alert.userId,
          watchId: watch.id,
          kind: alert.kind,
          threshold: alert.threshold,
          observedValue: observed,
          message,
        });
        await store.createNotification({
          userId: alert.userId,
          type: "watchlist",
          title: `Watchlist alert: ${label}`,
          body: message,
          href: `/trade/${watch.chain}/${watch.tokenAddress}`,
        });
        await store.updateWatchAlert(alert.userId, alert.id, {
          lastTriggeredAt: new Date().toISOString(),
          lastObservedValue: observed,
        });
        result.triggered += 1;
      } else if (observed !== previous) {
        await store.updateWatchAlert(alert.userId, alert.id, { lastObservedValue: observed });
        result.updated += 1;
      }
    } catch (error) {
      result.errors.push(`${alert.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Trackers (wallet / token / trader)                                        */
/* -------------------------------------------------------------------------- */

const TRACKER_BATCH = 120;
const TRACKER_COOLDOWN_MS = 60_000;

type TokenConditionKey =
  | "priceAbove"
  | "priceBelow"
  | "marketCapAbove"
  | "marketCapBelow"
  | "volumeAbove"
  | "change24hAbove"
  | "change24hBelow";

const TOKEN_CONDITION_DEFS: Record<
  TokenConditionKey,
  { read: (m: MarketMetrics) => number | null; label: string; unit: "usd" | "pct" }
> = {
  priceAbove: { read: (m) => m.priceUsd, label: "Price above", unit: "usd" },
  priceBelow: { read: (m) => m.priceUsd, label: "Price below", unit: "usd" },
  marketCapAbove: { read: (m) => m.marketCapUsd, label: "Market cap above", unit: "usd" },
  marketCapBelow: { read: (m) => m.marketCapUsd, label: "Market cap below", unit: "usd" },
  volumeAbove: { read: (m) => m.volume24hUsd, label: "24h volume above", unit: "usd" },
  change24hAbove: { read: (m) => m.change24h, label: "24h change above", unit: "pct" },
  change24hBelow: { read: (m) => m.change24h, label: "24h change below", unit: "pct" },
};

function formatMetric(unit: "usd" | "pct", value: number): string {
  if (unit === "pct") return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(3)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${value.toFixed(4)}`;
  return `$${value.toPrecision(4)}`;
}

interface TrackerEventDraft {
  kind: string;
  message: string;
  payload: Record<string, unknown>;
}

async function processTrackers(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const trackers = await store.listEnabledTrackers(TRACKER_BATCH);
  const result = {
    scanned: trackers.length,
    checked: 0,
    events: 0,
    skipped: 0,
    walletNotConfigured: 0,
    errors: [] as string[],
  };
  if (trackers.length === 0) return result;

  const now = Date.now();
  const heliusKey = process.env.HELIUS_API_KEY?.trim();
  const tokenTrackers = trackers.filter((t) => t.entityType === "token");
  const tokenMetrics =
    tokenTrackers.length > 0
      ? await getMarketMetrics(
          tokenTrackers.slice(0, 60).map((t) => ({ chain: t.chain, address: t.address })),
          { security: false, sparkline: false, limit: 60 },
        ).catch((): Record<string, MarketMetrics> => ({}))
      : {};
  const activityCache = new Map<string, HeliusTransaction[] | null>();

  const loadActivity = async (address: string): Promise<HeliusTransaction[] | null> => {
    if (!heliusKey) return null;
    const cacheKey = address.toLowerCase();
    if (activityCache.has(cacheKey)) return activityCache.get(cacheKey) ?? null;
    try {
      const response = await fetch(
        `https://api.helius.xyz/v0/addresses/${encodeURIComponent(address)}/transactions?api-key=${encodeURIComponent(heliusKey)}&limit=15`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error(`Helius returned ${response.status}.`);
      const data = (await response.json()) as HeliusTransaction[];
      const list = Array.isArray(data) ? data : [];
      activityCache.set(cacheKey, list);
      return list;
    } catch {
      activityCache.set(cacheKey, null);
      return null;
    }
  };

  for (const tracker of trackers) {
    if (
      tracker.lastCheckedAt &&
      now - new Date(tracker.lastCheckedAt).getTime() < TRACKER_COOLDOWN_MS
    ) {
      result.skipped += 1;
      continue;
    }
    try {
      const previous = tracker.lastValue ?? {};
      const lastCheckedMs = tracker.lastCheckedAt
        ? new Date(tracker.lastCheckedAt).getTime()
        : new Date(tracker.createdAt).getTime();
      const nextValue: Record<string, unknown> = { ...previous };
      const events: TrackerEventDraft[] = [];
      const label =
        tracker.label ??
        (tracker.entityType === "trader"
          ? `@${tracker.address}`
          : `${tracker.address.slice(0, 4)}…${tracker.address.slice(-4)}`);

      if (tracker.entityType === "token") {
        const key = `${tracker.chain}:${tracker.address.toLowerCase()}`;
        const metrics = tokenMetrics[key] ?? null;
        if (metrics) {
          for (const [keyName, def] of Object.entries(TOKEN_CONDITION_DEFS) as [
            TokenConditionKey,
            (typeof TOKEN_CONDITION_DEFS)[TokenConditionKey],
          ][]) {
            const threshold = tracker.conditions?.[keyName];
            if (typeof threshold !== "number" || !Number.isFinite(threshold)) continue;
            const actual = def.read(metrics);
            if (actual == null || !Number.isFinite(actual)) continue;
            const isAbove = keyName.endsWith("Above");
            const met = isAbove ? actual >= threshold : actual <= threshold;
            const prevActual =
              typeof previous[keyName] === "number" && Number.isFinite(previous[keyName])
                ? (previous[keyName] as number)
                : null;
            const wasMet = prevActual != null && (isAbove ? prevActual >= threshold : prevActual <= threshold);
            nextValue[keyName] = actual;
            if (met && !wasMet) {
              events.push({
                kind: keyName,
                message: `${label}: ${def.label} ${formatMetric(def.unit, threshold)} triggered — observed ${formatMetric(def.unit, actual)}.`,
                payload: { threshold, observed: actual, unit: def.unit },
              });
            }
          }
        }
      } else if (tracker.entityType === "wallet") {
        if (tracker.chain !== "solana") {
          // EVM wallet activity is not indexed by this worker; keep the
          // tracker editable without pretending to check it.
          await store.updateTracker(tracker.userId, tracker.id, {
            lastCheckedAt: new Date().toISOString(),
          });
          result.skipped += 1;
          continue;
        }
        const transactions = await loadActivity(tracker.address);
        if (transactions == null) {
          result.walletNotConfigured += 1;
          result.skipped += 1;
          continue;
        }
        const wallet = tracker.address.toLowerCase();
        const swapsOnly = tracker.conditions?.swapsOnly !== false;
        const minMovement =
          typeof tracker.conditions?.minSolMovement === "number"
            ? (tracker.conditions.minSolMovement as number)
            : null;
        const seen = new Set(
          Array.isArray(previous.seenSignatures)
            ? (previous.seenSignatures as unknown[]).filter((s): s is string => typeof s === "string")
            : [],
        );
        const fresh = transactions
          .filter((tx) => {
            if (!tx.signature || seen.has(tx.signature)) return false;
            return tx.timestamp != null && tx.timestamp * 1000 > lastCheckedMs;
          })
          .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
          .slice(0, 8);
        for (const tx of fresh) {
          if (!tx.signature) continue;
          seen.add(tx.signature);
          const isSwap = (tx.type ?? "").toUpperCase().includes("SWAP");
          if (swapsOnly && !isSwap) continue;
          const solDelta = (tx.nativeTransfers ?? []).reduce((sum, t) => {
            const amount = t.amount ?? 0;
            if (t.fromUserAccount?.toLowerCase() === wallet) return sum - amount;
            if (t.toUserAccount?.toLowerCase() === wallet) return sum + amount;
            return sum;
          }, 0);
          if (minMovement != null && Math.abs(solDelta) < minMovement) continue;
          const movements = new Map<string, "buy" | "sell">();
          for (const transfer of tx.tokenTransfers ?? []) {
            if (!transfer.mint) continue;
            if (transfer.toUserAccount?.toLowerCase() === wallet) movements.set(transfer.mint, "buy");
            else if (transfer.fromUserAccount?.toLowerCase() === wallet) movements.set(transfer.mint, "sell");
          }
          const swapText = [...movements.entries()]
            .slice(0, 3)
            .map(([mint, side]) => `${side === "buy" ? "Bought" : "Sold"} ${mint.slice(0, 6)}…`)
            .join(", ");
          const detail =
            tx.description ??
            (swapText || `${solDelta >= 0 ? "+" : ""}${solDelta.toFixed(4)} SOL`);
          events.push({
            kind: isSwap ? "wallet_swap" : "wallet_tx",
            message: `${label}: new ${isSwap ? "swap" : "transaction"} — ${detail}`,
            payload: {
              signature: tx.signature,
              timestamp: tx.timestamp ?? null,
              type: tx.type ?? null,
              solDelta,
              swaps: [...movements.entries()].map(([mint, side]) => ({ mint, side })),
            },
          });
        }
        nextValue.seenSignatures = [...seen].slice(-40);
      } else if (tracker.entityType === "trader") {
        const profile = await store
          .getProfileByUsername(tracker.address.replace(/^@/, "").toLowerCase())
          .catch(() => null);
        if (profile) {
          if (tracker.conditions?.newCallouts !== false) {
            const callouts = await store.listCallouts({ userId: profile.id, limit: 10 }).catch(() => []);
            for (const callout of callouts) {
              if (new Date(callout.createdAt).getTime() <= lastCheckedMs) continue;
              events.push({
                kind: "trader_callout",
                message: `${label}: new ${callout.direction} callout on ${callout.tokenSymbol ?? `${callout.tokenAddress.slice(0, 4)}…`} (${callout.chain}).`,
                payload: {
                  calloutId: callout.id,
                  chain: callout.chain,
                  tokenAddress: callout.tokenAddress,
                  direction: callout.direction,
                },
              });
            }
          }
          if (tracker.conditions?.newTrades !== false) {
            const trades = await store.listTrades(profile.id, 20).catch(() => []);
            for (const trade of trades) {
              if (trade.status !== "confirmed") continue;
              const at = new Date(trade.confirmedAt ?? trade.createdAt).getTime();
              if (at <= lastCheckedMs) continue;
              events.push({
                kind: "trader_trade",
                message: `${label}: new ${trade.side} — ${trade.tokenSymbol ?? `${trade.tokenAddress.slice(0, 4)}…`} on ${trade.chain}${trade.notionalUsd != null ? ` (${formatMetric("usd", trade.notionalUsd)})` : ""}.`,
                payload: {
                  tradeId: trade.id,
                  chain: trade.chain,
                  tokenAddress: trade.tokenAddress,
                  side: trade.side,
                  notionalUsd: trade.notionalUsd,
                  txHash: trade.txHash,
                },
              });
            }
          }
        }
      }

      for (const event of events.slice(0, 20)) {
        await store.createTrackerEvent({
          trackerId: tracker.id,
          userId: tracker.userId,
          entityType: tracker.entityType,
          chain: tracker.chain,
          address: tracker.address,
          kind: event.kind,
          message: event.message,
          payload: event.payload,
        });
        result.events += 1;
      }
      if (events.length > 0) {
        const first = events[0];
        await store.createNotification({
          userId: tracker.userId,
          type: "tracker",
          title: `Tracker alert: ${label}`,
          body:
            events.length > 1 ? `${first.message} (+${events.length - 1} more)` : first.message,
          href:
            tracker.entityType === "trader"
              ? `/u/${encodeURIComponent(tracker.address)}`
              : tracker.entityType === "token"
                ? `/trade/${tracker.chain}/${tracker.address}`
                : "/social?tab=trackers",
        });
      }
      await store.updateTracker(tracker.userId, tracker.id, {
        lastCheckedAt: new Date().toISOString(),
        lastValue: nextValue,
      });
      result.checked += 1;
    } catch (error) {
      result.errors.push(
        `${tracker.id}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Portfolio snapshots                                                       */
/* -------------------------------------------------------------------------- */

const SNAPSHOT_BATCH = 6;
const SNAPSHOT_INTERVAL_MS = 55 * 60_000;

/**
 * Periodic portfolio snapshot for accounts with linked wallets (at most one
 * per user per ~hour, bounded per worker run to keep RPC fan-out small).
 */
async function processPortfolioSnapshots(store: Awaited<ReturnType<typeof getWorkerStore>>) {
  const userIds = await store.listWalletUserIds(SNAPSHOT_BATCH * 4);
  const result = {
    candidates: userIds.length,
    scanned: 0,
    created: 0,
    skipped: 0,
    errors: [] as string[],
  };
  const sinceIso = new Date(Date.now() - SNAPSHOT_INTERVAL_MS).toISOString();
  for (const userId of userIds) {
    if (result.created >= SNAPSHOT_BATCH) break;
    result.scanned += 1;
    try {
      const recent = await store.listPortfolioSnapshots(userId, sinceIso, 1);
      if (recent.length > 0) {
        result.skipped += 1;
        continue;
      }
      const snapshot = await loadPortfolioSnapshot(store, userId, {
        resolveDecimals: false,
        maxWallets: 4,
        tradeLimit: 400,
        includeFees: false,
      });
      await store.createPortfolioSnapshot({
        userId,
        totalUsd: snapshot.totalUsd,
        realizedPnlUsd: snapshot.pnl.realizedPnlUsd,
        unrealizedPnlUsd: snapshot.pnl.unrealizedPnlUsd,
        pricedWallets: snapshot.pricedWallets,
        positionCount: Object.keys(snapshot.positions).length,
      });
      result.created += 1;
    } catch (error) {
      result.errors.push(`${userId}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return result;
}

async function runJob<T>(
  name: string,
  job: () => Promise<T>,
  failures: string[],
): Promise<T | { error: string }> {
  try {
    return await job();
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    failures.push(`${name}: ${message}`);
    return { error: message };
  }
}

export async function POST(request: Request) {
  const auth = authorized(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const store = await getWorkerStore();
    const startedAt = Date.now();
    const failures: string[] = [];
    const [orders, referrals, copy, treasury, watchAlerts, trackers, snapshots, social] =
      await Promise.all([
        runJob("orders", () => processOrders(store), failures),
        runJob("referrals", () => processReferrals(store), failures),
        runJob("copy", () => processCopyStrategies(store), failures),
        runJob("treasury", () => processTreasuryReconciliation(store), failures),
        runJob("watchAlerts", () => processWatchAlerts(store), failures),
        runJob("trackers", () => processTrackers(store), failures),
        runJob("snapshots", () => processPortfolioSnapshots(store), failures),
        runJob("social", () => warmLeaderboardCache(store), failures),
      ]);
    await store.appendAudit({
      actorId: null,
      action: "worker.run",
      targetType: "system",
      targetId: null,
      metadata: {
        orders,
        referrals,
        copy,
        treasury,
        watchAlerts,
        trackers,
        snapshots,
        social,
        failures,
        durationMs: Date.now() - startedAt,
      },
    });
    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      orders,
      referrals,
      copy,
      treasury,
      watchAlerts,
      trackers,
      snapshots,
      social,
      failures,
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
