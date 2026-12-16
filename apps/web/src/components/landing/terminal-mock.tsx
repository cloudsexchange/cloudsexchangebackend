import { CHAINS } from "@clouds/core";

/**
 * Static product preview for the landing page. Recreates the terminal's
 * layout language (panel, line, ink tokens, mono figures) with illustrative
 * rows — it is a UI study, not a data feed, and says so in the section copy.
 */

export const ROWS = [
  { sym: "NOVA", name: "Nova", chain: "solana", price: "0.00421", chg: "+18.4%", mcap: "4.2M", vol: "1.1M", liq: "212K", txns: "8,412", up: true, spark: "0,14 8,12 16,13 24,9 32,10 40,6 48,7 56,3 64,4" },
  { sym: "APEX", name: "Apex", chain: "solana", price: "0.1820", chg: "+42.1%", mcap: "18.6M", vol: "4.8M", liq: "640K", txns: "21,930", up: true, spark: "0,16 8,14 16,15 24,10 32,11 40,7 48,8 56,4 64,5" },
  { sym: "ORBT", name: "Orbit", chain: "base", price: "0.0312", chg: "-3.8%", mcap: "2.9M", vol: "640K", liq: "148K", txns: "5,204", up: false, spark: "0,4 8,6 16,5 24,9 32,8 40,12 48,11 56,15 64,14" },
  { sym: "PXL", name: "Pixel", chain: "ethereum", price: "1.284", chg: "+6.2%", mcap: "9.7M", vol: "2.2M", liq: "388K", txns: "7,655", up: true, spark: "0,15 8,13 16,14 24,11 32,12 40,9 48,10 56,7 64,8" },
  { sym: "VLT", name: "Vault", chain: "solana", price: "0.000912", chg: "+9.7%", mcap: "912K", vol: "310K", liq: "96K", txns: "3,118", up: true, spark: "0,16 8,15 16,13 24,12 32,10 40,9 48,8 56,6 64,5" },
  { sym: "KRNL", name: "Kernel", chain: "arbitrum", price: "0.4521", chg: "-1.4%", mcap: "14.2M", vol: "1.9M", liq: "512K", txns: "9,870", up: false, spark: "0,5 8,7 16,6 24,8 32,7 40,10 48,9 56,12 64,11" },
];

const CHAIN_ACCENT: Record<string, string> = Object.fromEntries(
  CHAINS.map((c) => [c.id, c.accent]),
);

