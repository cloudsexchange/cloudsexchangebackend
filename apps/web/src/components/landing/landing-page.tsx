import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ChartCandlestick,
  HandCoins,
  Medal,
  Orbit,
  Radar,
  ScanSearch,
} from "lucide-react";
import { CHAINS } from "@clouds/core";
import { ChainIcon } from "@/components/common/chain-icon";
import { LandingNav } from "./landing-nav";
import { MarketTableMock, TerminalPreview, ChartMock, TradeTicketMock, TradesFeedMock, ROWS } from "./terminal-mock";
import { ChainMarquee } from "./chain-marquee";
import { HeroBackdrop } from "./hero-backdrop";
import { WaitlistForm } from "./waitlist-form";
import { LandingFaq } from "./faq";
import { Reveal } from "./reveal";

/**
 * Public pre-launch landing page. Rendered at "/" (and "/home") for
 * logged-out visitors while waitlist mode is on; authenticated users are
 * redirected to /pulse. Hero photography is NASA public-domain imagery;
 * product visuals are static recreations of the real terminal — no
 * fabricated live statistics.
 */

const LIVE_CHAINS = CHAINS.filter((c) => c.status !== "coming_soon");
const ROADMAP_CHAINS = CHAINS.filter((c) => c.status === "coming_soon");
const EVM_CHAIN_COUNT = LIVE_CHAINS.filter((c) => c.id !== "solana").length;

const FEATURE_ROWS = [
  {
    n: "01",
    icon: Orbit,
    eyebrow: "Discover",
    title: "Find the next move before it trends.",
    body: "New launches, migrating pools, and trending tokens surface the moment they appear — across Solana and every EVM chain we index. Filter by chain, liquidity, and age without leaving the feed.",
    points: ["Live launch detection", "Trenches and new-pairs boards", "Multi-chain discovery"],
    visual: "table" as const,
  },
  {
    n: "02",
    icon: ChartCandlestick,
    eyebrow: "Trade",
    title: "One ticket. Every order type.",
    body: "Market, limit, stop-loss, take-profit and DCA orders on every supported chain. Connect an external wallet or use the non-custodial embedded wallet — one account, every ecosystem.",
    points: ["Limit, TP/SL and DCA orders", "Embedded + external wallets", "Jupiter and 0x routing"],
    visual: "ticket" as const,
  },
  {
    n: "03",
    icon: ScanSearch,
    eyebrow: "Analyze",
    title: "See what the market sees.",
    body: "Candles down to one-second intervals with drawing tools, holder and security checks, and smart-money context — the full picture next to the buy button, not in a second tab.",
    points: ["Advanced charting + drawings", "Token security checks", "Smart-money tracking"],
    visual: "chart" as const,
  },
  {
    n: "04",
    icon: Radar,
    eyebrow: "Track",
    title: "Never miss the wallets that matter.",
    body: "Follow wallets and accounts you trust, catch community callouts, and keep a synced watchlist across devices. Every move they make lands in your feed — on whichever chain it happens.",
    points: ["Wallet and social trackers", "Community callouts", "Watchlist and portfolio"],
    visual: "feed" as const,
  },
];

function FeatureVisual({ kind }: { kind: (typeof FEATURE_ROWS)[number]["visual"] }) {
  switch (kind) {
    case "table":
      return <MarketTableMock rows={ROWS.slice(0, 5)} />;
    case "ticket":
      return <TradeTicketMock />;
    case "chart":
      return (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <ChartMock />
          <SecurityFlagsMock />
        </div>
      );
    case "feed":
      return <TradesFeedMock />;
  }
}

