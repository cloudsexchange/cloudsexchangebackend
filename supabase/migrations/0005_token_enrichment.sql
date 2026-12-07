-- Durable store for secondary-provider token enrichment (Mobula today,
-- extensible to other providers via the `provider` column).
--
-- Redis (mobula:meta:*) is the fast path; this table is the durable backup so
-- enrichment survives Redis flushes and TTL expiry. Access is service-role
-- only — RLS is enabled with no policies, which denies anon/authenticated
-- reads. The API exposes curated fields, never this table directly.

create table if not exists public.token_enrichment (
  id uuid primary key default gen_random_uuid(),
  chain text not null,
  address text not null,
  provider text not null default 'mobula',
  payload jsonb not null,
  fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain, address, provider)
);

create index if not exists token_enrichment_provider_idx
  on public.token_enrichment (provider, fetched_at desc);

alter table public.token_enrichment enable row level security;

-- No policies: only the service role (which bypasses RLS) can read/write.
-- If an admin UI ever needs access, add an is_admin() policy then.