function Spark({ points, up }: { points: string; up: boolean }) {
  return (
    <svg viewBox="0 0 64 20" className="h-6 w-20 shrink-0" aria-hidden="true">
      <polyline
        points={points}
        fill="none"
        stroke={up ? "var(--up)" : "var(--down)"}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChainChip({ id }: { id: string }) {
  const chain = CHAINS.find((c) => c.id === id);
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-ink-2">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: CHAIN_ACCENT[id] ?? "var(--ink-3)" }} />
      {chain?.shortName ?? id}
    </span>
  );
}

/** Compact market table — the Trenches/Pulse view. */
export function MarketTableMock({ rows = ROWS }: { rows?: typeof ROWS }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] ring-1 ring-inset ring-white/[0.06]">
      <div className="flex min-w-[560px] items-center gap-3 border-b border-line px-3.5 py-2.5 text-[11px] font-medium uppercase tracking-wider text-ink-2">
        <span className="w-28">Token</span>
        <span className="w-16 text-right">Price</span>
        <span className="hidden w-16 text-right sm:block">Mcap</span>
        <span className="hidden w-14 text-right md:block">Vol</span>
        <span className="hidden w-14 text-right lg:block">Liq</span>
        <span className="hidden flex-1 justify-end lg:flex">Txns</span>
        <span className="ml-auto" />
      </div>
      {rows.map((row) => (
        <div
          key={row.sym}
          className="flex min-w-[560px] items-center gap-3 border-b border-line/60 px-3 py-2.5 text-[12px] last:border-0 hover:bg-hover/60"
        >
          <span className="flex w-28 items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-elevated text-[9px] font-semibold text-ink-2">
              {row.sym.slice(0, 2)}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium text-ink">{row.sym}</span>
              <ChainChip id={row.chain} />
            </span>
          </span>
          <span className="w-16 text-right font-mono text-ink">${row.price}</span>
          <span className="hidden w-16 text-right font-mono text-ink-2 sm:block">${row.mcap}</span>
          <span className="hidden w-14 text-right font-mono text-ink-2 md:block">${row.vol}</span>
          <span className="hidden w-14 text-right font-mono text-ink-2 lg:block">${row.liq}</span>
          <span className="hidden flex-1 justify-end font-mono text-ink-2 lg:flex">{row.txns}</span>
          <span className="ml-auto flex items-center justify-end gap-1.5">
            <span className={row.up ? "text-[11px] font-medium text-up" : "text-[11px] font-medium text-down"}>
              {row.chg}
            </span>
            <Spark points={row.spark} up={row.up} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Candlestick chart panel — the trade view. */
export function ChartMock() {
  // Deterministic pseudo-random walk so the mock is stable between renders.
  const candles = Array.from({ length: 48 }, (_, i) => {
    const seed = Math.sin(i * 12.9898) * 43758.5453;
    const r = seed - Math.floor(seed);
    const up = r > 0.45;
    const x = i * 8;
    const base = 60 + Math.sin(i / 4) * 18 + r * 10;
    const h = base + 8 + r * 6;
    const l = base - 8 - r * 4;
    return { x, up, h, l, o: base + (up ? 4 : -4), c: base + (up ? -2 : 4) };
  });
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] ring-1 ring-inset ring-white/[0.06]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2">
        <span className="text-[12px] font-semibold text-ink">NOVA / SOL</span>
        <span className="rounded border border-line px-1.5 py-0.5 text-[9px] text-ink-2">1m</span>
        <span className="rounded border border-line px-1.5 py-0.5 text-[9px] text-ink-2">5m</span>
        <span className="rounded border border-brand-dim bg-brand-dim px-1.5 py-0.5 text-[9px] text-brand-bright">15m</span>
        <span className="ml-auto font-mono text-[12px] text-ink">$0.00421</span>
        <span className="font-mono text-[11px] text-up">+18.4%</span>
      </div>
      <svg viewBox="0 0 400 160" className="block h-44 w-full" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <line key={i} x1="0" x2="400" y1={i * 32 + 8} y2={i * 32 + 8} stroke="var(--line)" strokeWidth="0.5" />
        ))}
        {candles.map((c, i) => (
          <g key={i}>
            <line x1={c.x + 3} x2={c.x + 3} y1={c.h} y2={c.l} stroke={c.up ? "var(--up)" : "var(--down)"} strokeWidth="1" />
            <rect
              x={c.x}
              y={Math.min(c.o, c.c)}
              width="6"
              height={Math.max(2, Math.abs(c.o - c.c))}
              fill={c.up ? "var(--up)" : "var(--down)"}
              opacity="0.85"
            />
          </g>
        ))}
      </svg>
      <div className="flex items-center gap-4 border-t border-line px-3.5 py-2.5 text-[11px] text-ink-2">
        <span>O <span className="font-mono text-ink-2">0.00398</span></span>
        <span>H <span className="font-mono text-ink-2">0.00436</span></span>
        <span>L <span className="font-mono text-ink-2">0.00391</span></span>
        <span>C <span className="font-mono text-ink-2">0.00421</span></span>
        <span className="ml-auto">Vol <span className="font-mono text-ink-2">1.1M</span></span>
      </div>
    </div>
  );
}