const REWARD_CARDS = [
  {
    icon: HandCoins,
    title: "Referral rewards",
    body: "Share your link and earn a share of platform fees from every trader you bring in. Rewards accrue automatically and are computed from recorded fees — visible in your dashboard.",
  },
  {
    icon: Medal,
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
    <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)]">
      <div className="border-b border-line px-4 py-2.5 text-[11px] font-medium uppercase tracking-wider text-ink-2">
        Security check
      </div>
      <div className="divide-y divide-line/60">
        {checks.map((c) => (
          <div key={c.label} className="flex items-center gap-2.5 px-4 py-2.5 text-[12px]">
            <span className={`h-1.5 w-1.5 rounded-full ${c.ok ? "bg-up" : "bg-warn"}`} />
            <span className="text-ink-2">{c.label}</span>
            <span className={`ml-auto font-mono ${c.ok ? "text-up" : "text-warn"}`}>{c.value}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-line px-4 py-2.5 text-[11px] text-ink-2">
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

      {/* Hero — full-bleed artwork with asymmetric bottom-left editorial type.
          Pulled up under the transparent navbar so the photography runs
          edge-to-edge behind the navigation. */}
      <section className="relative -mt-16 overflow-hidden">
        <HeroBackdrop />
        <div className="relative mx-auto flex min-h-[100svh] max-w-7xl flex-col justify-end px-4 pb-24 pt-28 sm:px-8 sm:pb-28">
          {/* Cool light bloom behind the headline. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-[480px] w-[720px] rounded-full bg-[radial-gradient(closest-side,rgba(59,130,246,0.14),transparent)]"
          />
          <div className="max-w-3xl">
            <Reveal>
              <Image
                src="/clouds-exchange-nobg.png"
                alt=""
                width={56}
                height={56}
                className="h-14 w-14 object-contain drop-shadow-[0_6px_20px_rgba(59,130,246,0.35)]"
              />
            </Reveal>
            <Reveal delay={100} blur>
              <h1 className="mt-7 text-balance text-[44px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-[64px] lg:text-[84px]">
                Trade beyond
                <br />
                <span className="bg-gradient-to-r from-ink via-ink to-ink-2 bg-clip-text text-transparent">
                  the ordinary.
                </span>
              </h1>
            </Reveal>
            <Reveal delay={200} blur>
              <p className="mt-7 max-w-xl text-pretty text-[16px] leading-relaxed text-ink-2 sm:text-[17px]">
                Discover emerging tokens, track smart money, and trade across Solana
                and {EVM_CHAIN_COUNT} EVM chains from one unified terminal.
              </p>
            </Reveal>
            <Reveal delay={300}>
              <div className="mt-10 flex flex-col items-start gap-3 sm:flex-row">
                <a
                  href="#waitlist"
                  className="btn-3d inline-flex h-12 items-center gap-2 rounded-lg px-8 text-[14px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
                >
                  Join the waitlist <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href="#terminal"
                  className="btn-3d-ghost inline-flex h-12 items-center rounded-lg border border-white/15 bg-white/[0.04] px-8 text-[14px] font-medium text-ink backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
                >
                  Explore the platform
                </a>
              </div>
            </Reveal>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-bg via-bg/60 to-transparent" />
      </section>

      <ChainMarquee />

      {/* Terminal showcase */}
      <section id="terminal" className="relative border-t border-line bg-surface/50">
        <div className="mx-auto max-w-7xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-32">
          <div className="mx-auto max-w-2xl text-center">
            <Reveal>
              <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-brand-bright">Terminal</p>
              <h2 className="mt-4 text-balance text-[32px] font-semibold tracking-[-0.02em] sm:text-[44px]">
                Everything moves. Stay ahead.
              </h2>
              <p className="mx-auto mt-5 max-w-lg text-[15px] leading-relaxed text-ink-2">
                A unified trading environment built to help you discover
                opportunities, understand the market, and execute with confidence.
              </p>
            </Reveal>
          </div>
          <div className="relative mx-auto mt-16 max-w-6xl">
            <Reveal blur className="visual-hover">
              <TerminalPreview />
            </Reveal>
            <Reveal delay={220} className="absolute -bottom-8 right-2 hidden w-72 transition-transform duration-300 hover:-translate-y-1.5 hover:rotate-1 lg:block xl:right-10">
              <TradesFeedMock />
            </Reveal>
          </div>
          <div className="h-10" />
          <Reveal>
            <p className="mt-2 text-center text-[11.5px] text-ink-2">
              Interface preview — figures shown are illustrative, not live market data.
            </p>
          </Reveal>
        </div>
      </section>

      {/* Features — editorial asymmetric rows */}
      <section id="features" className="border-t border-line">
        <div className="mx-auto max-w-7xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-32">
          <Reveal>
            <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-brand-bright">Features</p>
            <h2 className="mt-4 max-w-2xl text-balance text-[32px] font-semibold tracking-[-0.02em] sm:text-[44px]">
              One terminal. Every stage of the trade.
            </h2>
          </Reveal>

          <div className="mt-20 space-y-24 sm:space-y-32">
            {FEATURE_ROWS.map((row, i) => {
              const flip = i % 2 === 1;
              return (
                <div
                  key={row.n}
                  className={`grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 ${flip ? "lg:[&>*:first-child]:order-2" : ""}`}
                >
                  <Reveal className="group min-w-0">
                    <div className="flex items-center gap-4">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-elevated text-brand-bright transition-colors duration-300 group-hover:border-brand/60 group-hover:bg-brand-dim">
                        <row.icon className="icon-pop h-5 w-5" />
                      </span>
                      <div>
                        <p className="font-mono text-[13px] text-brand-bright">{row.n}</p>
                        <p className="mt-1 text-[12px] font-semibold uppercase tracking-[0.16em] text-ink-2">{row.eyebrow}</p>
                      </div>
                    </div>
                    <h3 className="mt-5 text-balance text-[26px] font-semibold tracking-[-0.02em] sm:text-[34px]">
                      {row.title}
                    </h3>
                    <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-2">{row.body}</p>
                    <ul className="mt-6 space-y-2.5">
                      {row.points.map((point) => (
                        <li key={point} className="flex items-center gap-3 text-[13.5px] text-ink-2">
                          <span className="h-1 w-1 rounded-full bg-brand-bright" />
                          {point}
                        </li>
                      ))}
                    </ul>
                  </Reveal>
                  <Reveal delay={120} className="visual-hover min-w-0">
                    <FeatureVisual kind={row.visual} />
                  </Reveal>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Ecosystem */}
      <section id="ecosystem" className="border-t border-line bg-surface/50">
        <div className="mx-auto max-w-7xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-2 lg:items-center">
            <div className="min-w-0">
              <Reveal>
              <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-brand-bright">Ecosystem</p>
              <h2 className="mt-4 text-balance text-[32px] font-semibold tracking-[-0.02em] sm:text-[40px]">
                One terminal. Multiple ecosystems.
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-2">
                The same discovery feeds, charts, and execution stack run on every
                chain we support — switch networks without switching tools.
              </p>
              </Reveal>
            </div>
            <div className="min-w-0">
              <Reveal delay={120}>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {LIVE_CHAINS.map((chain) => (
                  <div
                    key={chain.id}
                    className="flex items-center gap-2.5 rounded-lg border border-line bg-panel px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all duration-300 hover:-translate-y-0.5 hover:border-line-strong hover:bg-elevated hover:shadow-[0_10px_24px_-12px_rgba(0,0,0,0.8)]"
                  >
                    <ChainIcon chain={chain.id} size={18} />
                    <span className="text-[13px] font-medium text-ink">{chain.name}</span>
                  </div>
                ))}
              </div>
              {ROADMAP_CHAINS.length > 0 ? (
                <p className="mt-5 text-[12.5px] text-ink-2">
                  On the roadmap: {ROADMAP_CHAINS.map((c) => c.name).join(", ")}.
                </p>
              ) : null}
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* Rewards */}
      <section id="rewards" className="border-t border-line">
        <div className="mx-auto max-w-7xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-28">
          <div className="max-w-2xl">
            <Reveal>
              <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-brand-bright">Rewards</p>
              <h2 className="mt-4 text-balance text-[32px] font-semibold tracking-[-0.02em] sm:text-[40px]">
                Trading pays you back.
              </h2>
              <p className="mt-5 text-[15px] leading-relaxed text-ink-2">
                Activity in the terminal feeds real rewards — referral earnings and
                a public record of performance, not points you can't verify.
              </p>
            </Reveal>
          </div>
          <div className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
            {REWARD_CARDS.map((card, i) => (
              <Reveal key={card.title} delay={i * 100} className="group bg-panel">
                <div className="h-full bg-panel p-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors duration-300 group-hover:bg-elevated">
                  <card.icon className="icon-pop h-5 w-5 text-brand-bright" />
                  <h3 className="mt-4 text-[17px] font-semibold">{card.title}</h3>
                  <p className="mt-2.5 text-[13.5px] leading-relaxed text-ink-2">{card.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Waitlist CTA */}
      <section id="waitlist" className="relative border-t border-line bg-surface/50">
        <div className="mx-auto max-w-7xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-32">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:items-center">
            {/* Soft brand light bloom behind the headline for depth. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/3 h-[420px] w-[720px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(59,130,246,0.13),transparent)]"
            />
            <div className="relative min-w-0">
              <Reveal>
              <h2 className="text-balance text-[32px] font-semibold tracking-[-0.02em] sm:text-[44px]">
                Be there from the beginning.
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-2">
                Get early access to Clouds.exchange and experience a different way
                to navigate crypto markets. Spots are limited while we onboard
                early users.
              </p>
              </Reveal>
            </div>
            <div className="relative min-w-0">
              <Reveal delay={120}>
                <WaitlistForm />
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="border-t border-line">
        <div className="mx-auto max-w-3xl scroll-mt-16 px-4 py-24 sm:px-8 sm:py-28">
          <Reveal>
            <h2 className="text-center text-[30px] font-semibold tracking-[-0.02em] sm:text-[38px]">
              Questions, answered.
            </h2>
          </Reveal>
          <div className="mt-12">
            <LandingFaq />
          </div>
          <Reveal delay={140}>
            <div className="mt-12 text-center">
              <a
                href="#waitlist"
                className="btn-3d inline-flex h-12 items-center gap-2 rounded-lg px-7 text-[14px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
              >
                Join the waitlist <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      </main>

      {/* Footer */}
      <footer className="border-t border-line">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-8">
          <div className="flex flex-col gap-12 md:flex-row md:justify-between">
            <div className="max-w-sm">
              <div className="flex items-center gap-2.5">
                <Image src="/clouds-exchange-nobg.png" alt="" width={26} height={26} className="h-7 w-7 object-contain" />
                <span className="text-[15px] font-semibold tracking-tight">
                  Clouds<span className="text-ink-2">.exchange</span>
                </span>
              </div>
              <p className="mt-4 text-[13px] leading-relaxed text-ink-2">
                A multi-chain trading terminal for discovering tokens, tracking
                smart money, and executing with speed.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-10 text-[13px] sm:grid-cols-3">
              <div>
                <p className="mb-4 font-semibold text-ink">Product</p>
                <ul className="space-y-2 text-ink-2">
                  <li><a href="#terminal" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Terminal</a></li>
                  <li><a href="#features" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Features</a></li>
                  <li><a href="#ecosystem" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Ecosystem</a></li>
                  <li><a href="#rewards" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Rewards</a></li>
                  <li><Link href="/login" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Sign in</Link></li>
                </ul>
              </div>
              <div>
                <p className="mb-4 font-semibold text-ink">Company</p>
                <ul className="space-y-2 text-ink-2">
                  <li><a href="#faq" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">FAQ</a></li>
                  <li><a href="#waitlist" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Waitlist</a></li>
                </ul>
              </div>
              <div>
                <p className="mb-4 font-semibold text-ink">Legal</p>
                <ul className="space-y-2 text-ink-2">
                  <li><Link href="/terms" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Terms of Service</Link></li>
                  <li><Link href="/privacy" className="inline-flex items-center py-3.5 -my-2 transition-colors hover:text-ink">Privacy Policy</Link></li>
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-14 flex flex-col items-start justify-between gap-3 border-t border-line pt-7 text-[12px] text-ink-2 sm:flex-row sm:items-center">
            <span>© {new Date().getFullYear()} Clouds.exchange. All rights reserved.</span>
            <span>Crypto trading involves substantial risk. Only trade what you can afford to lose.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
