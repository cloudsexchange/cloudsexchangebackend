# Security

## Secrets and custody

- **Private keys never enter the database or application server.** Embedded
  wallets are provided by Privy; the server stores only the wallet address and
  its user association.
- Supabase service-role keys and provider API keys exist only in server
  environment variables. Nothing sensitive is prefixed `NEXT_PUBLIC_` except
  publishable client identifiers (Supabase URL/anon key, Privy app ID, WalletConnect
  project ID).
- `.env.local` is git-ignored; `.env.example` documents names without values.
- Session cookies are HTTP-only, same-site, and signed with `SESSION_SECRET`.

## Authentication

Two modes:

1. **Supabase Auth** — production. The server verifies the session and maps it
   to `auth.users` / `profiles`.
2. **Local signed cookie** — development only, enabled by `ALLOW_LOCAL_AUTH`.
   It is scoped to the local store and must not be enabled in production.

Privy tokens are exchanged at `/api/v1/auth/privy-token`, verified server-side,
and bound to the authenticated user. Embedded wallet identity is registered in
`wallets` only after verification; the client cannot claim an address it does
not control.

## Authorization

- RLS is enabled on every application table (see [Database](DATABASE.md)).
- API handlers use `withApi` to resolve the session and enforce ownership.
- Admin routes check `profiles.role = 'admin'` through `is_admin()`.
- The worker authenticates with `WORKER_SECRET`; the endpoint fails closed when
  the secret is unset.

## Trading safety

- Chain and wallet format validation before quote/prepare.
- Quotes are bound to their creating user and expire.
- EVM approvals are explicit; the amount is not assumed.
- Confirmation verifies the on-chain fee transfer to the configured treasury.
- Idempotency on signature prevents double-recording a trade.
- Integer-only fee/balance math avoids rounding exploits.

## Input handling

- Zod schemas validate every write payload.
- SQL access goes through Supabase's parameterized client; no string-built SQL.
- External URLs and user text are rendered as text, not raw HTML.
- Image URLs are restricted to known providers plus deterministic public logo
  stores; the avatar falls back to initials on error.

## Rate limiting

- Per-IP limits on public market routes.
- Tighter limits on auth, quote, prepare, withdraw, and social writes.
- Upstash Redis is used when configured; otherwise the limiter is per-process.

## Headers and framing

`next.config.ts` sets security headers. During local iframe-based QA the framing
policy was temporarily relaxed; the production default should remain
`X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` unless a specific
embedding use case is approved.

## Reporting

Security issues should be sent privately to the maintainers. Do not open a
public issue with reproduction details for an unpatched vulnerability.
