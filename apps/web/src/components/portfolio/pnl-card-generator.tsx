"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, ExternalLink, Loader2, Share2, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { formatCardDuration, formatCardPct, formatCardPrice, formatCardUsd, downloadPnlCard, PnlCardCanvas } from "@/components/portfolio/pnl-card";
import type { PnlCardBackground, PnlCardConfig, PnlCardLayout, PnlCardMetric, PnlCardSnapshot, PnlCardTheme } from "@/lib/pnl-card";
import type { PortfolioResponse, SavedPnlCard } from "@/lib/portfolio-client-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const THEMES: { id: PnlCardTheme; label: string }[] = [
  { id: "midnight", label: "Midnight" },
  { id: "emerald", label: "Emerald" },
  { id: "crimson", label: "Crimson" },
  { id: "gold", label: "Gold" },
  { id: "ocean", label: "Ocean" },
  { id: "mono", label: "Mono" },
];
const BACKGROUNDS: { id: PnlCardBackground; label: string }[] = [
  { id: "gradient", label: "Gradient" },
  { id: "solid", label: "Solid" },
  { id: "grid", label: "Grid" },
  { id: "glow", label: "Glow" },
];
const LAYOUTS: { id: PnlCardLayout; label: string }[] = [
  { id: "landscape", label: "Landscape" },
  { id: "portrait", label: "Portrait" },
];
const METRICS: { id: PnlCardMetric; label: string }[] = [
  { id: "entry", label: "Entry price" },
  { id: "exit", label: "Exit / current price" },
  { id: "investment", label: "Investment" },
  { id: "returnUsd", label: "P/L USD" },
  { id: "returnPct", label: "Return %" },
  { id: "duration", label: "Duration" },
  { id: "pnl", label: "Net P/L" },
  { id: "token", label: "Token" },
];
const DEFAULT_METRICS: PnlCardMetric[] = ["entry", "exit", "investment", "returnPct", "duration"];

interface Selection {
  kind: "open" | "realized";
  chain: string;
  tokenAddress: string;
  tradeId?: string;
  key: string;
  label: string;
}

interface GeneratorConfig {
  theme: PnlCardTheme;
  background: PnlCardBackground;
  layout: PnlCardLayout;
  metrics: PnlCardMetric[];
  username: string;
  headline: string;
  accent: string;
  showBranding: boolean;
}

const emptyConfig: GeneratorConfig = {
  theme: "midnight",
  background: "gradient",
  layout: "landscape",
  metrics: DEFAULT_METRICS,
  username: "",
  headline: "",
  accent: "",
  showBranding: true,
};

function tokenMeta(portfolio: PortfolioResponse, chain: string, address: string) {
  for (const balance of portfolio.balances) {
    if (balance.error || balance.chain !== chain) continue;
    const all = [...(balance.native ? [balance.native] : []), ...balance.tokens];
    const found = all.find((t) => t.mint.toLowerCase() === address.toLowerCase());
    if (found) return found;
  }
  return null;
}

function balanceTotals(portfolio: PortfolioResponse, chain: string, address: string) {
  let quantity = 0;
  let valueUsd = 0;
  let priced = false;
  for (const balance of portfolio.balances) {
    if (balance.error || balance.chain !== chain) continue;
    const all = [...(balance.native ? [balance.native] : []), ...balance.tokens];
    for (const token of all) {
      if (token.uiAmount <= 0 || token.mint.toLowerCase() !== address.toLowerCase()) continue;
      quantity += token.uiAmount;
      if (token.valueUsd != null) {
        valueUsd += token.valueUsd;
        priced = true;
      }
    }
  }
  return { quantity, valueUsd, priced };
}

function buildSelections(portfolio: PortfolioResponse): Selection[] {
  const out: Selection[] = [];
  for (const lot of portfolio.openLots) {
    if (lot.avgEntryUsd == null || lot.costBasisUsd <= 0) continue;
    const totals = balanceTotals(portfolio, lot.chain, lot.tokenAddress);
    if (totals.quantity <= 0 || !totals.priced || totals.valueUsd <= 0) continue;
    const meta = tokenMeta(portfolio, lot.chain, lot.tokenAddress);
    const symbol = lot.tokenSymbol ?? meta?.symbol ?? lot.tokenAddress.slice(0, 6);
    out.push({
      kind: "open",
      chain: lot.chain,
      tokenAddress: lot.tokenAddress,
      key: `open:${lot.chain}:${lot.tokenAddress.toLowerCase()}`,
      label: `Unrealized · ${symbol} (${formatCardUsd(totals.valueUsd - lot.costBasisUsd, true)})`,
    });
  }
  for (const row of portfolio.tradeHistory) {
    if (
      row.side !== "sell" ||
      !row.matched ||
      row.realizedPnlUsd == null ||
      row.entryPriceUsd == null ||
      row.exitPriceUsd == null ||
      row.costBasisUsd == null ||
      row.proceedsUsd == null
    ) {
      continue;
    }
    const symbol = row.tokenSymbol ?? tokenMeta(portfolio, row.chain, row.tokenAddress)?.symbol ?? row.tokenAddress.slice(0, 6);
    out.push({
      kind: "realized",
      chain: row.chain,
      tokenAddress: row.tokenAddress,
      tradeId: row.id,
      key: `sell:${row.id}`,
      label: `Realized · ${symbol} (${formatCardUsd(row.realizedPnlUsd, true)}) · ${new Date(row.createdAt).toLocaleDateString("en-US")}`,
    });
  }
  return out;
}

