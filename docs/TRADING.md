# Trading and fees

## Fee model

The platform fee is **75 basis points** (0.75%). It is defined as an integer
constant in `packages/core` and can be overridden by the database fee schedule.

Rules:

- Fee math uses `bigint` only (`platformFee`, `BPS_DENOMINATOR`). No floating
  point is used for balances, fees, or amounts.
- Solana fees are collected through the Jupiter swap fee account.
- EVM fees are collected through 0x's `swapFeeBps` + `buyFeeRecipient`/fee
  recipient parameters.
- `confirm` verifies the actual on-chain transfer to the treasury before it
  records a fee; it never trusts the quoted estimate.

The treasury address can come from `SOLANA_FEE_ACCOUNT` / `EVM_FEE_RECIPIENT`,
or from the `treasury_wallets` table managed by admins.

## Quote → prepare → confirm

All execution is a three-step server-mediated flow:

1. **`POST /api/v1/trading/quote`**
   Validates the chain, side, amount, and token with Zod. Calls Jupiter (Solana)
   or 0x (EVM), computes the fee, and stores a short-lived quote with its owner.
2. **`POST /api/v1/trading/prepare`**
   Re-loads the quote, verifies the wallet belongs to the quote's chain, builds
   the transaction (Jupiter swap or 0x allowance/quote), and returns it for
   signing. EVM approvals are explicit when required.
3. **`POST /api/v1/trading/confirm`**
   Verifies the transaction signature, waits for confirmation, checks the
   on-chain fee transfer, writes the trade and fee ledger rows, and updates
   portfolio state. The operation is idempotent per signature.

Quotes expire; an expired quote returns `410` with a message asking for a fresh
quote.

## Providers and configuration

### Solana

- Quotes: Jupiter (`lib/trading/jupiter.ts`).
- Signing: injected Phantom/Solflare or a Privy embedded wallet.
- Fee collection requires `SOLANA_FEE_ACCOUNT` (or a treasury row).
- `HELIUS_API_KEY` / `SOLANA_RPC_URL` improve confirmation reliability.

If no fee account is configured, quoting still works and execution is disabled
with the exact missing variable in the UI.

### EVM

- Quotes: 0x Allowance Holder API (`lib/trading/evm.ts`).
- Signing: EIP-1193 injected wallet or Privy embedded wallet.
- Requires `ZEROEX_API_KEY` and `EVM_FEE_RECIPIENT`.
- `swapFeeBps=75` is sent to 0x; the returned quote includes the integrator fee.

Without the key, EVM execution is reported as disabled with the missing
variable; the rest of the app keeps working.

## Order state machine

`packages/core/src/orders.ts` defines:

```
quoted → prepared → signed → submitted → confirmed
                                  ↘ failed / expired / cancelled
```

Transitions are validated centrally. Invalid transitions throw rather than
writing a partial state.

## Limit orders and stop conditions

Limit orders, stop loss, take profit, and trailing variants are stored in
`limit_orders` and evaluated by `services/worker`. The worker can request a
quote and prepare a swap, but **automated signing requires a delegated embedded
wallet session**. Until delegation is enabled, the worker records the trigger
and marks the execution as skipped with a reason; it does not fabricate a fill.

## Copy trading

Copy rules live in `packages/core/src/copy.ts`:

- proportional or fixed sizing,
- max slippage,
- per-trade cap,
- token allow/deny lists,
- cooldown and max open positions.

Detected source-wallet swaps create `copy_events`. Execution follows the same
quote/prepare/confirm flow, so it inherits the same fee and security checks.

## Safety checks before execution

1. Chain and wallet address format validation.
2. Token security lookup (GoPlus/RugCheck) surfaced in the trade panel.
3. Quote freshness and owner checks.
4. Slippage bounds and minimum received verification.
5. Fee recipient verification on confirmation.
6. Rate limiting on quote and prepare endpoints.

These checks reduce risk; they are not a guarantee against malicious tokens.
The UI keeps a visible risk label and never presents a token as safe solely
because a quote succeeded.
