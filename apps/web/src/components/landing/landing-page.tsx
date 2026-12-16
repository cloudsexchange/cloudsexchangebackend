import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  CandlestickChart,
  Copy,
  Eye,
  Gift,
  LineChart,
  MessageCircle,
  Radar,
  ShieldCheck,
  Star,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { CHAINS } from "@clouds/core";
import { LandingNav } from "./landing-nav";
import { MarketTableMock, TerminalPreview } from "./terminal-mock";
import { WaitlistForm } from "./waitlist-form";
import { LandingFaq } from "./faq";
import { Reveal } from "./reveal";

/**
 * Public pre-launch landing page. Rendered at "/" for logged-out visitors
 * while waitlist mode is on; authenticated users are redirected to /pulse.
 * All visuals are static recreations of the real terminal — no fabricated
 * live statistics.
 */

const LIVE_CHAINS = CHAINS.filter((c) => c.status !== "coming_soon");
const ROADMAP_CHAINS = CHAINS.filter((c) => c.status === "coming_soon");
const EVM_CHAIN_COUNT = LIVE_CHAINS.filter((c) => c.id !== "solana").length;

const VALUE_ROWS = [
  {
    n: "01",
    title: "Discover new tokens",
    body: "New launches, migrating pools, and trending tokens surface the moment they appear — across Solana and every EVM chain we index. Filter by chain, liquidity, and age without leaving the feed.",
    points: ["Live launch detection", "Multi-chain discovery", "Trending and trenches feeds"],
  },
  {
    n: "02",
    title: "Trade from one ticket",
    body: "One ticket for market, limit, stop-loss, take-profit and DCA orders on every supported chain. Connect an external wallet or use the non-custodial embedded wallet — keys stay yours either way.",
    points: ["Limit, TP/SL and DCA orders", "Embedded + external wallets", "One account across every chain"],
  },
  {
    n: "03",
    title: "Analyze every market",
    body: "TradingView-grade charts with drawing tools, holder and security checks, smart-money callouts, and a live transaction tape — the context a decision needs, next to the buy button.",
    points: ["Advanced charting + drawings", "Token security checks", "Smart-money tracking"],
  },
];

const FEATURES = [
  {
    icon: Radar,
    title: "Real-time market feeds",
    body: "A dedicated indexer streams swaps and new pools over persistent connections. Prices, volume and transaction counts update as events land — not on a poll.",
  },
  {
    icon: CandlestickChart,
    title: "Advanced charting",
    body: "OHLCV candles down to one-second intervals with trend lines, Fibonacci, brushes, and position tools — the same engine professional terminals use.",
  },
  {
    icon: Eye,
    title: "Smart-money tracking",
    body: "Follow wallets with proven records. See what tracked traders are buying, selling, and calling — with full position context.",
  },
  {
    icon: Copy,
    title: "Copy trading",
    body: "Mirror the moves of tracked wallets automatically. Set allocation rules and let the terminal execute in your wallet.",
  },
  {
    icon: ShieldCheck,
    title: "Token security",
    body: "Honeypot checks, holder concentration, liquidity locks, and mint/freeze authority flags surface before you size in.",
  },
  {
    icon: Wallet,
    title: "Non-custodial wallets",
    body: "Embedded Solana and EVM wallets provisioned per account, or bring your own via WalletConnect. You always control the keys.",
  },
  {
    icon: LineChart,
    title: "Limit and DCA orders",
    body: "Limit buys and sells, stop-loss and take-profit triggers, plus DCA schedules — resting orders execute against live liquidity without watching the screen.",
  },
  {
    icon: Star,
    title: "Watchlist and portfolio",
    body: "Track tokens across chains, monitor P&L, and review every fill in one portfolio view.",
  },
  {
    icon: Users,
    title: "Wallet and social trackers",
    body: "Follow the wallets and accounts you trust. Every buy, sell, and callout they make lands in your feed — on whichever chain it happens.",
  },
  {
    icon: MessageCircle,
    title: "Community callouts",
    body: "Traders flag tokens with context and conviction. Callouts carry the tracker's record, so you can weigh the source before you ape.",
  },
];