function buildPreview(
  portfolio: PortfolioResponse,
  selection: Selection | null,
  config: GeneratorConfig,
  fallbackUsername: string,
): { data: { tokenSymbol: string | null; config: PnlCardConfig; snapshot: PnlCardSnapshot } } | null {
  if (!selection) return null;
  const meta = tokenMeta(portfolio, selection.chain, selection.tokenAddress);
  const username = config.username.trim() || fallbackUsername || "trader";
  const parsedConfig: PnlCardConfig = {
    theme: config.theme,
    background: config.background,
    layout: config.layout,
    metrics: config.metrics.length ? config.metrics : DEFAULT_METRICS,
    username: username.replace(/[^a-zA-Z0-9_]/g, "") || undefined,
    headline: config.headline.trim() || undefined,
    accent: config.accent || undefined,
    showBranding: config.showBranding,
  };
  if (selection.kind === "open") {
    const lot = portfolio.openLots.find(
      (l) => l.chain === selection.chain && l.tokenAddress.toLowerCase() === selection.tokenAddress.toLowerCase(),
    );
    if (!lot || lot.avgEntryUsd == null || lot.costBasisUsd <= 0) return null;
    const totals = balanceTotals(portfolio, selection.chain, selection.tokenAddress);
    if (totals.quantity <= 0 || !totals.priced || totals.valueUsd <= 0) return null;
    const exitPrice = totals.valueUsd / totals.quantity;
    const pnl = totals.valueUsd - lot.costBasisUsd;
    const snapshot: PnlCardSnapshot = {
      tokenSymbol: lot.tokenSymbol ?? meta?.symbol ?? selection.tokenAddress.slice(0, 6),
      tokenName: meta?.name ?? null,
      tokenImageUrl: meta?.imageUrl ?? null,
      entryPriceUsd: lot.avgEntryUsd,
      exitPriceUsd: Math.round(exitPrice * 1e6) / 1e6,
      investmentUsd: Math.round(lot.costBasisUsd * 100) / 100,
      valueUsd: Math.round(totals.valueUsd * 100) / 100,
      pnlUsd: Math.round(pnl * 100) / 100,
      returnPct: Math.round((pnl / lot.costBasisUsd) * 1e6 * 100) / 1e6,
      durationSeconds: Math.max(0, Math.round((Date.now() - new Date(lot.firstBuyAt).getTime()) / 1000)),
      realized: false,
      openedAt: lot.firstBuyAt,
      closedAt: null,
      username,
      headline: parsedConfig.headline ?? "Unrealized PNL",
      generatedAt: new Date().toISOString(),
    };
    return { data: { tokenSymbol: snapshot.tokenSymbol, config: parsedConfig, snapshot } };
  }
  const sell = portfolio.tradeHistory.find((row) => row.id === selection.tradeId);
  if (
    !sell ||
    sell.realizedPnlUsd == null ||
    sell.entryPriceUsd == null ||
    sell.exitPriceUsd == null ||
    sell.costBasisUsd == null ||
    sell.proceedsUsd == null
  ) {
    return null;
  }
  const closeMs = new Date(sell.createdAt).getTime();
  const earlierBuys = portfolio.tradeHistory
    .filter(
      (row) =>
        row.side === "buy" &&
        row.chain === sell.chain &&
        row.tokenAddress.toLowerCase() === sell.tokenAddress.toLowerCase() &&
        new Date(row.createdAt).getTime() <= closeMs,
    )
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const openedAt = earlierBuys[0]?.createdAt ?? sell.createdAt;
  const snapshot: PnlCardSnapshot = {
    tokenSymbol: sell.tokenSymbol ?? meta?.symbol ?? selection.tokenAddress.slice(0, 6),
    tokenName: meta?.name ?? null,
    tokenImageUrl: meta?.imageUrl ?? null,
    entryPriceUsd: sell.entryPriceUsd,
    exitPriceUsd: sell.exitPriceUsd,
    investmentUsd: Math.round(sell.costBasisUsd * 100) / 100,
    valueUsd: Math.round(sell.proceedsUsd * 100) / 100,
    pnlUsd: Math.round(sell.realizedPnlUsd * 100) / 100,
    returnPct: sell.costBasisUsd > 0 ? Math.round((sell.realizedPnlUsd / sell.costBasisUsd) * 1e6 * 100) / 1e6 : 0,
    durationSeconds: Math.max(0, Math.round((closeMs - new Date(openedAt).getTime()) / 1000)),
    realized: true,
    openedAt,
    closedAt: sell.createdAt,
    username,
    headline: parsedConfig.headline ?? "Realized PNL",
    generatedAt: new Date().toISOString(),
  };
  return { data: { tokenSymbol: snapshot.tokenSymbol, config: parsedConfig, snapshot } };
}

