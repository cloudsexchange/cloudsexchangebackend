# Database

Production identity and persistence use Supabase (PostgreSQL + Auth). The app
also ships a local JSON store and signed-cookie auth for development, selected
when Supabase environment variables are absent.

## Migrations

Run in order from `supabase/migrations`:

1. `0001_init.sql` — identity, social, wallets, orders, copy trading, referrals,
   trades, fees, audit, and RLS policies.
2. `0002_treasury.sql` — treasury wallets, fee schedule, executions, trading
   fees, and treasury transfers.

Apply with the Supabase CLI (`supabase db push`) or by executing the SQL in the
dashboard. Migrations are idempotent (`if not exists`), but should be applied in
order.

## Tables by area

### Identity

- `profiles` — username, display name, role, auth mode, privacy flags, settings.
  Email stays in `auth.users` and is never duplicated into a public table.
- `wallets` — linked wallet addresses, chain, embedded flag, custody metadata.
  **No private keys, mnemonics, or recovery secrets are stored here.**

### Social

- `callouts`, `follows`, `post_likes`, `post_bookmarks`, `post_comments`,
  `social_reports`.

### Trading

- `trades` — executed trades.
- `fee_ledger` — collected fees.
- `limit_orders` — limit/stop/trailing instructions.
- `copy_strategies`, `copy_events` — copy-trading configuration and detected
  source swaps.
- `trade_executions`, `trading_fees` — execution attempts and fee detail.
- `treasury_wallets`, `fee_rates`, `treasury_transfers` — treasury and fee
  configuration / reconciliation.

### Product

- `token_watchlists`, `notifications`, `referral_codes`,
  `referral_attributions`, `referral_rewards`, `referral_program_rules`,
  `audit_events`.

## Row-level security

Every application table has RLS enabled. Policies follow three patterns:

1. **Public read** for profiles (when `public_profile`), callouts, follows,
   comments, likes, referral rules.
2. **Owner-only** for wallets, watchlists, orders, strategies, bookmarks,
   notifications, trades, fees, and referral codes/rewards.
3. **Admin-only** for moderation and treasury tables, using `public.is_admin()`.

The server uses the service-role key only in trusted server code and the worker.
Client components never receive it.

## Local fallback

`lib/store` writes JSON to a local data directory when Supabase is not
configured. It mirrors the same interfaces so development does not require a
database. It is **not** suitable for production: no RLS, no concurrency control,
and no multi-instance safety.

## Migration rules

- Additive first: new nullable columns, then backfill, then constraints.
- Never drop a column that a running worker still reads.
- Fee and balance columns are `numeric`/`bigint`, never `float`.
- Add an index for every foreign key used in a list query.
- Write a down-migration or a documented manual rollback for destructive work.