/** Trade ticket — buy/sell panel. */
export function TradeTicketMock() {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] ring-1 ring-inset ring-white/[0.06]">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="rounded bg-up/15 px-2 py-0.5 text-[11px] font-semibold text-up">Buy</span>
        <span className="rounded px-2 py-0.5 text-[11px] font-semibold text-ink-2">Sell</span>
        <span className="ml-auto text-[11px] text-ink-2">Market · Limit · DCA</span>
      </div>
      <div className="space-y-2.5 p-4">
        <div className="flex items-center justify-between rounded-md border border-line bg-elevated px-2.5 py-2.5 text-[12px]">
          <span className="text-ink-2">You pay</span>
          <span className="font-mono text-ink">0.5 SOL</span>
        </div>
        <div className="flex items-center justify-between rounded-md border border-line bg-elevated px-2.5 py-2.5 text-[12px]">
          <span className="text-ink-2">You receive</span>
          <span className="font-mono text-ink">≈ 118,400 NOVA</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {["0.1", "0.5", "1", "Max"].map((v) => (
            <span key={v} className="rounded-md border border-line py-1 text-center font-mono text-[11px] text-ink-2">
              {v}
            </span>
          ))}
        </div>
        <div className="rounded-md bg-brand py-2.5 text-center text-[13px] font-semibold text-white">
          Buy NOVA
        </div>
        <div className="flex items-center justify-between text-[11px] text-ink-2">
          <span>Price impact <span className="font-mono text-ink-2">0.4%</span></span>
          <span>Fee <span className="font-mono text-ink-2">0.75%</span></span>
        </div>
      </div>
    </div>
  );
}

/** Live trade feed strip. */
export function TradesFeedMock() {
  const trades = [
    { side: "buy", who: "7xKf…9Qp", amt: "2.4 SOL", sym: "NOVA", up: true },
    { side: "sell", who: "3mBd…T2w", amt: "840K PXL", sym: "PXL", up: false },
    { side: "buy", who: "9pLm…Vx4", amt: "1.1 SOL", sym: "APEX", up: true },
    { side: "buy", who: "5tRq…Hs8", amt: "320 USDC", sym: "ORBT", up: true },
    { side: "sell", who: "2nWc…Jd1", amt: "5.8 SOL", sym: "VLT", up: false },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] ring-1 ring-inset ring-white/[0.06]">
      <div className="border-b border-line px-3.5 py-2.5 text-[11px] font-medium uppercase tracking-wider text-ink-2">
        Live trades
      </div>
      <div className="divide-y divide-line/60">
        {trades.map((t, i) => (
          <div key={i} className="flex items-center gap-2 px-3.5 py-2 text-[12px]">
            <span className={`w-8 text-[9px] font-semibold uppercase ${t.side === "buy" ? "text-up" : "text-down"}`}>
              {t.side}
            </span>
            <span className="font-mono text-ink-2">{t.who}</span>
            <span className="ml-auto font-mono text-ink-2">{t.amt}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Composed hero visual: table + chart + ticket, offset like a real desk. */
export function TerminalPreview({ variant = "hero" }: { variant?: "hero" | "showcase" }) {
  if (variant === "showcase") {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <MarketTableMock rows={ROWS.slice(0, 5)} />
          <TradesFeedMock />
        </div>
        <div className="min-w-0 space-y-3">
          <ChartMock />
          <TradeTicketMock />
        </div>
      </div>
    );
  }
  return (
    <div className="relative">
      <div className="overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)] ring-1 ring-inset ring-white/[0.07]">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <span className="h-2 w-2 rounded-full bg-line-strong" />
          <span className="h-2 w-2 rounded-full bg-line-strong" />
          <span className="h-2 w-2 rounded-full bg-line-strong" />
          <span className="ml-2 text-[11px] text-ink-2">clouds.exchange — terminal preview</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-ink-2">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-up" />
            Live
          </span>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <MarketTableMock rows={ROWS.slice(0, 4)} />
          </div>
          <div className="min-w-0 space-y-3">
            <ChartMock />
            <TradeTicketMock />
          </div>
        </div>
      </div>
    </div>
  );
}