export function PnlCardGenerator({ portfolio }: { portfolio: PortfolioResponse }) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [config, setConfig] = useState<GeneratorConfig>(() => ({ ...emptyConfig, username: user?.username ?? "" }));
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<SavedPnlCard | null>(null);
  const [previewCard, setPreviewCard] = useState<SavedPnlCard | null>(null);

  useEffect(() => {
    if (!config.username && user?.username) {
      setConfig((current) => ({ ...current, username: user.username }));
    }
  }, [user?.username, config.username]);

  const selections = useMemo(() => buildSelections(portfolio), [portfolio]);
  useEffect(() => {
    if (selections.length === 0) {
      setSelectedKey("");
      return;
    }
    if (!selections.some((s) => s.key === selectedKey)) setSelectedKey(selections[0].key);
  }, [selections, selectedKey]);

  const selection = selections.find((s) => s.key === selectedKey) ?? null;
  const preview = useMemo(
    () => buildPreview(portfolio, selection, config, user?.username ?? ""),
    [portfolio, selection, config, user?.username],
  );

  const cardsQuery = useQuery({
    queryKey: ["pnl-cards"],
    queryFn: () => api<{ cards: SavedPnlCard[] }>("/api/v1/portfolio/cards"),
  });

  const set = <K extends keyof GeneratorConfig>(key: K, value: GeneratorConfig[K]) =>
    setConfig((current) => ({ ...current, [key]: value }));

  const toggleMetric = (metric: PnlCardMetric) => {
    setConfig((current) => {
      const active = current.metrics.includes(metric);
      if (active && current.metrics.length === 1) {
        toast.error("Keep at least one metric on the card.");
        return current;
      }
      return {
        ...current,
        metrics: active ? current.metrics.filter((m) => m !== metric) : [...current.metrics, metric],
      };
    });
  };

  const createCard = async () => {
    if (!selection) {
      toast.error("Select a tracked open lot or matched sell first.");
      return;
    }
    setCreating(true);
    try {
      const body = {
        chain: selection.chain,
        tokenAddress: selection.tokenAddress,
        tradeId: selection.kind === "realized" ? selection.tradeId : undefined,
        config: {
          theme: config.theme,
          background: config.background,
          layout: config.layout,
          metrics: config.metrics,
          username: config.username.trim() ? config.username.trim() : undefined,
          headline: config.headline.trim() ? config.headline.trim() : undefined,
          accent: config.accent || undefined,
          showBranding: config.showBranding,
        },
      };
      const response = await api<{ card: SavedPnlCard }>("/api/v1/portfolio/cards", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCreated(response.card);
      setPreviewCard(null);
      void queryClient.invalidateQueries({ queryKey: ["pnl-cards"] });
      toast.success("PNL card published");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const showCard = previewCard ?? (created && !previewCard ? created : null) ?? (cardsQuery.data?.cards[0] ?? null);
  const showData = showCard
    ? { tokenSymbol: showCard.tokenSymbol, config: showCard.config, snapshot: showCard.snapshot }
    : preview?.data ?? null;

  const shareUrl = (slug: string) =>
    typeof window === "undefined" ? `/pnl/${slug}` : `${window.location.origin}/pnl/${slug}`;

  const copyLink = (slug: string) => {
    void navigator.clipboard.writeText(shareUrl(slug)).then(
      () => toast.success("Public link copied"),
      () => toast.error("Could not copy link"),
    );
  };

  const removeCard = async (id: string) => {
    try {
      await api(`/api/v1/portfolio/cards?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (showCard?.id === id) {
        setCreated(null);
        setPreviewCard(null);
      }
      void queryClient.invalidateQueries({ queryKey: ["pnl-cards"] });
      toast.success("Card removed");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="space-y-4 p-3">
      {
        <div className="grid gap-3 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)]">
          <div className="space-y-3 rounded-xl border border-line bg-surface/60 p-3">
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">1 · Choose real performance</div>
              {selections.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-2.5 py-2 text-[11px] leading-relaxed text-ink-3">
                  No card-ready positions yet. A card needs a confirmed buy with cost basis plus either a matched sell or a live priced balance.
                </p>
              ) : (
                <Select value={selectedKey} onValueChange={setSelectedKey}>
                  <SelectTrigger className="h-8 text-[11.5px]" aria-label="Performance to share">
                    <SelectValue placeholder="Select position or close" />
                  </SelectTrigger>
                  <SelectContent>
                    {selections.map((item) => (
                      <SelectItem key={item.key} value={item.key} className="text-[11.5px]">{item.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {selection ? (
                <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
                  {selection.kind === "realized"
                    ? "Realized close: entry is the average lot cost and exit is the matched sell price, net of fees."
                    : "Unrealized holding: entry is the average lot cost and exit is the live balance value per token."}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Theme
                <Select value={config.theme} onValueChange={(v) => set("theme", v as PnlCardTheme)}>
                  <SelectTrigger className="h-8 text-[11.5px]" aria-label="Theme"><SelectValue /></SelectTrigger>
                  <SelectContent>{THEMES.map((t) => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Background
                <Select value={config.background} onValueChange={(v) => set("background", v as PnlCardBackground)}>
                  <SelectTrigger className="h-8 text-[11.5px]" aria-label="Background"><SelectValue /></SelectTrigger>
                  <SelectContent>{BACKGROUNDS.map((b) => <SelectItem key={b.id} value={b.id}>{b.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Layout
                <Select value={config.layout} onValueChange={(v) => set("layout", v as PnlCardLayout)}>
                  <SelectTrigger className="h-8 text-[11.5px]" aria-label="Layout"><SelectValue /></SelectTrigger>
                  <SelectContent>{LAYOUTS.map((l) => <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Accent
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    aria-label="Accent color"
                    value={config.accent || "#7c6cff"}
                    onChange={(e) => set("accent", e.target.value)}
                    className="h-8 w-9 cursor-pointer rounded-md border border-line bg-panel p-0.5"
                  />
                  <button
                    type="button"
                    onClick={() => set("accent", "")}
                    className={cn(
                      "h-8 flex-1 rounded-md border px-2 text-[10px]",
                      config.accent ? "border-line text-ink-3 hover:text-ink" : "border-brand/40 bg-brand-dim text-brand-bright",
                    )}
                  >
                    Theme default
                  </button>
                </div>
              </label>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">Metrics</div>
              <div className="flex flex-wrap gap-1">
                {METRICS.map((metric) => {
                  const active = config.metrics.includes(metric.id);
                  return (
                    <button
                      key={metric.id}
                      type="button"
                      onClick={() => toggleMetric(metric.id)}
                      aria-pressed={active}
                      className={cn(
                        "rounded-lg border px-2 py-1 text-[10.5px] transition-colors",
                        active
                          ? "border-brand/45 bg-brand-dim text-brand-bright"
                          : "border-line text-ink-3 hover:border-white/20 hover:text-ink-2",
                      )}
                    >
                      {metric.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Username on card
                <Input
                  value={config.username}
                  onChange={(e) => set("username", e.target.value.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 32))}
                  placeholder="@handle"
                  className="h-8 text-[11.5px]"
                  aria-label="Username on card"
                />
              </label>
              <label className="space-y-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Headline
                <Input
                  value={config.headline}
                  onChange={(e) => set("headline", e.target.value.slice(0, 80))}
                  placeholder="Realized PNL"
                  className="h-8 text-[11.5px]"
                  aria-label="Card headline"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-ink-2">
              <input
                type="checkbox"
                checked={config.showBranding}
                onChange={(e) => set("showBranding", e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--brand)]"
              />
              Show Clouds.exchange branding
            </label>

            <div className="flex flex-wrap gap-2 border-t border-line pt-2.5">
              <Button size="sm" className="h-8 flex-1 text-[11.5px]" onClick={() => void createCard()} disabled={creating || !selection || !preview}>
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
                Publish &amp; get link
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-[11.5px]"
                disabled={!preview}
                onClick={() => {
                  if (!preview) return;
                  void downloadPnlCard(preview.data).then(
                    () => toast.success("PNG downloaded"),
                    (error) => toast.error(error instanceof Error ? error.message : "Download failed"),
                  );
                }}
              >
                <Download className="h-3.5 w-3.5" /> PNG
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                {showCard ? "Published card" : "Live preview"}
                {!showCard ? <span className="rounded bg-elevated px-1.5 py-0.5 text-[9px] font-medium normal-case text-ink-3">Unsaved</span> : null}
              </div>
              {showCard ? (
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 text-[10.5px]" onClick={() => copyLink(showCard.slug)}>
                    <Copy className="h-3 w-3" /> Copy link
                  </Button>
                  <Button asChild size="sm" variant="outline" className="h-7 text-[10.5px]">
                    <a href={`/pnl/${showCard.slug}`} target="_blank" rel="noreferrer noopener">
                      <ExternalLink className="h-3 w-3" /> Open public page
                    </a>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[10.5px]"
                    onClick={() =>
                      void downloadPnlCard({ tokenSymbol: showCard.tokenSymbol, config: showCard.config, snapshot: showCard.snapshot })
                        .then(() => toast.success("PNG downloaded"))
                        .catch((error) => toast.error(error instanceof Error ? error.message : "Download failed"))
                    }
                  >
                    <Download className="h-3 w-3" /> PNG
                  </Button>
                </div>
              ) : null}
            </div>
            {showData ? (
              <PnlCardCanvas data={showData} className="shadow-xl shadow-black/30" />
            ) : (
              <div className="grid min-h-[220px] place-items-center rounded-xl border border-dashed border-line px-4 text-center text-[11.5px] leading-relaxed text-ink-3">
                Select a tracked holding or realized close to preview a card. Cards are built only from confirmed trade history and live balance data.
              </div>
            )}
            {showCard ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[10.5px] text-ink-3">
                <span className="min-w-0 truncate font-mono">{shareUrl(showCard.slug)}</span>
                <span className="shrink-0">
                  {showCard.snapshot.realized ? "Realized" : "Unrealized"} · {formatCardPrice(showCard.snapshot.entryPriceUsd)} → {formatCardPrice(showCard.snapshot.exitPriceUsd)} · {formatCardPct(showCard.snapshot.returnPct)} · {formatCardDuration(showCard.snapshot.durationSeconds)}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      }

      <div className="rounded-xl border border-line">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="text-[11.5px] font-medium text-ink">Your published cards</span>
          <span className="text-[10px] text-ink-3">{cardsQuery.data?.cards.length ?? 0} saved · public pages hide wallets, user IDs and emails</span>
        </div>
        {cardsQuery.isLoading ? (
          <div className="px-3 py-5 text-[11px] text-ink-3">Loading cards…</div>
        ) : cardsQuery.error ? (
          <div className="px-3 py-4 text-[11px] text-down">{errorMessage(cardsQuery.error)}</div>
        ) : (cardsQuery.data?.cards.length ?? 0) === 0 ? (
          <div className="px-3 py-5 text-center text-[11px] text-ink-3">No cards published yet.</div>
        ) : (
          <ul className="divide-y divide-line/70">
            {cardsQuery.data!.cards.map((card) => (
              <li key={card.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewCard(card);
                    setCreated(null);
                  }}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-hover/60",
                    showCard?.id === card.id && "bg-hover/60",
                  )}
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line bg-elevated text-[10px] font-semibold text-ink-2">
                    {(card.tokenSymbol ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[11.5px] font-medium text-ink">
                      {card.tokenSymbol ?? "Token"} · <span className={cn((card.snapshot.pnlUsd ?? 0) >= 0 ? "text-up" : "text-down")}>{formatCardUsd(card.snapshot.pnlUsd, true)}</span> ({formatCardPct(card.snapshot.returnPct)})
                    </span>
                    <span className="block truncate text-[10px] text-ink-3">
                      {card.snapshot.realized ? "Realized" : "Unrealized"} · {new Date(card.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </span>
                </button>
                <Button size="sm" variant="outline" className="h-7 text-[10.5px]" onClick={() => copyLink(card.slug)}>
                  <Copy className="h-3 w-3" /> Link
                </Button>
                <a
                  href={`/pnl/${card.slug}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="focus-ring inline-flex h-7 items-center gap-1 rounded-md border border-line px-2 text-[10.5px] text-ink-2 hover:bg-hover"
                >
                  <ExternalLink className="h-3 w-3" /> Open
                </a>
                <button
                  type="button"
                  onClick={() => void removeCard(card.id)}
                  className="rounded p-1.5 text-ink-3 transition-colors hover:bg-hover hover:text-down"
                  aria-label={`Delete card for ${card.tokenSymbol ?? "token"}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
