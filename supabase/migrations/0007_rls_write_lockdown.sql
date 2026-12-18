-- 0007_rls_write_lockdown.sql
--
-- Financial and referral records must only be written by the API through the
-- service-role client. Previously, owner INSERT/UPDATE policies let any
-- authenticated user call PostgREST directly with their JWT and fabricate
-- trades, fee-ledger entries, orders, copy events, notifications, and
-- self-referral attributions — bypassing every server-side validation
-- (wallet linkage, quote binding, fee verification).
--
-- Reads are unchanged: owners keep SELECT on their own rows. All application
-- writes already flow through SupabaseStore, which now prefers the
-- service-role client (SUPABASE_SERVICE_ROLE_KEY) for writes.
--
-- User-generated content tables (callouts, comments, likes, follows,
-- bookmarks, watchlists, wallets, reports) keep their owner-write policies:
-- those rows only ever affect the writer's own account.

-- ---------------------------------------------------------------------------
-- limit_orders: users may read their own orders; writes are API-only.
-- ---------------------------------------------------------------------------
drop policy if exists "orders_owner_all" on public.limit_orders;
create policy "orders_owner_read" on public.limit_orders for select
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- copy_strategies / copy_events
-- ---------------------------------------------------------------------------
drop policy if exists "strategies_owner_all" on public.copy_strategies;
create policy "strategies_owner_read" on public.copy_strategies for select
  using (user_id = auth.uid());

drop policy if exists "copy_events_owner_insert" on public.copy_events;

-- ---------------------------------------------------------------------------
-- notifications: read + mark-read go through the API now.
-- ---------------------------------------------------------------------------
drop policy if exists "notifications_owner_all" on public.notifications;
create policy "notifications_owner_read" on public.notifications for select
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- referral_attributions: signup attribution is created server-side only, so a
-- user cannot attribute themselves to an arbitrary code after the fact.
-- ---------------------------------------------------------------------------
drop policy if exists "attributions_signup_insert" on public.referral_attributions;

-- ---------------------------------------------------------------------------
-- trades / fee_ledger: the highest-value targets. Trade rows and fee ledger
-- entries are written exclusively by the confirm/worker paths after on-chain
-- verification.
-- ---------------------------------------------------------------------------
drop policy if exists "trades_owner_insert" on public.trades;
drop policy if exists "trades_owner_update" on public.trades;

drop policy if exists "fees_owner_insert" on public.fee_ledger;

-- The application status vocabulary (accrued/waived/failed) was wider than the
-- original check constraint, which would have rejected legitimate writes.
alter table public.fee_ledger drop constraint if exists fee_ledger_status_check;
alter table public.fee_ledger add constraint fee_ledger_status_check
  check (status in ('pending', 'accrued', 'collected', 'refunded', 'void', 'waived', 'failed'));

-- ---------------------------------------------------------------------------
-- Account self-deletion.
--
-- Deletes the caller's auth.users row; profiles and every user-owned table
-- cascade via foreign keys. Sessions for the user are revoked with the row.
-- ---------------------------------------------------------------------------
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_own_account() from public;
grant execute on function public.delete_own_account() to authenticated;
