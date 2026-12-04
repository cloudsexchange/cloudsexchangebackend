/** Explicit order lifecycle. Trigger price is never an execution price. */

export const ORDER_STATES = [
  "created",
  "active",
  "triggered",
  "signing",
  "submitted",
  "filled",
  "partially_filled",
  "cancelled",
  "expired",
  "failed",
] as const;

export type OrderState = (typeof ORDER_STATES)[number];

export type OrderType =
  | "limit_buy"
  | "limit_sell"
  | "stop_loss"
  | "take_profit"
  | "trailing_stop"
  | "dca";

export type OrderEventType =
  | "created"
  | "activated"
  | "triggered"
  | "signing_started"
  | "submitted"
  | "confirmed"
  | "partially_filled"
  | "cancelled"
  | "expired"
  | "failed";

const TRANSITIONS: Record<OrderState, readonly OrderState[]> = {
  created: ["active", "cancelled"],
  active: ["triggered", "expired", "cancelled", "failed"],
  triggered: ["signing", "failed", "cancelled"],
  signing: ["submitted", "failed", "cancelled"],
  submitted: ["filled", "partially_filled", "failed"],
  partially_filled: ["filled", "cancelled", "failed"],
  filled: [],
  cancelled: [],
  expired: [],
  failed: [],
};

export function canTransition(from: OrderState, to: OrderState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function isTerminal(state: OrderState): boolean {
  return TRANSITIONS[state].length === 0;
}

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  limit_buy: "Limit buy",
  limit_sell: "Limit sell",
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  trailing_stop: "Trailing stop",
  dca: "DCA",
};

export interface OrderTriggerInput {
  type: OrderType;
  direction: "above" | "below";
  triggerPriceUsd: number;
  currentPriceUsd: number;
  /** Highest price observed since activation, used by trailing stops. */
  peakPriceUsd?: number | null;
  trailingBps?: number | null;
}

export function isTriggered(order: OrderTriggerInput): boolean {
  if (order.type === "trailing_stop") {
    const peak = order.peakPriceUsd ?? order.triggerPriceUsd;
    const floor = peak * (1 - (order.trailingBps ?? 0) / 10_000);
    return order.currentPriceUsd <= floor;
  }
  return order.direction === "above"
    ? order.currentPriceUsd >= order.triggerPriceUsd
    : order.currentPriceUsd <= order.triggerPriceUsd;
}

/** A condition being met does not guarantee liquidity, balance, or execution. */
export const ORDER_EXECUTION_NOTE =
  "A trigger only starts final checks: balance, live quote, slippage, price impact, and wallet authorization are re-validated before signing.";
