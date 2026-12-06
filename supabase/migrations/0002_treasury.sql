-- ---------------------------------------------------------------------------
-- 0002_treasury.sql — multi-chain treasury & trading fee architecture
--
-- Dedicated per-chain treasury wallets, configurable fee rates, verified
-- on-chain fee records, trade execution records and treasury transfer history.
-- All fee/treasury data is admin/service-role only; users may read their own
-- trading fee records. Nothing here is user-writable.
-- ---------------------------------------------------------------------------

create table if not exists public.treasury_wallets (
  id uuid primary key default gen_random_uuid(),
  chain_id text not null,
  chain_name text,
  address text not null,
  asset text not null default 'native',
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  unique (chain_id, asset, address)
);

create index if not exists treasury_wallets_chain_idx on public.treasury_wallets (chain_id, status);

create table if not exists public.fee_rates (
  id uuid primary key default gen_random_uuid(),
  fee_type text not null default 'trade' check (fee_type in ('trade')),
  fee_rate_bps integer not null check (fee_rate_bps >= 0 and fee_rate_bps <= 10000),
  enabled boolean not null default true,
  effective_from timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists fee_rates_lookup_idx on public.fee_rates (fee_type, enabled, effective_from desc);

create table if not exists public.trade_executions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain_id text not null,
  transaction_hash text not null,
  trade_type text not null check (trade_type in ('buy', 'sell')),
  input_token text not null,
  output_token text not null,
  input_amount text not null,
  gross_output_amount text,
  net_output_amount text,
  execution_status text not null default 'pending' check (execution_status in ('pending', 'confirmed', 'failed')),
  created_at timestamptz not null default now(),
  unique (chain_id, transaction_hash)
);

create index if not exists trade_executions_user_idx on public.trade_executions (user_id, created_at desc);
create index if not exists trade_executions_status_idx on public.trade_executions (execution_status, created_at desc);

create table if not exists public.trading_fees (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid references public.trades(id) on delete set null,
  execution_id uuid references public.trade_executions(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain_id text not null,
  transaction_hash text not null,
  trade_type text not null check (trade_type in ('buy', 'sell')),
  fee_rate_bps integer not null check (fee_rate_bps >= 0 and fee_rate_bps <= 10000),
  fee_token_address text not null,
  fee_token_symbol text,
  fee_amount_base_units text not null,
  fee_usd_value numeric,
  treasury_address text not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'failed', 'void')),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (chain_id, transaction_hash, fee_token_address)
);

create index if not exists trading_fees_user_idx on public.trading_fees (user_id, created_at desc);
create index if not exists trading_fees_chain_idx on public.trading_fees (chain_id, created_at desc);
create index if not exists trading_fees_status_idx on public.trading_fees (status, created_at desc);
create index if not exists trading_fees_token_idx on public.trading_fees (fee_token_address);

create table if not exists public.treasury_transfers (
  id uuid primary key default gen_random_uuid(),
  chain_id text not null,
  token_address text not null,
  amount text not null,
  destination_address text not null,
  transaction_hash text,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'confirmed', 'failed', 'cancelled')),
  initiated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (chain_id, transaction_hash)
);

create index if not exists treasury_transfers_created_idx on public.treasury_transfers (created_at desc);

-- The legacy fee_bps=75 check would block configurable fee rates.
alter table public.trades drop constraint if exists trades_fee_bps_check;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.treasury_wallets enable row level security;
alter table public.fee_rates enable row level security;
alter table public.trade_executions enable row level security;
alter table public.trading_fees enable row level security;
alter table public.treasury_transfers enable row level security;

-- Treasury configuration, fee rates and transfers: admin/service only.
create policy "treasury_wallets_admin" on public.treasury_wallets for all
  using (public.is_admin()) with check (public.is_admin());
create policy "fee_rates_admin" on public.fee_rates for all
  using (public.is_admin()) with check (public.is_admin());
create policy "treasury_transfers_admin" on public.treasury_transfers for all
  using (public.is_admin()) with check (public.is_admin());

-- Users can read their own execution/fee records; nobody writes directly —
-- the server records verified on-chain data with the service role.
create policy "trade_executions_owner_read" on public.trade_executions for select
  using (user_id = auth.uid() or public.is_admin());
create policy "trading_fees_owner_read" on public.trading_fees for select
  using (user_id = auth.uid() or public.is_admin());
