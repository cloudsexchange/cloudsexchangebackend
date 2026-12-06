# Architecture

## Shape

Clouds.exchange is an npm-workspaces monorepo:

| Package | Responsibility |
| --- | --- |
| `apps/web` | Next.js App Router application. Server components for shells, client components for live tables; all mutations go through `/api/v1/*` route handlers. |
| `packages/core` | Pure domain code shared by web and worker. Chain registry, integer fee math, order state machine, risk scoring, social helpers, Zod schemas, formatting. No I/O. |
| `services/worker` | Node process that polls internal endpoints for limit orders, copy signals, and referral reconciliation. Authenticated with `WORKER_SECRET`. |

## Request flow

```
Browser
  ├─ React Query hooks ──► /api/v1/market/* ──► lib/market/* ──► providers
  ├─ EventSource ───────► /api/v1/market/live/stream (SSE)
  └─ form actions ──────► /api/v1/trading|wallets|social|...
                                   │
                                   ├─ lib/auth (Supabase or signed local cookie)
                                   ├─ lib/store (Supabase or local JSON)
                                   └─ lib/market (Gecko, DexScreener, Birdeye, GMGN)
```

API routes share `withApi`, which adds request IDs, structured errors, auth
context, rate limiting, and Zod validation. Market reads are cache-backed;
writes require a session unless explicitly public.

## Live market pipeline

`apps/web/src/lib/market/live.ts` is a module-level ingestion engine per server
process:

1. **DexScreener discovery poll** (30 s): token profiles, recent updates, latest
   and top boosts, plus a fixed blue-chip search set. Rows are hydrated with
   their best pair in one batched `/latest/dex/tokens/{list}` request (30
   addresses per call), so price, liquidity, volume, and artwork arrive together.
2. **GeckoTerminal new-pool poll** (60 s): rotates three chains per tick, so all
   eleven market chains are covered without bursting the free tier.
3. **Birdeye trending poll** (45 s) and WebSocket when `BIRDEYE_API_KEY` is set.
4. **Chain indexers**: Helius (Solana swaps/new mints) and Alchemy (EVM
   `PairCreated` logs) when their keys exist.
5. Normalized tokens are merged into a store keyed by `chain:address`, batched,
   and fanned out to SSE subscribers. The client merges `upsert` events and
   keeps a bounded price history for sparklines.

REST snapshots (`/api/v1/market/live`) and the SSE stream share the same store
**within one server process**. Serverless deployments can have several isolated
instances; a shared Redis-backed store is the documented upgrade path.

## Provider strategy

| Data | Primary | Fallback / enrichment |
| --- | --- | --- |
| Pool lists, candles, trades, token metadata | GeckoTerminal | DexScreener pairs |
| Fresh launches, boosts, profiles, search | DexScreener | — |
| Solana OHLCV, trending, WebSocket | Birdeye (optional) | GeckoTerminal |
| Smart-money wallets | GMGN (optional) | — |
| Token security | GoPlus + RugCheck | heuristics |
| Solana quotes | Jupiter | — |
| EVM quotes | 0x | — |

Details and rate-limit behavior are in [Market data](MARKET-DATA.md).

## Rendering and state

- Server components render the shell, metadata, and static sections.
- Client components own live tables, filters, charts, and wallet state.
- TanStack Query handles REST caching and refetch intervals.
- Zustand holds ephemeral UI state (trade panel side, quick-buy amount).
- Filters, interval, and watchlist keys persist in `localStorage`.
- Tailwind v4 tokens live in `apps/web/src/app/globals.css`; shadcn/ui primitives
  are in `apps/web/src/components/ui`.

## Design language

The terminal is intentionally dense and quiet: near-black surfaces, thin
borders, tabular numerals, green/red only for direction, one accent color for
actions. Rows are larger on discovery pages and compact in portfolios. All
interactive elements have a focus ring and an accessible label.

## Known limitations

1. **GeckoTerminal free tier** allows roughly 30 requests/minute per IP. The
   provider layer enforces a rolling window (24/60 s), limited concurrency,
   minimum spacing, a shared 60 s cooldown on 429, and stale-while-revalidate.
   During a cooldown, discovery is served from DexScreener and warmed cache.
2. **Per-process live store**: REST snapshots and SSE are consistent only within
   one process. Use a shared Redis store for multi-instance consistency.
3. **Market caps from aggregators** can be wrong for bridged assets and
   copycat tokens (anyone can deploy a token named USDC). Values above `$5T`
   are treated as unknown, and a market cap more than 10× its own FDV is
   treated as a corrupt supply attachment and replaced by the FDV estimate.
   Other provider values are shown with their source semantics (MC vs FDV).
4. **Artwork gaps**: provider images are used first, then DexScreener's CDN, then
   Trust Wallet assets, then monogram initials. Some memecoins have no logo in
   any public store.
5. **Execution and recovery** require the environment variables documented in
   [Trading](TRADING.md). Without them the UI explains what is missing.
6. **Copy-trading automation** needs delegated embedded-wallet sessions; the
   worker records detected swaps as skipped until delegation is enabled.
7. **Browser visual QA** was performed against the running app via HTTP and
   component review; the browser automation relay was unavailable in this
   environment, so pixel-level comparison against Axiom screenshots is not
   claimed.
