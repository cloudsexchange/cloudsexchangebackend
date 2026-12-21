# Deployment

## Requirements

- Node.js 20+
- PostgreSQL (Supabase) for production identity and persistence
- Optional Upstash Redis for shared market cache, rate limits, and multi-instance
  consistency
- Optional provider keys listed in `.env.example`

## Vercel

The repository deploys as a monorepo:

- install: `npm install`
- build: `npm run build`
- output: `apps/web/.next`

`vercel.json` already encodes these settings. Set the environment variables in
the project dashboard. At minimum for a functional read-only deployment:

```
NEXT_PUBLIC_APP_URL
SESSION_SECRET
```

For production accounts and persistence:

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
```

For execution, add the trading variables from [Trading](TRADING.md). Never set
`ALLOW_LOCAL_AUTH=true` in production.

## Database

Apply the migrations before the first production boot:

```bash
supabase link --project-ref <ref>
supabase db push
```

Verify RLS is enabled and that the service-role key is available only to server
runtime. Run a smoke test that a second user cannot read another user's wallets,
orders, or fees.

## Worker

`services/worker` evaluates limit orders, copy signals, and referral
reconciliation. Run it as an always-on Node process (Fly.io, Railway, Render, a
small VM) or trigger `/api/v1/internal/worker/run` from a scheduler.

Set:

```
WORKER_SECRET
NEXT_PUBLIC_APP_URL (or the internal service URL)
```

The worker must reach the web app's API. It never holds user private keys. When
embedded-wallet delegation is not enabled, triggered orders are recorded as
skipped with a reason rather than executed.

## Solana indexer worker (Railway)

`services/solana-indexer` is a standalone Node process that watches Solana DEX
and launchpad programs with the free-tier standard `logsSubscribe`, fetches each
matching transaction with `getTransaction` (`jsonParsed`), decodes swaps and
pool/token creation, and publishes typed events to Upstash Redis. It never
starts Next.js and never holds wallet keys.

`transactionSubscribe` is intentionally not used: it is a Helius enhanced
WebSocket method that the free plan does not expose. `logsSubscribe` and
`getTransaction` work on every plan.

Railway service settings:

- Root directory: repository root (leave empty / `/` so `railway.json` applies)
- Builder: Dockerfile (`Dockerfile` at the repository root, Node 22)
- Build command: none — the Dockerfile runs
  `npm ci --omit=dev --workspace @clouds/solana-indexer`
- Start command: `npm run worker:solana`
- Health check path: `/health`

`railway.json` selects the Dockerfile builder and encodes the start and
health-check settings. The image installs only the worker workspace, so it does
not download the web app's dependencies or run `next build`. This also pins
Node 22 instead of Nixpacks' Node 18 default.

Environment variables for the Railway service:

```
HELIUS_API_KEY
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
```

Optional endpoints: `HELIUS_RPC_URL` and `HELIUS_WS_URL`. Defaults are the
Helius mainnet endpoints derived from `HELIUS_API_KEY`; both must be mainnet
unless `SOLANA_ALLOW_NON_MAINNET=true` is set deliberately.

Optional tuning: `SOLANA_INDEXER_EVENTS_KEY`, `SOLANA_INDEXER_TRADES_KEY`,
`SOLANA_INDEXER_HEALTH_KEY`, `SOLANA_INDEXER_PUBLISH_BATCH_MS`,
`SOLANA_INDEXER_HEARTBEAT_MS`, `SOLANA_INDEXER_MAX_LIST`,
`SOLANA_INDEXER_RPC_CONCURRENCY` (default 4), `SOLANA_INDEXER_QUEUE_MAX`
(default 2000), `SOLANA_INDEXER_TX_ATTEMPTS` (default 3),
`SOLANA_INDEXER_MAX_RPS` (default 5, the hard per-second `getTransaction`
ceiling), `SOLANA_PRICE_REFRESH_MS`, `WORKER_ID`. `PORT` is injected by Railway.

#### Redis transport and plan size

The web app tails a Redis Stream (`SOLANA_INDEXER_EVENTS_STREAM_KEY`, default
`clouds:solana:events:stream`) from the last id it consumed, so an idle poll
costs a few hundred bytes. Several events are packed into each stream entry
(one `XADD` per publish batch instead of one per swap), because Upstash bills
per command: a busy feed is ~15 swaps/second, which would otherwise be ~38M
commands a month.

Charts read one bounded per-mint swap list
(`clouds:solana:trades:mint:<mint>`). That list is written **only for mints a
viewer has open** — the candles route and the trades route register interest in
`clouds:solana:candle-focus` (`<mint>:<intervalSec>`, interval `0` means
"token page open"). Each append is a single Lua `EVAL` that does LPUSH + LTRIM
+ EXPIRE, so one focused mint costs one command per flush rather than three.
Candle tails are written for the same interest set. Together these keep command
volume and bandwidth proportional to viewers rather than to every token on the
feed.

`SOLANA_INDEXER_LEGACY_LISTS=true` (default) additionally mirrors events and
swaps into the bounded global lists for consumers deployed before the stream.
Set it to `false` once the web deployment is live; the mirror roughly doubles
Redis commands and bandwidth.

The Mobula enrichment worker backs off to one poll per 30s while its queue is
empty instead of polling every 900ms, which alone was ~5.8M commands a month.

The Upstash **Free plan (500K commands/month) cannot carry a 24/7 feed**: a 10s
heartbeat alone is ~260K commands/month, before any event traffic. Two paid
options:

| Plan | Cost | Commands | Notes |
| --- | --- | --- | --- |
| Pay as you go | $0.20 / 100K commands | unlimited | Budget cap available; cost grows with traffic |
| Fixed 250MB | $10/month | unlimited | 50GB bandwidth, predictable |

At the post-refactor cadence a worker plus one open viewer is roughly 6M
commands/month (~$12 on pay-as-you-go); five simultaneous viewers push that
past 20M (~$40). The Fixed plan is therefore cheaper above ~5M commands/month,
which this pipeline reaches with a single active visitor. When any plan limit is
hit, every command — including reads — fails with
`This database has reached current Fixed plan limits`, the worker reports
`published: 0`, and the public health route returns 503.

The free Helius plan has a monthly credit budget. `logsSubscribe` is cheap, but
each decoded transaction costs one `getTransaction`. The worker therefore
dedupes by signature, caps concurrency, caps calls per second, drops excess
signatures under overload, and retries only transient failures. Lower
`SOLANA_INDEXER_MAX_RPS` (or narrow the program list) if the Railway logs show
sustained `rate_limit` drops.

The worker exits non-zero with a structured log listing every missing variable
when `HELIUS_API_KEY` or the Upstash pair is absent. `UPSTASH_REDIS_REST_URL`
must be the public `https://` endpoint: Vercel cannot reach Railway private
networking. `SOLANA_INDEXER_ALLOW_LOCAL_ONLY=true` exists only for local
diagnostics and disables distribution to the app.

