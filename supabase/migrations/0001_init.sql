-- Clouds Exchange initial schema
-- PostgreSQL / Supabase. All application tables use RLS; the server worker
-- uses the service role and is the only cross-user reader.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- Identity and profiles
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  -- Email belongs to auth.users. It is intentionally not duplicated in a
  -- publicly readable table.
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  avatar_url text,
  bio text,
  role text not null default 'user' check (role in ('user', 'moderator', 'admin')),
  auth_mode text not null default 'supabase' check (auth_mode in ('supabase', 'local')),
  public_profile boolean not null default true,
  public_wallets boolean not null default false,
  public_activity boolean not null default true,
  settings jsonb not null default '{}'::jsonb,
  notification_preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_username_idx on public.profiles (lower(username));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
  candidate text;
  suffix int := 0;
begin
  base_username := lower(regexp_replace(
    coalesce(new.raw_user_meta_data ->> 'username', split_part(coalesce(new.email, 'trader'), '@', 1)),
    '[^a-z0-9_]', '', 'g'
  ));
  if length(base_username) < 3 then
    base_username := 'trader';
  end if;
  candidate := left(base_username, 24);
  while exists (select 1 from public.profiles where username = candidate) loop
    suffix := suffix + 1;
    candidate := left(base_username, 20) || suffix::text;
  end loop;

  insert into public.profiles (id, username, display_name, auth_mode)
  values (
    new.id,
    candidate,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'Trader'), '@', 1)),
    'supabase'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Social
-- ---------------------------------------------------------------------------

create table if not exists public.callouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  token_address text not null,
  token_symbol text,
  token_name text,
  direction text not null check (direction in ('bullish', 'bearish', 'informational')),
  entry_price_usd numeric,
  market_cap_usd_at_callout numeric,
  target_price_usd numeric,
  stop_price_usd numeric,
  horizon text,
  thesis text not null check (char_length(thesis) between 1 and 2000),
  tags text[] not null default '{}',
  tx_hash text,
  wallet_address text,
  verification text not null default 'idea' check (verification in ('idea', 'wallet_disclosed', 'verified_fill')),
  visibility text not null default 'public' check (visibility in ('public', 'followers', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_price_usd numeric,
  edited boolean not null default false
);

create index if not exists callouts_user_idx on public.callouts (user_id, created_at desc);
create index if not exists callouts_token_idx on public.callouts (chain, lower(token_address));
create index if not exists callouts_created_idx on public.callouts (created_at desc);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);

create table if not exists public.post_likes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  callout_id uuid not null references public.callouts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, callout_id)
);

create table if not exists public.post_bookmarks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  callout_id uuid not null references public.callouts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, callout_id)
);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  callout_id uuid not null references public.callouts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.post_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1200),
  created_at timestamptz not null default now()
);

create index if not exists post_comments_callout_idx on public.post_comments (callout_id, created_at);

create table if not exists public.social_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('callout', 'comment', 'profile', 'wallet')),
  target_id text not null,
  reason text not null check (char_length(reason) between 3 and 120),
  detail text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Account data
-- ---------------------------------------------------------------------------

create table if not exists public.token_watchlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  token_address text not null,
  symbol text,
  name text,
  note text,
  created_at timestamptz not null default now(),
  unique (user_id, chain, token_address)
);

create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  address text not null,
  label text,
  provider text not null default 'external' check (provider in ('external', 'embedded')),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, chain, address)
);

create index if not exists wallets_user_idx on public.wallets (user_id);

create table if not exists public.limit_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chain text not null,
  token_address text not null,
  token_symbol text,
  side text not null check (side in ('buy', 'sell')),
  type text not null check (type in ('limit_buy', 'limit_sell', 'stop_loss', 'take_profit', 'trailing_stop', 'dca')),
  trigger_price_usd numeric not null check (trigger_price_usd > 0),
  amount text not null,
  amount_kind text not null default 'usd' check (amount_kind in ('usd', 'token', 'percent')),
  status text not null default 'created'
    check (status in ('created', 'active', 'triggered', 'signing', 'submitted', 'filled', 'partially_filled', 'cancelled', 'expired', 'failed')),
  slippage_bps integer not null,
  wallet_address text not null,
  expires_at timestamptz,
  trailing_bps integer,
  dca_interval_seconds integer,
  peak_price_usd numeric,
  failure_reason text,
  tx_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists limit_orders_active_idx on public.limit_orders (status, updated_at);

