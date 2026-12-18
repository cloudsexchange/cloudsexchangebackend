-- 0008_terminal_features.sql
-- Watchlist lists/alerts, PNL share cards, server-side trackers, portfolio
-- snapshots, and verified-callout support. All user data tables keep RLS
-- enabled with owner-scoped policies; cross-user reads/writes happen through
-- the service role inside API routes and the internal worker.

-- ---------------------------------------------------------------------------
-- Callouts: verified holding callouts store verification = 'verified'.
-- Keep legacy values readable so existing rows are not lost.
-- ---------------------------------------------------------------------------
alter table public.callouts drop constraint if exists callouts_verification_check;
alter table public.callouts
  add constraint callouts_verification_check
  check (verification in ('idea', 'verified', 'reported', 'wallet_disclosed', 'verified_fill'));

-- ---------------------------------------------------------------------------
-- Watchlist lists, ordering and alerts
-- ---------------------------------------------------------------------------
create table if not exists public.watchlist_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists watchlist_lists_user_idx
  on public.watchlist_lists (user_id, position, created_at);

alter table public.token_watchlists
  add column if not exists list_id uuid references public.watchlist_lists(id) on delete set null;
alter table public.token_watchlists
  add column if not exists position integer not null default 0;

create index if not exists token_watchlists_user_list_idx
  on public.token_watchlists (user_id, list_id, position, created_at);

create table if not exists public.watchlist_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  watch_id uuid not null references public.token_watchlists(id) on delete cascade,
  kind text not null check (kind in ('price_above', 'price_below', 'market_cap_above', 'volume_above')),
  threshold numeric not null check (threshold > 0),
  enabled boolean not null default true,
  last_triggered_at timestamptz,
  last_observed_value numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists watchlist_alerts_user_idx
  on public.watchlist_alerts (user_id, created_at desc);
create index if not exists watchlist_alerts_watch_idx
  on public.watchlist_alerts (watch_id);
create index if not exists watchlist_alerts_enabled_idx
  on public.watchlist_alerts (enabled, updated_at) where enabled = true;

create table if not exists public.watchlist_alert_events (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.watchlist_alerts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  watch_id uuid not null references public.token_watchlists(id) on delete cascade,
  kind text not null,
  threshold numeric not null,
  observed_value numeric not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists watchlist_alert_events_user_idx
  on public.watchlist_alert_events (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- PNL flex cards (public share by unguessable slug, fetched server-side)
-- ---------------------------------------------------------------------------
create table if not exists public.pnl_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  slug text not null unique,
  token_chain text not null,
  token_address text not null,
  token_symbol text,
  token_name text,
  config jsonb not null default '{}'::jsonb,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pnl_cards_user_idx on public.pnl_cards (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Trackers (wallets, tokens, traders) with server-side alert evaluation
-- ---------------------------------------------------------------------------
create table if not exists public.trackers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  entity_type text not null check (entity_type in ('wallet', 'token', 'trader')),
  chain text not null,
  address text not null,
  label text,
  conditions jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  last_checked_at timestamptz,
  last_value jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists trackers_user_entity_key
  on public.trackers (user_id, entity_type, chain, address);
create index if not exists trackers_enabled_idx
  on public.trackers (enabled, last_checked_at) where enabled = true;

create table if not exists public.tracker_events (
  id uuid primary key default gen_random_uuid(),
  tracker_id uuid not null references public.trackers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  entity_type text not null,
  chain text not null,
  address text not null,
  kind text not null,
  message text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists tracker_events_user_idx
  on public.tracker_events (user_id, created_at desc);
create index if not exists tracker_events_tracker_idx
  on public.tracker_events (tracker_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Portfolio snapshots (period PNL and worker refresh history)
-- ---------------------------------------------------------------------------
create table if not exists public.portfolio_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  total_usd numeric,
  realized_pnl_usd numeric,
  unrealized_pnl_usd numeric,
  priced_wallets integer not null default 0,
  position_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists portfolio_snapshots_user_idx
  on public.portfolio_snapshots (user_id, created_at desc);

-- updated_at triggers
drop trigger if exists watchlist_lists_touch on public.watchlist_lists;
create trigger watchlist_lists_touch before update on public.watchlist_lists
  for each row execute function public.touch_updated_at();

drop trigger if exists watchlist_alerts_touch on public.watchlist_alerts;
create trigger watchlist_alerts_touch before update on public.watchlist_alerts
  for each row execute function public.touch_updated_at();

drop trigger if exists pnl_cards_touch on public.pnl_cards;
create trigger pnl_cards_touch before update on public.pnl_cards
  for each row execute function public.touch_updated_at();

drop trigger if exists trackers_touch on public.trackers;
create trigger trackers_touch before update on public.trackers
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.watchlist_lists enable row level security;
alter table public.watchlist_alerts enable row level security;
alter table public.watchlist_alert_events enable row level security;
alter table public.pnl_cards enable row level security;
alter table public.trackers enable row level security;
alter table public.tracker_events enable row level security;
alter table public.portfolio_snapshots enable row level security;

drop policy if exists "watchlist_lists_owner_all" on public.watchlist_lists;
create policy "watchlist_lists_owner_all" on public.watchlist_lists for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "watchlist_alerts_owner_all" on public.watchlist_alerts;
create policy "watchlist_alerts_owner_all" on public.watchlist_alerts for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "watchlist_alert_events_owner_read" on public.watchlist_alert_events;
create policy "watchlist_alert_events_owner_read" on public.watchlist_alert_events for select
  using (user_id = auth.uid());

drop policy if exists "pnl_cards_owner_all" on public.pnl_cards;
create policy "pnl_cards_owner_all" on public.pnl_cards for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "trackers_owner_all" on public.trackers;
create policy "trackers_owner_all" on public.trackers for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "tracker_events_owner_read" on public.tracker_events;
create policy "tracker_events_owner_read" on public.tracker_events for select
  using (user_id = auth.uid());

drop policy if exists "portfolio_snapshots_owner_read" on public.portfolio_snapshots;
create policy "portfolio_snapshots_owner_read" on public.portfolio_snapshots for select
  using (user_id = auth.uid());
