import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { canTransition, ORDER_EXECUTION_NOTE, orderSchema, type OrderState } from "@clouds/core";
import { z } from "zod";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  action: z.enum(["cancel"]),
});

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`orders:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const orders = await store.listOrders(user.id);
  return json({ orders, note: ORDER_EXECUTION_NOTE }, meta);
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`orders:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, orderSchema);
  const store = await getStore();

  const wallets = await store.listWallets(user.id);
  const linked = wallets.some(
    (wallet) => wallet.chain === input.chain && wallet.address.toLowerCase() === input.walletAddress.toLowerCase(),
  );
  if (!linked) {
    throw new ApiError(
      422,
      "wallet_not_linked",
      "Link this wallet in Wallets before creating an order. Orders never hold funds, but they must target a wallet you control.",
    );
  }

  if ((input.type === "stop_loss" || input.type === "limit_sell" || input.type === "take_profit") && input.side !== "sell") {
    throw new ApiError(422, "side_mismatch", "Sell-side order types require side=sell.");
  }
  if ((input.type === "limit_buy") && input.side !== "buy") {
    throw new ApiError(422, "side_mismatch", "Limit buy requires side=buy.");
  }

  const order = await store.createOrder({
    userId: user.id,
    chain: input.chain,
    tokenAddress: input.tokenAddress,
    tokenSymbol: null,
    side: input.side,
    type: input.type,
    triggerPriceUsd: input.triggerPriceUsd,
    amount: input.amount,
    amountKind: input.amountKind,
    status: "active",
    slippageBps: input.slippageBps,
    walletAddress: input.walletAddress,
    expiresAt: input.expiresAt ?? null,
    trailingBps: input.trailingBps ?? null,
    dcaIntervalSeconds: input.dcaIntervalSeconds ?? null,
    peakPriceUsd: input.triggerPriceUsd,
    failureReason: null,
    txHash: null,
  });

  await store.appendAudit({
    actorId: user.id,
    action: "order.created",
    targetType: "order",
    targetId: order.id,
    metadata: { type: order.type, chain: order.chain, triggerPriceUsd: order.triggerPriceUsd },
  });

  return json({ order, note: ORDER_EXECUTION_NOTE }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`orders:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Order id is required.");
  await readJson(req, patchSchema);
  const store = await getStore();
  const current = await store.getOrder(id);
  if (!current || current.userId !== user.id) throw new ApiError(404, "not_found", "Order not found.");
  if (!canTransition(current.status as OrderState, "cancelled")) {
    throw new ApiError(409, "cannot_cancel", `An order in state “${current.status}” cannot be cancelled.`);
  }
  const order = await store.updateOrder(user.id, id, { status: "cancelled" });
  return json({ order }, meta);
});