create table if not exists public.copy_strategies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  tracked_wallet text not null,
  chain text not null,
  wallet_address text not null,
  status text not null default 'active' check (status in ('active', 'paused', 'stopped')),
  rules jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_event_at timestamptz
);

create index if not exists copy_strategies_active_idx on public.copy_strategies (status, updated_at);

create table if not exists public.copy_events (
  id uuid primary key default gen_random_uuid(),
  strategy_id uuid not null references public.copy_strategies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_tx_hash text not null,
  side text not null check (side in ('buy', 'sell')),
  token_address text not null,
  decision text not null check (decision in ('mirrored', 'skipped', 'failed')),
  reason text not null,
  notional_usd numeric,
  tx_hash text,
  created_at timestamptz not null default now(),
  unique (strategy_id, source_tx_hash)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  href text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Referrals
-- ---------------------------------------------------------------------------

create table if not exists public.referral_codes (
  code text primary key,
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_attributions (
  id uuid primary key default gen_random_uuid(),
  code text not null references public.referral_codes(code) on delete restrict,
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referred_user_id uuid not null unique references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'qualified', 'rejected')),
  created_at timestamptz not null default now(),
  check (referrer_id <> referred_user_id)
);

create table if not exists public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  attribution_id uuid not null references public.referral_attributions(id) on delete cascade,
  fee_id uuid not null unique,
  reward_cents text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'paid', 'void')),
  created_at timestamptz not null default now()
);

create index if not exists referral_rewards_referrer_idx on public.referral_rewards (referrer_id, created_at desc);

create table if not exists public.referral_program_rules (
  id text primary key default 'default',
  reward_bps integer not null default 2000 check (reward_bps between 0 and 10000),
  duration_days integer not null default 365 check (duration_days between 1 and 3650),
  min_fee_usd_cents text not null default '0',
  payout_threshold_cents text not null default '5000',
  updated_at timestamptz not null default now()
);

insert into public.referral_program_rules (id)
values ('default')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Trading, fees and audit
-- ---------------------------------------------------------------------------

create table if not exists public.trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  wallet_address text not null,
  chain text not null,
  tx_hash text not null,
  side text not null check (side in ('buy', 'sell')),
  token_address text not null,
  token_symbol text,
  input_mint text not null,
  output_mint text not null,
  input_amount text not null,
  output_amount text,
  notional_usd numeric,
  fee_usd_cents text,
  fee_bps integer not null default 75 check (fee_bps = 75),
  status text not null check (status in ('pending', 'confirmed', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unique (user_id, tx_hash)
);

create index if not exists trades_user_idx on public.trades (user_id, created_at desc);

create table if not exists public.fee_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  trade_id uuid not null references public.trades(id) on delete cascade,
  chain text not null,
  tx_hash text not null,
  gross_notional_usd_cents text not null,
  fee_usd_cents text not null,
  fee_asset text not null default 'USD',
  fee_bps integer not null default 75 check (fee_bps = 75),
  basis text not null,
  status text not null check (status in ('pending', 'collected', 'refunded', 'void')),
  created_at timestamptz not null default now(),
  unique (user_id, tx_hash)
);

create index if not exists fee_ledger_created_idx on public.fee_ledger (created_at desc);

alter table public.referral_rewards
  drop constraint if exists referral_rewards_fee_id_fkey;
alter table public.referral_rewards
  add constraint referral_rewards_fee_id_fkey
  foreign key (fee_id) references public.fee_ledger(id) on delete cascade;

