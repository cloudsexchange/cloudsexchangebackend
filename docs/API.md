# API reference

All endpoints live under `/api/v1`. JSON in, JSON out. Errors use a consistent
envelope with a machine code and a human message. Authenticated routes read the
session cookie; unauthenticated routes are explicitly marked.

## Market

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/market/pools` | Pool list. Query: `chains`, `feed` (`trending`, `new`, `volume`, `marketcap`, `gainers`, `losers`, `liquidity`, `activity`), `limit`, `q`, `minLiquidity`. |
| GET | `/market/live` | Live snapshot. Query: `view` (`new-pairs`, `new-pools`, `new-tokens`, `trenches`, `trending`, `callouts`, `all`), `limit`. Includes provider health. |
| GET | `/market/live/stream` | Server-Sent Events: `stats` and `upsert` frames, 25 s heartbeats. |
| GET | `/market/search` | Keyword/address search across live store and DexScreener. |
| GET | `/market/token/{chain}/{address}` | Token detail with pairs, metadata, and links. |
| GET | `/market/token/{chain}/{address}/candles` | OHLCV. Query: `timeframe`, `limit`. |
| GET | `/market/token/{chain}/{address}/trades` | Recent trades. |
| GET | `/market/token/{chain}/{address}/security` | Token safety (GoPlus/RugCheck + heuristics). |
| GET | `/market/enrich` | Batch holders/security/sparkline for table rows. |
| GET | `/market/callouts` | DexScreener boost/profile callout feed. |

Market endpoints are read-only and rate-limited per IP.

## Trading

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/trading/quote` | yes | Creates a stored quote and fee estimate. |
| POST | `/trading/prepare` | yes | Builds the unsigned transaction for the quote owner. |
| POST | `/trading/confirm` | yes | Verifies signature + on-chain fee, records the trade. |
| GET | `/orders` | yes | List limit/copy orders. |
| POST | `/orders` | yes | Create an order. |
| GET | `/copy` | yes | Copy strategies and events. |
| POST | `/copy` | yes | Create or update a strategy. |

## Account

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/signup`, `/auth/signin`, `/auth/signout` | Local auth fallback. |
| GET | `/auth/session` | Current session. |
| POST | `/auth/privy-token` | Exchange a Privy token for a server session. |
| GET | `/wallets` | Linked wallets and embedded-wallet identity. |
| POST | `/wallets` | Link/verify a wallet. |
| GET | `/balances` | Balances per chain. |
| POST | `/withdraw` | Withdrawal intent (signed, treasury-checked). |
| GET | `/portfolio` | Positions, PnL, history. |
| GET/POST | `/watchlist` | Token watchlist. |
| GET | `/notifications`, `/notifications/read` | Notification inbox. |
| GET/POST | `/settings` | Profile and preferences. |
| GET | `/referrals` | Referral code, attributions, rewards. |
| GET | `/fees` | Fee schedule and recent fee ledger. |

## Social

| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/social/callouts` | Feed and create callouts. |
| GET | `/social/callouts/{id}` | Callout detail. |
| POST | `/social/callouts/{id}/like` | Toggle like. |
| POST | `/social/callouts/{id}/bookmark` | Toggle bookmark. |
| GET/POST | `/social/callouts/{id}/comments` | List/create comments. |
| POST | `/social/follow` | Follow/unfollow a trader. |
| POST | `/social/reports` | Report content. |
| GET | `/social/users/{username}` | Public profile. |
| GET | `/leaderboard` | Trader ranking. |
| GET | `/smart-money` | Smart-money wallets/trades. |

## Admin and system

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/admin/overview`, `/admin/reports`, `/admin/treasury` | Admin-only, role-checked. |
| POST | `/internal/worker/run` | Worker tick; requires `WORKER_SECRET`. |
| GET | `/health` | Liveness and provider configuration summary. |
| GET | `/chains` | Chain registry for clients. |

## Conventions

- Amounts crossing the API are decimal strings or integer base units, never
  floats for balances or fees.
- Every market response includes `fetchedAt` and, where relevant, `partial` and
  `failures` so the UI can explain degraded provider coverage.
- Rate limits return `429` with `retry-after`.