const SHOWCASE_POINTS = [
  "Trenches, trending, and new-pairs boards",
  "Live buy/sell tape on every token",
  "One-second candles where liquidity supports them",
  "Watchlists synced across devices",
];

const REWARD_CARDS = [
  {
    icon: Gift,
    title: "Referral rewards",
    body: "Share your link and earn a share of platform fees from every trader you bring in. Rewards accrue automatically and are computed from recorded fees — visible in your dashboard.",
  },
  {
    icon: Trophy,
    title: "Trader leaderboard",
    body: "A public leaderboard ranks traders by results. Your record is verifiable on-chain activity, not self-reported claims.",
  },
];

/** Mirrors the terminal's token security panel — checks that run pre-trade. */
function SecurityFlagsMock() {
  const checks = [
    { label: "Honeypot simulation", value: "Sells succeed", ok: true },
    { label: "Mint authority", value: "Renounced", ok: true },
    { label: "LP lock", value: "94% locked", ok: true },
    { label: "Top-10 concentration", value: "38% of supply", ok: false },
  ];
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-ink-2">
        Security check
      </div>
      <div className="divide-y divide-line/60">
        {checks.map((c) => (
          <div key={c.label} className="flex items-center gap-2 px-3 py-2 text-[11px]">
            <span className={`h-1.5 w-1.5 rounded-full ${c.ok ? "bg-up" : "bg-warn"}`} />
            <span className="text-ink-2">{c.label}</span>
            <span className={`ml-auto font-mono ${c.ok ? "text-up" : "text-warn"}`}>{c.value}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-line px-3 py-2 text-[10px] text-ink-2">
        Score <span className="ml-1 font-mono text-ink">82 / 100</span>
        <span className="ml-2 text-warn">— review concentration</span>
      </div>
    </div>
  );
}

export function LandingPage() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-100 focus:rounded-md focus:bg-elevated focus:px-3 focus:py-2 focus:text-sm focus:text-ink"
      >
        Skip to content
      </a>
      <LandingNav />
      <main id="main">

      {/* B — Hero: copy alone on the first screen */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(60%_50%_at_50%_0%,rgba(29,111,242,0.10),transparent_70%)]" />
        <div className="relative mx-auto flex min-h-[calc(100svh-3.5rem)] max-w-6xl flex-col items-center justify-center px-4 pb-14 pt-14 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <Reveal>
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-[11px] font-medium text-ink-2">
                <span className="h-1.5 w-1.5 rounded-full bg-brand-bright" />
                Early access — waitlist open
              </div>
            </Reveal>
            <Reveal delay={90}>
              <h1 className="text-balance text-[34px] font-semibold leading-[1.08] tracking-tight sm:text-[48px]">
                Trade the market.
                <br />
                <span className="text-ink-2">Not the interface — every chain, one terminal.</span>
              </h1>
            </Reveal>
            <Reveal delay={180}>
              <p className="mx-auto mt-5 max-w-xl text-pretty text-[14.5px] leading-relaxed text-ink-2">
                Discover emerging tokens, track smart money, and execute across Solana and{" "}
                {EVM_CHAIN_COUNT} EVM chains from one unified trading terminal.
              </p>
            </Reveal>
            <Reveal delay={270}>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <a
                  href="#waitlist"
                  className="inline-flex h-11 items-center gap-2 rounded-md bg-brand px-6 text-[13.5px] font-semibold text-white transition-colors hover:bg-brand-bright"
                >
                  Join the waitlist <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href="#terminal"
                  className="inline-flex h-11 items-center rounded-md border border-line-strong px-6 text-[13.5px] font-medium text-ink-2 transition-colors hover:border-ink-3 hover:text-ink"
                >
                  Explore the platform
                </a>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Product preview — the terminal itself, directly under the hero */}
      <section className="pt-6">
        <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <Reveal>
            <TerminalPreview />
          </Reveal>
          <p className="mt-3 text-center text-[11px] text-ink-2">
            Interface preview — figures shown are illustrative, not live market data.
          </p>
        </div>
      </section>

      {/* C — Value proposition */}
      <section className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <div className="max-w-xl">
            <Reveal>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">The terminal</p>
              <h2 className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[32px]">
                Everything you need to find your next trade.
              </h2>
            </Reveal>
          </div>
          <div className="mt-12 divide-y divide-line border-y border-line">
            {VALUE_ROWS.map((row, i) => (
              <Reveal key={row.n} delay={i * 90}>
              <div
                className="grid gap-4 py-8 sm:grid-cols-[64px_minmax(0,1fr)_minmax(0,1.1fr)] sm:gap-8"
              >
                <span className="font-mono text-[12px] text-ink-2">{row.n}</span>
                <h3 className="text-[17px] font-semibold tracking-tight">{row.title}</h3>
                <div>
                  <p className="text-[13px] leading-relaxed text-ink-2">{row.body}</p>
                  <ul className="mt-3 space-y-1.5">
                    {row.points.map((point) => (
                      <li key={point} className="flex items-center gap-2 text-[12px] text-ink-2">
                        <span className="h-1 w-1 rounded-full bg-brand-bright" />
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-10">
            <Reveal><MarketTableMock /></Reveal>
          </div>
        </div>
      </section>

      {/* D — Terminal showcase */}
      <section id="terminal" className="border-t border-line bg-surface/50">
        <div className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:items-start">
            <div className="min-w-0 lg:sticky lg:top-24">
              <Reveal>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">Terminal</p>
              <h2 className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[32px]">
                Built for the speed of the market.
              </h2>
              <p className="mt-4 max-w-md text-[13.5px] leading-relaxed text-ink-2">
                Every panel is wired to live data: pool discovery, the swap tape,
                candles, and your execution — arranged so the decision and the
                trade happen in the same glance.
              </p>
              <ul className="mt-6 space-y-2.5">
                {SHOWCASE_POINTS.map((point) => (
                  <li key={point} className="flex items-center gap-2.5 text-[13px] text-ink-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-up" />
                    {point}
                  </li>
                ))}
              </ul>
              </Reveal>
            </div>
            <div className="min-w-0">
              <Reveal delay={120}>
                <TerminalPreview variant="showcase" />
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* E — Features */}
      <section id="features" className="border-t border-line">
        <div className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:items-start">
            <div className="min-w-0">
              <Reveal>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">Features</p>
              <h2 className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[32px]">
                A terminal, not a wrapper.
              </h2>
              <p className="mt-4 max-w-md text-[13.5px] leading-relaxed text-ink-2">
                Every capability below is live in the product today — no roadmap
                placeholders, no vaporware tiles.
              </p>
              <div className="mt-8 lg:hidden"><SecurityFlagsMock /></div>
              </Reveal>
            </div>
            <div className="hidden min-w-0 lg:block lg:sticky lg:top-24">
              <Reveal delay={120}>
                <SecurityFlagsMock />
              </Reveal>
            </div>
          </div>
          <div className="mt-12 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
            {FEATURES.map((feature, i) => (
              <Reveal key={feature.title} delay={(i % 2) * 80 + Math.floor(i / 2) * 40} className="bg-panel">
              <div className="h-full bg-panel p-5 transition-colors hover:bg-elevated">
                <feature.icon className="h-[18px] w-[18px] text-brand-bright" />
                <h3 className="mt-3 text-[13.5px] font-semibold">{feature.title}</h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">{feature.body}</p>
              </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* F — Ecosystem */}
      <section id="ecosystem" className="border-t border-line bg-surface/50">
        <div className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-2 lg:items-center">
            <div className="min-w-0">
              <Reveal>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">Ecosystem</p>
              <h2 className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[30px]">
                One terminal. Multiple ecosystems.
              </h2>
              <p className="mt-4 max-w-md text-[13.5px] leading-relaxed text-ink-2">
                The same discovery feeds, charts, and execution stack run on every
                chain we support — switch networks without switching tools.
              </p>
              </Reveal>
            </div>
            <div className="min-w-0">
              <Reveal delay={120}>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">Live now</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {LIVE_CHAINS.map((chain) => (
                  <span
                    key={chain.id}
                    className="inline-flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-2 text-[12px] font-medium text-ink"
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: chain.accent }} />
                    {chain.name}
                  </span>
                ))}
              </div>
              {ROADMAP_CHAINS.length > 0 ? (
                <p className="mt-4 text-[11.5px] text-ink-2">
                  On the roadmap: {ROADMAP_CHAINS.map((c) => c.name).join(", ")}.
                </p>
              ) : null}
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* G — Rewards */}
      <section id="rewards" className="border-t border-line">
        <div className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24">
          <div className="max-w-xl">
            <Reveal>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-bright">Rewards</p>
              <h2 className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[30px]">
                Trading pays you back.
              </h2>
              <p className="mt-4 text-[13.5px] leading-relaxed text-ink-2">
                Activity in the terminal feeds real rewards — referral earnings and
                a public record of performance, not points you can't verify.
              </p>
            </Reveal>
          </div>
          <div className="mt-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
            {REWARD_CARDS.map((card, i) => (
              <Reveal key={card.title} delay={i * 100} className="bg-panel">
                <div className="h-full bg-panel p-6">
                  <card.icon className="h-[18px] w-[18px] text-brand-bright" />
                  <h3 className="mt-3 text-[15px] font-semibold">{card.title}</h3>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">{card.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* H — Waitlist CTA */}
      <section id="waitlist" className="border-t border-line">
        <div className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:items-center">
            <div className="min-w-0">
              <Reveal>
              <h2 className="text-[26px] font-semibold tracking-tight sm:text-[32px]">
                Get early access to Clouds.exchange.
              </h2>
              <p className="mt-4 max-w-md text-[13.5px] leading-relaxed text-ink-2">
                Be among the first to experience a new way to discover and trade
                across crypto markets. Spots are limited while we onboard
                early users.
              </p>
              </Reveal>
            </div>
            <div className="min-w-0">
              <Reveal delay={120}>
                <WaitlistForm />
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* H — FAQ */}
      <section id="faq" className="border-t border-line bg-surface/50">
        <div className="mx-auto max-w-3xl scroll-mt-16 px-4 py-20 sm:px-6 sm:py-24">
          <Reveal>
            <h2 className="text-center text-[24px] font-semibold tracking-tight sm:text-[28px]">
              Questions, answered.
            </h2>
          </Reveal>
          <div className="mt-10">
            <LandingFaq />
          </div>
          <Reveal delay={140}>
            <div className="mt-10 text-center">
              <a
                href="#waitlist"
                className="inline-flex h-10 items-center gap-2 rounded-md bg-brand px-5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-bright"
              >
                Join the waitlist <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      </main>

      {/* I — Footer */}
      <footer className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="flex flex-col gap-10 md:flex-row md:justify-between">
            <div className="max-w-xs">
              <div className="flex items-center gap-2">
                <Image src="/clouds-exchange-nobg.png" alt="" width={24} height={24} className="h-6 w-6 object-contain" />
                <span className="text-[14px] font-semibold tracking-tight">
                  Clouds<span className="text-ink-2">.exchange</span>
                </span>
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-ink-2">
                A multi-chain trading terminal for discovering tokens, tracking
                smart money, and executing with speed.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-10 text-[12px] sm:grid-cols-3">
              <div>
                <p className="mb-3 font-semibold text-ink">Product</p>
                <ul className="space-y-2 text-ink-2">
                  <li><a href="#terminal" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Terminal</a></li>
                  <li><a href="#features" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Features</a></li>
                  <li><a href="#ecosystem" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Ecosystem</a></li>
                  <li><a href="#rewards" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Rewards</a></li>
                  <li><Link href="/login" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Sign in</Link></li>
                </ul>
              </div>
              <div>
                <p className="mb-3 font-semibold text-ink">Company</p>
                <ul className="space-y-2 text-ink-2">
                  <li><a href="#faq" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">FAQ</a></li>
                  <li><a href="#waitlist" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Waitlist</a></li>
                </ul>
              </div>
              <div>
                <p className="mb-3 font-semibold text-ink">Legal</p>
                <ul className="space-y-2 text-ink-2">
                  <li><Link href="/terms" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Terms of Service</Link></li>
                  <li><Link href="/privacy" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Privacy Policy</Link></li>
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-line pt-6 text-[11px] text-ink-2 sm:flex-row sm:items-center">
            <span>© {new Date().getFullYear()} Clouds.exchange. All rights reserved.</span>
            <span>Crypto trading involves substantial risk. Only trade what you can afford to lose.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