create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_events_created_idx on public.audit_events (created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists callouts_touch on public.callouts;
create trigger callouts_touch before update on public.callouts
  for each row execute function public.touch_updated_at();

drop trigger if exists limit_orders_touch on public.limit_orders;
create trigger limit_orders_touch before update on public.limit_orders
  for each row execute function public.touch_updated_at();

drop trigger if exists copy_strategies_touch on public.copy_strategies;
create trigger copy_strategies_touch before update on public.copy_strategies
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.callouts enable row level security;
alter table public.follows enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_bookmarks enable row level security;
alter table public.post_comments enable row level security;
alter table public.social_reports enable row level security;
alter table public.token_watchlists enable row level security;
alter table public.wallets enable row level security;
alter table public.limit_orders enable row level security;
alter table public.copy_strategies enable row level security;
alter table public.copy_events enable row level security;
alter table public.notifications enable row level security;
alter table public.referral_codes enable row level security;
alter table public.referral_attributions enable row level security;
alter table public.referral_rewards enable row level security;
alter table public.referral_program_rules enable row level security;
alter table public.trades enable row level security;
alter table public.fee_ledger enable row level security;
alter table public.audit_events enable row level security;

-- profiles
create policy "profiles_public_read" on public.profiles for select
  using (public_profile = true or id = auth.uid() or public.is_admin());
create policy "profiles_insert_self" on public.profiles for insert
  with check (id = auth.uid());
create policy "profiles_update_self" on public.profiles for update
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- callouts
create policy "callouts_public_read" on public.callouts for select
  using (
    user_id = auth.uid()
    or public.is_admin()
    or (
      visibility = 'public'
      and exists (select 1 from public.profiles p where p.id = user_id and p.public_profile = true)
    )
  );
create policy "callouts_insert_self" on public.callouts for insert
  with check (user_id = auth.uid());
create policy "callouts_update_self" on public.callouts for update
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy "callouts_delete_self" on public.callouts for delete
  using (user_id = auth.uid() or public.is_admin());

-- follows
create policy "follows_public_read" on public.follows for select using (true);
create policy "follows_insert_self" on public.follows for insert with check (follower_id = auth.uid());
create policy "follows_delete_self" on public.follows for delete using (follower_id = auth.uid());

-- likes / bookmarks
create policy "likes_public_read" on public.post_likes for select using (true);
create policy "likes_insert_self" on public.post_likes for insert with check (user_id = auth.uid());
create policy "likes_delete_self" on public.post_likes for delete using (user_id = auth.uid());

create policy "bookmarks_owner_read" on public.post_bookmarks for select using (user_id = auth.uid());
create policy "bookmarks_insert_self" on public.post_bookmarks for insert with check (user_id = auth.uid());
create policy "bookmarks_delete_self" on public.post_bookmarks for delete using (user_id = auth.uid());

-- comments
create policy "comments_public_read" on public.post_comments for select
  using (
    exists (
      select 1 from public.callouts c
      where c.id = callout_id
        and (c.visibility = 'public' or c.user_id = auth.uid() or public.is_admin())
    )
  );
create policy "comments_insert_self" on public.post_comments for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.callouts c
      where c.id = callout_id
        and (c.visibility = 'public' or c.user_id = auth.uid())
    )
  );
create policy "comments_delete_self" on public.post_comments for delete
  using (user_id = auth.uid() or public.is_admin());

-- reports
create policy "reports_insert_self" on public.social_reports for insert with check (reporter_id = auth.uid());
create policy "reports_admin_read" on public.social_reports for select using (public.is_admin());
create policy "reports_admin_update" on public.social_reports for update
  using (public.is_admin()) with check (public.is_admin());

-- owner-only account tables
create policy "watchlists_owner_all" on public.token_watchlists for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "wallets_owner_all" on public.wallets for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "orders_owner_all" on public.limit_orders for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "strategies_owner_all" on public.copy_strategies for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "copy_events_owner_read" on public.copy_events for select using (user_id = auth.uid());
create policy "copy_events_owner_insert" on public.copy_events for insert with check (user_id = auth.uid());

create policy "notifications_owner_all" on public.notifications for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "referral_codes_self_read" on public.referral_codes for select
  using (user_id = auth.uid());
create policy "referral_codes_self_insert" on public.referral_codes for insert
  with check (user_id = auth.uid());

create policy "attributions_referrer_read" on public.referral_attributions for select
  using (referrer_id = auth.uid() or referred_user_id = auth.uid());
create policy "attributions_signup_insert" on public.referral_attributions for insert
  with check (referred_user_id = auth.uid());

create policy "rewards_referrer_read" on public.referral_rewards for select
  using (referrer_id = auth.uid());

create policy "program_public_read" on public.referral_program_rules for select using (true);

create policy "trades_owner_read" on public.trades for select using (user_id = auth.uid());
create policy "trades_owner_insert" on public.trades for insert with check (user_id = auth.uid());
create policy "trades_owner_update" on public.trades for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "fees_owner_read" on public.fee_ledger for select using (user_id = auth.uid());
create policy "fees_owner_insert" on public.fee_ledger for insert with check (user_id = auth.uid());

create policy "audit_admin_read" on public.audit_events for select using (public.is_admin());
create policy "audit_actor_insert" on public.audit_events for insert
  with check (actor_id = auth.uid() or public.is_admin());