### pump.fun real-time feed (PumpPortal)

The worker also runs a PumpPortal feed alongside Helius. It is the lowest-latency
source for pump.fun launches and swaps, and it keeps working when the Helius
WebSocket is reconnecting.

- Discovery (`subscribeNewToken`, `subscribeMigration`) is free and needs no key.
- Real-time swaps (`subscribeTokenTrade`) need `PUMPPORTAL_API_KEY`, which is
  issued for a wallet funded with at least 0.02 SOL. Without the key the worker
  still publishes new-token and migration events; it just has no pump.fun trade
  prints.
- Because `subscribeTokenTrade` is metered, the worker watches only mints
  discovered in the last 30 minutes (max 300, `PUMPPORTAL_MAX_WATCH_MINTS`) and
  unsubscribes as they age out. Lowering the cap cuts both PumpPortal spend
  (0.01 SOL per 10k messages) and the number of swaps flowing into Redis.

Set on the Railway service:

```
PUMPPORTAL_ENABLED=true
PUMPPORTAL_WS_URL=wss://pumpportal.fun/api/data
PUMPPORTAL_API_KEY=<key from pumpportal.fun, linked to a funded wallet>
PUMPPORTAL_MAX_WATCH_MINTS=300
```

Leave `PUMPPORTAL_API_KEY` empty to run discovery-only. `PUMPPORTAL_ENABLED=false`
disables the feed entirely. The worker status appears as `pumpportal` in
`/api/v1/indexer/solana/health` and in the admin diagnostics page.

### Diagnosing "trade-watch blocked"

Metered subscriptions (`subscribeTokenTrade` / `subscribeAccountTrade`) are
rejected when the connection is not recognized as using an API key whose linked
wallet holds ≥ 0.02 SOL. The same rejection covers three different causes:

1. `PUMPPORTAL_API_KEY` is not set on the worker (the indexer no longer sends
   metered subscribes without a key, so this reports cleanly instead of a
   misleading "blocked").
2. The key is invalid/stale.
3. The key is valid but its linked wallet is unfunded — or is a different,
   unfunded wallet. **An API key and its wallet are created together and cannot
   be repointed**: funding `BXt57i…` only helps if that is the wallet the
   deployed key is linked to. Regenerating a key mints a NEW wallet + key; the
   old key cannot be recovered.

The health payload now reports `pumpportalKeyConfigured`,
`pumppointerTradeBlocked`, `pumpportalKeyFingerprint` (SHA-256 prefix) and
`pumpportalLastReject` so the cause is distinguishable. Compare the fingerprint
to the key generated for the funded wallet. To reproduce the worker's exact
request and get the raw frames:

