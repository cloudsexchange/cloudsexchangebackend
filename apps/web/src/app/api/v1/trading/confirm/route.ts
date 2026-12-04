import { z } from "zod";
import { withApi, json, readJson, ApiError } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getStoredQuote } from "@/lib/trading";
import { confirmEvm, confirmSolana } from "@/lib/trading/confirm";
import { CLOUDS_FEE_BPS, BPS_DENOMINATOR, platformFee } from "@clouds/core";

export const dynamic = "force-dynamic";

const schema = z.object({
  quoteId: z.string().min(1).max(200),
  txHash: z.string().trim().min(40).max(160),
  walletAddress: z.string().trim().min(20).max(100),
});

export const POST = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  const input = await readJson(req, schema);
  const stored = await getStoredQuote(input.quoteId);
  if (!stored) throw new ApiError(410, "quote_expired", "This quote expired before the trade was recorded.");
  const quote = stored.view;
  if (stored.walletAddress && stored.walletAddress.toLowerCase() !== input.walletAddress.toLowerCase()) {
    throw new ApiError(403, "wallet_mismatch", "This quote was created for a different wallet.");
  }

  const store = await getStore();
  const existing = await store.getTradeByTx(user.id, input.txHash);
  if (existing) {
    return json({ trade: existing, fee: null, idempotent: true }, meta);
  }

  const confirmation =
    quote.chain === "solana"
      ? await confirmSolana(input.txHash, quote.outputMint, input.walletAddress)
      : await confirmEvm(quote.chain, input.txHash, quote.outputMint, input.walletAddress);

  const trade = await store.createTrade({
    userId: user.id,
    walletAddress: input.walletAddress,
    chain: quote.chain,
    txHash: input.txHash,
    side: quote.side,
    tokenAddress: quote.side === "buy" ? quote.outputMint : quote.inputMint,
    tokenSymbol: quote.side === "buy" ? quote.outputSymbol : quote.inputSymbol,
    inputMint: quote.inputMint,
    outputMint: quote.outputMint,
    inputAmount: quote.inputAmount,
    outputAmount: confirmation.receivedAmount ?? quote.outputAmount,
    notionalUsd: quote.notionalUsd,
    feeUsdCents: null,
    feeBps: Number(CLOUDS_FEE_BPS),
    status: confirmation.status,
    error: confirmation.error,
  });

  let fee = null;
  if (confirmation.status === "confirmed" && quote.notionalUsd != null && quote.notionalUsd > 0) {
    const grossCents = BigInt(Math.round(quote.notionalUsd * 100));
    const feeCents = platformFee(grossCents, CLOUDS_FEE_BPS);
    fee = await store.recordFee({
      userId: user.id,
      tradeId: trade.id,
      chain: quote.chain,
      txHash: input.txHash,
      grossNotionalUsdCents: grossCents.toString(),
      feeUsdCents: feeCents.toString(),
      feeAsset: "USD",
      feeBps: Number(CLOUDS_FEE_BPS),
      basis: "Quote notional at signing × 75 bps, floor-rounded to the cent. The on-chain aggregator fee is the authoritative collected amount when a platform fee account is configured.",
      status: "collected",
    });
    await store.updateTrade(trade.id, {
      status: "confirmed",
      confirmedAt: new Date().toISOString(),
      feeUsdCents: feeCents.toString(),
      outputAmount: confirmation.receivedAmount ?? quote.outputAmount,
      notionalUsd: quote.notionalUsd,
    });

    const attribution = (await store.listAttributions(user.id)).length;
    if (attribution === 0) {
      // no-op: referred users get their attribution processed by the worker
    }

    await store.createNotification({
      userId: user.id,
      type: "trade",
      title: `${quote.side === "buy" ? "Buy" : "Sell"} confirmed · ${quote.side === "buy" ? quote.outputSymbol ?? "token" : quote.inputSymbol ?? "token"}`,
      body: `Notional ${quote.notionalUsd.toFixed(2)} USD · platform fee ${(Number(feeCents) / 100).toFixed(2)} USD (0.75%).`,
      href: "/portfolio",
    });
  } else if (confirmation.status === "failed") {
    await store.updateTrade(trade.id, { status: "failed", error: confirmation.error });
  }

  await store.appendAudit({
    actorId: user.id,
    action: "trade.confirmed",
    targetType: "trade",
    targetId: trade.id,
    metadata: {
      chain: quote.chain,
      txHash: input.txHash,
      status: confirmation.status,
      feeBps: Number(CLOUDS_FEE_BPS),
      basisPointsDenominator: BPS_DENOMINATOR.toString(),
    },
  });

  return json(
    {
      trade: { ...trade, status: confirmation.status },
      fee,
      confirmation,
      idempotent: false,
      note:
        confirmation.status === "pending"
          ? "The transaction is not final yet. Refresh in a few seconds; no fee is recorded until the chain confirms it."
          : null,
    },
    meta,
    201,
  );
});
