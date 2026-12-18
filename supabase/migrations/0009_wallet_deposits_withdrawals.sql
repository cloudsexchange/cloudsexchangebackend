-- 0009_wallet_deposits_withdrawals.sql
-- Deposit and withdrawal records for the Clouds embedded wallet system.
-- All tables are RLS-protected and owner-scoped. The server worker (service
-- role) is the only cross-user writer, ensuring deposits/withdrawals are
-- server-authoritative and idempotent.

-- ---------------------------------------------------------------------------
-- Deposits — incoming funds to a user's embedded wallet address
-- ---------------------------------------------------------------------------

create table if not exists public.deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  token_address text, -- null for native assets
  token_symbol text not null,
  token_name text,
  token_decimals integer not null default 18,
  amount text not null, -- base units as string, avoids float drift
  amount_usd numeric,
  to_address text not null, -- the user's embedded wallet deposit address
  tx_hash text not null,
  block_number bigint,
  confirmations integer not null default 0,
  required_confirmations integer not null default 1,
  status text not null default 'pending'
    check (status in ('pending', 'detected', 'confirmed', 'failed', 'reversed')),
  idempotency_key text not null unique, -- prevents duplicate credits from webhooks/reorgs
  credited boolean not null default false, -- balance has been updated
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create index if not exists deposits_user_idx on public.deposits (user_id, created_at desc);
create index if not exists deposits_status_idx on public.deposits (status, created_at);
create index if not exists deposits_idempotency_idx on public.deposits (idempotency_key);
create index if not exists deposits_tx_idx on public.deposits (chain, tx_hash);
create index if not exists deposits_to_address_idx on public.deposits (to_address);

-- ---------------------------------------------------------------------------
-- Withdrawals — outgoing funds from a user's embedded wallet
-- ---------------------------------------------------------------------------

create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  token_address text, -- null for native assets
  token_symbol text not null,
  token_name text,
  token_decimals integer not null default 18,
  amount text not null, -- base units as string
  fee_amount text not null default '0', -- network fee in base units
  fee_asset text not null default 'native', -- e.g. 'ETH', 'SOL', 'TRX'
  amount_usd numeric,
  fee_usd numeric,
  from_address text not null, -- user's embedded wallet address
  to_address text not null, -- external destination
  tx_hash text, -- populated after broadcast
  status text not null default 'pending'
    check (status in ('pending', 'broadcasting', 'confirmed', 'failed', 'stuck')),
  idempotency_key text not null unique, -- prevents duplicate submissions
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create index if not exists withdrawals_user_idx on public.withdrawals (user_id, created_at desc);
create index if not exists withdrawals_status_idx on public.withdrawals (status, created_at);
create index if not exists withdrawals_idempotency_idx on public.withdrawals (idempotency_key);
create index if not exists withdrawals_tx_idx on public.withdrawals (chain, tx_hash) where tx_hash is not null;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------

drop trigger if exists deposits_touch on public.deposits;
create trigger deposits_touch before update on public.deposits
  for each row execute function public.touch_updated_at();

drop trigger if exists withdrawals_touch on public.withdrawals;
create trigger withdrawals_touch before update on public.withdrawals
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.deposits enable row level security;
alter table public.withdrawals enable row level security;

create policy "deposits_owner_all" on public.deposits for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "withdrawals_owner_all" on public.withdrawals for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