```bash
# locally / on the Railway service, with the exact deployed key:
PUMPPORTAL_API_KEY=<key> npm run probe
# exit 0 = live, 3 = blocked/funding (raw rejection printed), 2 = key missing
```

If the probe says `BLOCKED_FUNDING` and the key is the one paired with
`BXt57i…`, verify that address is the wallet shown at key setup (not a newer
regenerated key's wallet) and that it still holds ≥ 0.02 SOL. If the key is a
different/regenerated key, redeploy with the key paired to the funded wallet
(or fund that key's wallet).

On Vercel, set:

```
SOLANA_INDEXER_MODE=external
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
SOLANA_INDEXER_EVENTS_KEY (only if you changed it on the worker)
SOLANA_INDEXER_TRADES_KEY (only if you changed it on the worker)
SOLANA_INDEXER_HEALTH_KEY (only if you changed it on the worker)
```

In external mode the app does not open its own Helius socket; it reads the
worker's bounded event list from Redis while an SSE subscriber is connected and
overlays the worker heartbeat on the Helius provider status. Leave
`SOLANA_INDEXER_MODE` unset to keep the in-process indexer (which uses the same
`logsSubscribe` + `getTransaction` pipeline and shared decoder).

Verify real event processing:

```bash
# Railway logs: decoded transactions, drops, and a 60s summary
# {"level":"info","service":"solana-indexer","message":"Solana transaction decoded", ...}

# Public diagnostics (503 when Redis is missing or the heartbeat is stale)
curl -s https://<vercel-domain>/api/v1/indexer/solana/health | jq

# Provider status on the live feed
curl -s https://<vercel-domain>/api/v1/market/live | jq '.providers[] | select(.name=="Helius")'
```

A healthy worker shows `connected: true`, an increasing `counters.trades` and
`counters.discoveries`, a recent `lastTradeAt`, queue depth/latency percentiles,
and a `heartbeatAt` within the last 45 seconds.

## Live market data in serverless

Without the external indexer the ingestion engine is an in-process module. On
Vercel, multiple instances can exist, each with its own live store:

- REST snapshots and SSE are consistent within an instance.
- Different users may briefly see different live rows.
- GeckoTerminal rate limits are per instance, not global.

With `SOLANA_INDEXER_MODE=external`, Solana swaps arrive from the single Railway
worker through Upstash, so every Vercel instance reads the same Solana trade
stream. The remaining REST providers stay per-instance until a shared store is
introduced; the provider and SSE interfaces are isolated in
`lib/market/live.ts`.

## Headers and framing

`apps/web/next.config.ts` sets:

- `X-Frame-Options: SAMEORIGIN`
- CSP with `frame-ancestors 'self'`
- `nosniff`, strict referrer policy, restrictive permissions policy

If a legitimate embedding use case appears, relax only `frame-ancestors` for the
specific origin, not globally.

## Monitoring

- `GET /api/v1/health` — process health and provider configuration.
- `GET /api/v1/market/live` — provider status array (`configured`, `status`,
  `lastEventAt`, `detail`).
- `GET /api/v1/indexer/solana/health` — standalone worker heartbeat, counters,
  and last decoded swap; returns 503 when the worker is stale or Redis is
  unconfigured.
- `GET /api/v1/admin/indexer/solana` — admin-only stage diagnostics
  (`connected` → `subscribed` → `receiving` → `processing` → `broadcasting` →
  `frontend receiving`), queue depth, and latency percentiles.
- `SENTRY_DSN` enables error reporting when configured.
- Watch for repeated `429` from GeckoTerminal; the scheduler backs off globally,
  and discovery remains served by DexScreener.

## Post-deploy smoke test

1. `/discover` renders rows on Top, New Pairs, New Pools, New Tokens, Trending,
   Callouts, and All.
2. `/api/v1/market/pools` returns non-empty `pools` across more than one chain.
3. `/api/v1/market/live` returns `providers` with DexScreener `polling`.
4. `/api/v1/market/live/stream` emits `stats` then `upsert` frames.
5. A token page loads price, chart, trades, and artwork.
6. Sign-in creates a session; the wallet panel shows a real address.
7. With execution keys, a small quote reaches prepare; without them, the exact
   missing variable is displayed.
8. Confirm a trade in a staging wallet and verify the fee row plus treasury
   transfer.

## Rollback

- Application: redeploy the previous Vercel build.
- Database: migrations are additive. Roll back the app first; only reverse
  schema changes after confirming no worker reads the new columns.
- Cache: clear Upstash keys with the `clouds:` prefix if a provider adapter
  changes shape.
