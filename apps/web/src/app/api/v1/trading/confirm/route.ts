import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getStoredQuote } from "@/lib/trading";
import { confirmEvm, confirmSolana } from "@/lib/trading/confirm";
import { tokenDecimals } from "@/lib/trading/decimals";
import { tokenPrices } from "@/lib/market/prices";
import { evmFeeRecipient, solanaFeeAccount, treasuryAddress } from "@/lib/treasury";
import { CLOUDS_FEE_BPS, BPS_DENOMINATOR, platformFee } from "@clouds/core";

export const dynamic = "force-dynamic";

const schema = z.object({
  quoteId: z.string().min(1).max(200),
  txHash: z.string().trim().min(40).max(160),
  walletAddress: z.string().trim().min(20).max(100),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`trading:confirm:${clientIp(req)}`, 20, 60, meta);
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

  // Resolve the treasury that should receive the platform fee so the
  // confirmation can verify the actual on-chain transfer — never trust the
  // quote's estimated amount as the collected fee.
  const feeRoute =
    quote.chain === "solana"
      ? await solanaFeeAccount(quote.outputMint)
      : null;
  const evmRecipient =
    quote.chain === "solana" ? null : await evmFeeRecipient(quote.chain);
  const treasury =
    quote.chain === "solana"
      ? await treasuryAddress("solana")
      : evmRecipient
        ? { address: evmRecipient.address, source: evmRecipient.source }
        : null;

  // The transaction must have been mined around the time this quote was
  // issued — quotes live 45s, so allow a small skew window on either side.
  const confirmWindow = {
    notBefore: new Date(quote.createdAt).getTime() - 120_000,
    notAfter: Date.now() + 120_000,
  };

  const confirmation =
    quote.chain === "solana"
      ? await confirmSolana(input.txHash, quote.outputMint, input.walletAddress, feeRoute?.treasuryOwner || null, confirmWindow)
      : await confirmEvm(
          quote.chain,
          input.txHash,
          quote.outputMint,
          input.walletAddress,
          evmRecipient?.address ?? null,
          quote.outputMint,
          confirmWindow,
        );

  if (confirmation.mismatch) {
    throw new ApiError(
      422,
      "transaction_mismatch",
      "This transaction was not sent by the quoted wallet inside the quote window. It cannot be recorded as this trade.",
    );
  }

  let trade;
  try {
    trade = await store.createTrade({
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
      feeBps: quote.feeBps,
      status: confirmation.status,
      error: confirmation.error,
    });
  } catch (error) {
    // Concurrent confirms of the same txHash race past the pre-check; the
    // unique (user_id, tx_hash) constraint rejects the loser. Treat it as the
    // idempotent replay it is instead of a 500.
    const message = error instanceof Error ? error.message : String(error);
    if (/duplicate|unique|23505/i.test(message)) {
      const raced = await store.getTradeByTx(user.id, input.txHash);
      if (raced) return json({ trade: raced, fee: null, idempotent: true }, meta);
    }
    throw error;
  }

  // Verified execution record — deduplicated on (chain, tx hash).
  const execution = await store.recordTradeExecution({
    userId: user.id,
    chainId: quote.chain,
    transactionHash: input.txHash,
    tradeType: quote.side,
    inputToken: quote.inputMint,
    outputToken: quote.outputMint,
    inputAmount: quote.inputAmount,
    grossOutputAmount: quote.outputAmount,
    netOutputAmount: confirmation.receivedAmount ?? quote.outputAmount,
    executionStatus: confirmation.status,
  });

  let fee = null;
  if (confirmation.status === "confirmed") {
    const feeTokenAddress = confirmation.feeToken ?? quote.outputMint;
    const feeDecimals =
      feeTokenAddress === quote.outputMint
        ? quote.outputDecimals
        : await tokenDecimals(quote.chain, feeTokenAddress);
    const feeAmountBase = confirmation.feeAmount ?? quote.feeAmount;
    const feeHuman = feeDecimals != null ? Number(feeAmountBase) / 10 ** feeDecimals : null;
    const prices = await tokenPrices([feeTokenAddress]);
    const feeUsd =
      feeHuman != null && prices[feeTokenAddress]?.usd != null
        ? feeHuman * prices[feeTokenAddress]!.usd!
        : quote.feeUsd;

    if (treasury) {
      const verified = confirmation.feeAmount != null;
      fee = await store.recordTradingFee({
        tradeId: trade.id,
        executionId: execution.id,
        userId: user.id,
        chainId: quote.chain,
        transactionHash: input.txHash,
        tradeType: quote.side,
        feeRateBps: quote.feeBps,
        feeTokenAddress,
        feeTokenSymbol:
          feeTokenAddress === quote.outputMint
            ? quote.outputSymbol
            : feeTokenAddress === quote.inputMint
              ? quote.inputSymbol
              : null,
        feeAmountBaseUnits: feeAmountBase,
        feeUsdValue: feeUsd,
        treasuryAddress: treasury.address,
        status: verified ? "confirmed" : "pending",
      });
    }

    if (quote.notionalUsd != null && quote.notionalUsd > 0) {
      const grossCents = BigInt(Math.round(quote.notionalUsd * 100));
      const feeCents = platformFee(grossCents, BigInt(quote.feeBps));
      await store.recordFee({
        userId: user.id,
        tradeId: trade.id,
        chain: quote.chain,
        txHash: input.txHash,
        grossNotionalUsdCents: grossCents.toString(),
        feeUsdCents: feeCents.toString(),
        feeAsset: "USD",
        feeBps: quote.feeBps,
        basis: `Quote notional at signing × ${quote.feeBps} bps, floor-rounded to the cent. ${confirmation.feeAmount != null ? "Amount verified on-chain from the treasury transfer." : "On-chain fee amount pending reconciliation."}`,
        // "collected" is reserved for fees actually observed on-chain; an
        // unverified estimate stays "accrued" until reconciliation confirms it.
        status: confirmation.feeAmount != null ? "collected" : "accrued",
      });
      await store.updateTrade(trade.id, {
        status: "confirmed",
        confirmedAt: new Date().toISOString(),
        feeUsdCents: feeCents.toString(),
        outputAmount: confirmation.receivedAmount ?? quote.outputAmount,
        notionalUsd: quote.notionalUsd,
      });

      await store.createNotification({
        userId: user.id,
        type: "trade",
        title: `${quote.side === "buy" ? "Buy" : "Sell"} confirmed · ${quote.side === "buy" ? quote.outputSymbol ?? "token" : quote.inputSymbol ?? "token"}`,
        body: `Notional ${quote.notionalUsd.toFixed(2)} USD · platform fee ${(Number(feeCents) / 100).toFixed(2)} USD (${(quote.feeBps / 100).toFixed(2)}%).`,
        href: "/portfolio",
      });
    }
  } else if (confirmation.status === "failed") {
    await store.updateTrade(trade.id, { status: "failed", error: confirmation.error });
    await store.recordTradingFee({
      tradeId: trade.id,
      executionId: execution.id,
      userId: user.id,
      chainId: quote.chain,
      transactionHash: input.txHash,
      tradeType: quote.side,
      feeRateBps: quote.feeBps,
      feeTokenAddress: quote.outputMint,
      feeTokenSymbol: quote.outputSymbol,
      feeAmountBaseUnits: "0",
      feeUsdValue: null,
      treasuryAddress: treasury?.address ?? "unconfigured",
      status: "void",
    });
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
      feeBps: quote.feeBps,
      feeVerifiedOnChain: confirmation.feeAmount != null,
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
