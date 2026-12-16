-- Waitlist signups collected from the public landing page.
--
-- Personal data (email) lives here only. RLS is enabled with NO public
-- write or read policies: submissions go through the server-side API route
-- which uses the service role, and reads are restricted to admins. The
-- service role bypasses RLS, so the route can insert without any policy.

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  -- Lowercased, trimmed copy used for uniqueness and lookups. The raw email
  -- is kept for display/future mail merge.
  email_normalized text not null,
  twitter_username text,
  status text not null default 'pending'
    check (status in ('pending', 'invited', 'accepted', 'rejected')),
  source text not null default 'website',
  referral_code text,
  referred_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per normalized email; the API treats a unique violation as an
-- already-registered signup and returns the same neutral success.
create unique index if not exists waitlist_email_normalized_key
  on public.waitlist (email_normalized);

create index if not exists waitlist_status_idx on public.waitlist (status);
create index if not exists waitlist_created_at_idx on public.waitlist (created_at desc);

create or replace trigger waitlist_touch_updated_at
  before update on public.waitlist
  for each row execute function public.touch_updated_at();

alter table public.waitlist enable row level security;

-- Admins (role = 'admin' in profiles) may read the list through the
-- authenticated client. Nobody else gets any policy: anon and regular
-- authenticated users can neither read nor write.
drop policy if exists waitlist_admin_select on public.waitlist;
create policy waitlist_admin_select on public.waitlist
  for select to authenticated
  using (public.is_admin());
