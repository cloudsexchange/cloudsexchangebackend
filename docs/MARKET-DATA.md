# Market data

## Providers

### GeckoTerminal (`lib/market/gecko.ts`)

Keyless. Used for pool discovery, token metadata, candles, and trades.

Endpoints:

- `/networks/{network}/pools?sort=h24_volume_usd_desc`
- `/networks/{network}/trending_pools`
- `/networks/{network}/new_pools`
- `/networks/{network}/tokens/{address}`
- `/networks/{network}/pools/{pool}/ohlcv/{timeframe}`
- `/networks/{network}/pools/{pool}/trades`

The free tier is aggressively rate-limited. `apps/web/src/lib/market/gecko.ts`
implements a rolling-window scheduler:

- 24 requests per 60 seconds,
- at most 4 concurrent,
- 300 ms minimum spacing,
- a shared 60 second cooldown after any `429`,
- stale-while-revalidate reads (`geckoTrendingMulti`, `geckoPoolsMemo`).

Pool lists cache for 240 seconds with a 20 minute stale window. When the
cooldown is active the scheduler fails fast instead of holding a page request.

### DexScreener (`lib/market/dexscreener.ts`)

Keyless. Used for discovery, search, token pairs, and artwork.

Working endpoints:

- `/token-profiles/latest/v1`
- `/token-profiles/recent-updates/v1`
- `/token-boosts/latest/v1`
- `/token-boosts/top/v1`
- `/latest/dex/search?q=...`
- `/latest/dex/tokens/{address[,address...]}` (up to 30 per call)

`dexDiscoveryPools()` merges profiles, recent updates, boosts, and a blue-chip
search set, then hydrates the unique addresses in batched pair lookups. This is
the discovery fallback that keeps the board populated when Gecko is throttled.

### Birdeye (optional)

`BIRDEYE_API_KEY` enables Solana trending, OHLCV, trades, and a WebSocket feed
for price and new-pair events. Without the key the provider is reported as
`configured: false` in `/api/v1/market/live` and the app uses Gecko/DexScreener.

### GMGN (optional)

`GMGN_API_KEY` enables smart-money and wallet-profile views. Without it those
screens show an explicit configuration message.

### Mobula (secondary enrichment, Railway worker only)

Mobula is a **background-only** metadata/security enrichment provider. It is
never called from the frontend or the trading path, and `MOBULA_API_KEY` must
only be set on the Railway `solana-indexer` service — never on Vercel.

Pipeline:

```
producers (web enrich path + indexer discovery feed)
  -> Redis ZSET queue (deduped per token, priority-scored)
  -> solana-indexer MobulaWorker (sole API caller)
  -> strict global 1 RPS via a Redis Lua slot (shared across all workers,
     survives restarts; MOBULA_MAX_RPS / MOBULA_MAX_DAILY_REQUESTS budget)
  -> mobula:meta:{chain}:{address} + mobula:statsmeta:{chain}:{address}
  -> web reads them as last-resort fallbacks in enrichmeta and the token
     detail route (description, socials, ATH/ATL, security flags)
```

Only `GET /api/2/token/details` is used — **1 credit per token**, and the
response already embeds name/symbol/logo/description/socials/ATH-ATL plus a
`security` object. The dedicated `/api/2/token/security` endpoint costs
**10 credits** and is deliberately unused: RugCheck/GoPlus remain the
authoritative security providers and Mobula's flags are surfaced as
supplementary data only.

Job priorities (higher first): user-viewed incomplete token (4) > missing
name/symbol/logo in discovery enrichment (3) > stale refresh (2) > indexer
discovery backfill (1). Jobs expire after 24h, retry with exponential backoff
+ jitter (max 4 attempts), honor HTTP 429 `Retry-After`, and are deduped by a
`SET NX` seen-marker plus an in-flight lock so no token is fetched twice.

Enriched records carry `provider: "mobula"` and `fetchedAt`; absent security
fields mean "unknown", never "safe". All Mobula reads degrade silently — if
the worker or Redis is down, the site behaves exactly as before.

Ops: worker stats appear in the indexer `/health` snapshot, the 60s
`indexer summary` log (`mobula` field), and the admin-only
`/api/v1/admin/overview` response (`mobula` section: queue depth, daily
requests, completed/missing/failed counters).

## Caching and coalescing

`lib/cache.ts` provides:

- in-process memory cache with TTL and stale window,
- in-flight request coalescing (concurrent misses share one upstream call),
- optional Upstash Redis for cross-instance cache and rate limiting,
- `cachePeek` for synchronous stale reads used by stale-while-revalidate.

## Interval semantics

The UI offers 1m, 5m, 30m, 1h, and 24h. Each interval maps to:

- the provider change field (`m5`/`h1`/`h24`),
- the volume field (`m5`/`h1`/`h24`),
- the transaction window,
- live buffered interval stats from `lib/market/intervals.ts`.

Intervals without a direct provider field are derived from the closest window
and labeled by the UI; no synthetic series is presented as measured.

## Artwork resolution

`lib/market/token-image.ts` builds an ordered candidate list:

1. provider image (`imageUrl`),
2. `https://dd.dexscreener.com/ds-data/tokens/{chain}/{address}.png`,
3. Trust Wallet assets (`checksummed` EVM address, base58 verbatim for Solana),
4. monogram initials in `TokenAvatar`.

Every failure advances to the next candidate, so a missing logo never produces
a broken-image glyph.

## Data hygiene

`lib/market/plausible.ts` rejects USD values above `$5T` (a single token above
Bitcoin's scale is corrupt provider data), drops market caps that exceed the
token's own FDV by more than 10× (corrupt supply attachment), and marks FDV-only
market caps with `~fdv`. This drops obviously corrupt provider values; it does
not replace them with estimates.

## Adding a provider

1. Normalize into `MarketPool`, `MarketToken`, `MarketTrade`, or `Candle`.
2. Wrap calls in `cached()` with a sensible TTL and stale window.
3. Register health in `providerStatuses()` if it participates in live ingestion.
4. Never throw to page code: return an empty result and record a status.
5. Add a test for normalization and failure behavior.
