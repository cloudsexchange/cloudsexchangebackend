# Clouds.exchange

Multi-chain spot trading terminal and social trading platform.

Clouds.exchange combines a live market-discovery board, token terminal, embedded
wallet, copy-trading engine, callout feed, and a 75 bps fee ledger in one Next.js
application. Market data is real and keyless by default; paid providers are
optional overlays.

## What is in this repository

```
apps/web/          Next.js 16 App Router application (UI + API routes)
packages/core/     Shared domain logic: chains, fees, orders, risk, social, schemas
services/worker/   Background worker: limit orders, copy signals, referrals
services/solana-indexer/  Standalone Helius Solana indexer for Railway (free-tier logsSubscribe)
supabase/          SQL migrations for the production database
docs/              Architecture, API, trading, security, and deployment reference
```

## Quick start

```bash
cp .env.example .env.local     # fill only what you need
npm install
npm run dev                    # http://localhost:3000
```

The app runs without any third-party keys:

- Discovery, token pages, candles, trades, and search use GeckoTerminal and
  DexScreener, which are keyless.
- Authentication falls back to a signed local cookie when Supabase is absent.
- Embedded wallets fall back to an injected wallet when Privy is not configured.
- Trading quotes work without a key; **execution** needs the fee/provider
  variables listed in `docs/TRADING.md`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the web app in development |
| `npm run build` | Production build (Next.js, type-checked) |
| `npm start` | Serve the production build |
| `npm test` | Run the Vitest suite |
| `npm run typecheck` | TypeScript only |
| `npm run worker` | Start the background worker |
| `npm run worker:solana` | Start the standalone Solana indexer (Railway) |

On Windows PowerShell, use `npm.cmd` (the `npm` shim can be blocked by policy).

## Environment

See `.env.example` for the complete reference. Important groups:

- **Identity**: `SESSION_SECRET`, `ALLOW_LOCAL_AUTH`, Supabase keys, Privy keys.
- **Market data**: `BIRDEYE_API_KEY`, `GMGN_API_KEY` (optional).
- **Execution**: `SOLANA_FEE_ACCOUNT`, `ZEROEX_API_KEY`, `EVM_FEE_RECIPIENT`,
  RPC keys for reliability.
- **Infrastructure**: `UPSTASH_REDIS_REST_URL` for shared cache/rate limits,
  `WORKER_SECRET` for worker authentication. `SOLANA_INDEXER_MODE=external`
  makes the app consume the Railway worker's Redis event feed instead of
  opening its own Helius socket. The worker uses `logsSubscribe` +
  `getTransaction`, which the free Helius plan supports.

Anything unconfigured degrades explicitly: the UI names the missing capability
instead of inventing data or silently failing.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Chains](docs/CHAINS.md)
- [Trading and fees](docs/TRADING.md)
- [Market data](docs/MARKET-DATA.md)
- [API reference](docs/API.md)
- [Database](docs/DATABASE.md)
- [Social layer](docs/SOCIAL.md)
- [Security](docs/SECURITY.md)
- [Deployment](docs/DEPLOYMENT.md)

## Status

The application builds, type-checks, and passes its test suite. Live discovery
is verified against real GeckoTerminal and DexScreener responses. Execution,
cross-device embedded-wallet recovery, and copy-trading automation are gated on
provider credentials described in the docs. Known limitations are documented in
[Architecture](docs/ARCHITECTURE.md#known-limitations) rather than hidden.
