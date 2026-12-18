"use client";

import { useEffect, useRef, useState } from "react";
import type { PnlCardBackground, PnlCardConfig, PnlCardLayout, PnlCardMetric, PnlCardSnapshot, PnlCardTheme } from "@/lib/pnl-card";

export type { PnlCardConfig, PnlCardMetric, PnlCardLayout, PnlCardBackground, PnlCardSnapshot, PnlCardTheme };

export interface PnlCardData {
  tokenSymbol: string | null;
  config: PnlCardConfig;
  snapshot: PnlCardSnapshot;
}

const THEME: Record<PnlCardTheme, { bg1: string; bg2: string; panel: string; line: string; text: string; muted: string; accent: string }> = {
  midnight: { bg1: "#080a14", bg2: "#151a34", panel: "rgba(16,18,34,0.82)", line: "rgba(255,255,255,0.09)", text: "#f8fafc", muted: "#9aa3b8", accent: "#7c6cff" },
  emerald: { bg1: "#03130d", bg2: "#0b2b1d", panel: "rgba(7,26,18,0.82)", line: "rgba(134,239,172,0.14)", text: "#f0fdf4", muted: "#9fc9b4", accent: "#22c55e" },
  crimson: { bg1: "#170608", bg2: "#361119", panel: "rgba(34,10,14,0.82)", line: "rgba(252,165,165,0.14)", text: "#fff5f5", muted: "#c9a1a6", accent: "#ef4444" },
  gold: { bg1: "#140f04", bg2: "#2e2509", panel: "rgba(30,23,7,0.82)", line: "rgba(253,224,71,0.16)", text: "#fefce8", muted: "#c9b982", accent: "#eab308" },
  ocean: { bg1: "#03101a", bg2: "#0b2436", panel: "rgba(6,20,31,0.82)", line: "rgba(125,211,252,0.15)", text: "#f0f9ff", muted: "#93b4c8", accent: "#38bdf8" },
  mono: { bg1: "#09090b", bg2: "#18181b", panel: "rgba(24,24,27,0.86)", line: "rgba(255,255,255,0.1)", text: "#fafafa", muted: "#a1a1aa", accent: "#e4e4e7" },
};

export function formatCardPrice(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "$0";
  const abs = Math.abs(value);
  if (abs >= 1) {
    return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: abs >= 1000 ? 2 : 4 })}`;
  }
  const digits = Math.min(10, Math.max(4, Math.floor(-Math.log10(abs)) + 4));
  return `$${value.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function formatCardUsd(value: number, signed = false): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const prefix = signed ? (value > 0 ? "+" : value < 0 ? "-" : "") : value < 0 ? "-" : "";
  const digits = abs >= 1000 ? 0 : 2;
  return `${prefix}$${abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatCardPct(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function formatCardDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "<1m";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${Math.max(1, Math.floor(seconds))}s`;
}

function metricEntries(data: PnlCardData): { label: string; value: string; tone?: "pnl" }[] {
  const s = data.snapshot;
  const out: { label: string; value: string; tone?: "pnl" }[] = [];
  for (const metric of data.config.metrics) {
    switch (metric) {
      case "entry":
        out.push({ label: "Entry", value: formatCardPrice(s.entryPriceUsd) });
        break;
      case "exit":
        out.push({ label: s.realized ? "Exit" : "Current", value: formatCardPrice(s.exitPriceUsd) });
        break;
      case "investment":
        out.push({ label: "Investment", value: formatCardUsd(s.investmentUsd) });
        break;
      case "returnUsd":
        out.push({ label: "P/L", value: formatCardUsd(s.pnlUsd, true), tone: "pnl" });
        break;
      case "returnPct":
        out.push({ label: "Return", value: formatCardPct(s.returnPct), tone: "pnl" });
        break;
      case "duration":
        out.push({ label: "Duration", value: formatCardDuration(s.durationSeconds) });
        break;
      case "pnl":
        out.push({ label: "Net P/L", value: formatCardUsd(s.pnlUsd, true), tone: "pnl" });
        break;
      case "token":
        out.push({ label: "Token", value: s.tokenSymbol || "—" });
        break;
    }
  }
  return out;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    img.crossOrigin = "anonymous";
    img.onload = () => done(img);
    img.onerror = () => done(null);
    window.setTimeout(() => done(null), 4000);
    img.src = url;
  });
}

export async function drawPnlCard(
  canvas: HTMLCanvasElement,
  data: PnlCardData,
  image?: HTMLImageElement | null,
): Promise<void> {
  const { config, snapshot: s } = data;
  const theme = THEME[config.theme] ?? THEME.midnight;
  const layout: PnlCardLayout = config.layout;
  const W = layout === "portrait" ? 900 : 1200;
  const H = layout === "portrait" ? 1200 : 630;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const accent = config.accent ?? theme.accent;

  // Background
  if (config.background === "solid") {
    ctx.fillStyle = theme.bg1;
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, theme.bg1);
    grad.addColorStop(1, theme.bg2);
    ctx.fillStyle = grad;
  }
  ctx.fillRect(0, 0, W, H);

  if (config.background === "glow") {
    const glow1 = ctx.createRadialGradient(W * 0.15, H * 0.1, 0, W * 0.15, H * 0.1, W * 0.55);
    glow1.addColorStop(0, `${accent}55`);
    glow1.addColorStop(1, "transparent");
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, W, H);
    const glow2 = ctx.createRadialGradient(W * 0.9, H * 0.92, 0, W * 0.9, H * 0.92, W * 0.5);
    glow2.addColorStop(0, `${s.pnlUsd >= 0 ? "#22c55e" : "#ef4444"}33`);
    glow2.addColorStop(1, "transparent");
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);
  }
  if (config.background === "grid") {
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
  }

  const pad = layout === "portrait" ? 56 : 52;
  const font = (weight: number, size: number) => `${weight} ${size}px Inter, "Segoe UI", Arial, sans-serif`;
  const pnlColor = s.pnlUsd > 0 ? "#22c55e" : s.pnlUsd < 0 ? "#ef4444" : "#94a3b8";

  if (config.showBranding) {
    // Brand mark
    const bx = pad;
    const by = pad;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(bx + 18, by + 18, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = font(800, 20);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("C", bx + 18, by + 19);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = theme.text;
    ctx.font = font(700, 22);
    ctx.fillText("Clouds", bx + 46, by + 18);
    const cloudsWidth = ctx.measureText("Clouds").width;
    ctx.fillStyle = theme.muted;
    ctx.font = font(400, 22);
    ctx.fillText(".exchange", bx + 46 + cloudsWidth, by + 18);
  }

  // Status pill
  const pillLabel = s.realized ? "REALIZED PNL" : "UNREALIZED PNL";
  ctx.font = font(700, 13);
  const pillW = ctx.measureText(pillLabel).width + 28;
  const pillX = W - pad - pillW;
  roundRect(ctx, pillX, pad + 2, pillW, 30, 15);
  ctx.fillStyle = `${accent}22`;
  ctx.fill();
  ctx.strokeStyle = `${accent}88`;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = theme.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillLabel, pillX + pillW / 2, pad + 18);

  // Main panel
  const panelX = pad;
  const panelY = pad + 74;
  const panelW = W - pad * 2;
  const panelH = H - panelY - pad;
  roundRect(ctx, panelX, panelY, panelW, panelH, 28);
  ctx.fillStyle = theme.panel;
  ctx.fill();
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Token identity
  const portrait = layout === "portrait";
  const avatarSize = portrait ? 104 : 86;
  const ax = panelX + (portrait ? 40 : 44);
  const ay = panelY + (portrait ? 44 : 40);
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax + avatarSize / 2, ay + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = `${accent}33`;
  ctx.fillRect(ax, ay, avatarSize, avatarSize);
  if (image) {
    try {
      ctx.drawImage(image, ax, ay, avatarSize, avatarSize);
    } catch {
      image = null;
    }
  }
  if (!image) {
    ctx.fillStyle = theme.text;
    ctx.font = font(800, avatarSize * 0.44);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((s.tokenSymbol || "?").slice(0, 1).toUpperCase(), ax + avatarSize / 2, ay + avatarSize / 2 + 2);
  }
  ctx.restore();
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ax + avatarSize / 2, ay + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = theme.text;
  ctx.font = font(800, portrait ? 46 : 42);
  ctx.fillText(`$${s.tokenSymbol || data.tokenSymbol || "TOKEN"}`, ax + avatarSize + 28, ay + (portrait ? 50 : 44));
  ctx.fillStyle = theme.muted;
  ctx.font = font(500, portrait ? 20 : 18);
  const subtitle = s.tokenName || (s.realized ? "Closed position" : "Open position");
  ctx.fillText(subtitle.length > 46 ? `${subtitle.slice(0, 43)}…` : subtitle, ax + avatarSize + 28, ay + (portrait ? 84 : 74));

  // PNL hero
  const heroX = portrait ? ax : ax;
  const heroY = ay + avatarSize + (portrait ? 86 : 64);
  ctx.fillStyle = theme.muted;
  ctx.font = font(600, 15);
  ctx.fillText(config.headline || (s.realized ? "Realized PNL" : "Unrealized PNL"), heroX, heroY);
  ctx.fillStyle = pnlColor;
  ctx.font = font(800, portrait ? 104 : 92);
  const pnlText = formatCardUsd(s.pnlUsd, true);
  ctx.fillText(pnlText.length > 16 ? `${pnlText.slice(0, 15)}…` : pnlText, heroX, heroY + (portrait ? 112 : 100));

  // Return pct chip next to hero
  ctx.font = font(700, portrait ? 30 : 28);
  const pctText = formatCardPct(s.returnPct);
  const pctW = ctx.measureText(pctText).width + 32;
  const heroRight = Math.min(panelX + panelW - 40 - pctW, heroX + ctx.measureText(pnlText).width + 40);
  const heroBaseline = heroY + (portrait ? 78 : 66);
  roundRect(ctx, heroRight, heroBaseline, pctW, portrait ? 52 : 46, 14);
  ctx.fillStyle = `${pnlColor}1f`;
  ctx.fill();
  ctx.fillStyle = pnlColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pctText, heroRight + pctW / 2, heroBaseline + (portrait ? 27 : 24));
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Metrics grid
  const metrics = metricEntries(data);
  const gridTop = heroY + (portrait ? 178 : 152);
  const cols = portrait ? 2 : Math.min(3, Math.max(1, metrics.length));
  const rows = Math.ceil(metrics.length / cols);
  const gap = 14;
  const gridW = panelW - 88;
  const cellW = (gridW - gap * (cols - 1)) / cols;
  const footerH = 56;
  const availableH = Math.max(80, panelY + panelH - 44 - footerH - gridTop);
  const cellH = Math.min(portrait ? 118 : 86, (availableH - gap * (rows - 1)) / Math.max(1, rows));
  metrics.forEach((metric, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = panelX + 44 + col * (cellW + gap);
    const y = gridTop + row * (cellH + gap);
    roundRect(ctx, x, y, cellW, cellH, 16);
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.fill();
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = theme.muted;
    ctx.font = font(600, 13);
    ctx.fillText(metric.label.toUpperCase(), x + 18, y + 28);
    const valueColor = metric.tone === "pnl" ? pnlColor : theme.text;
    const value = metric.value;
    let size = portrait ? 28 : 25;
    ctx.font = font(700, size);
    const maxW = cellW - 36;
    while (ctx.measureText(value).width > maxW && size > 13) {
      size -= 1;
      ctx.font = font(700, size);
    }
    ctx.fillStyle = valueColor;
    ctx.fillText(value, x + 18, y + cellH - 18);
  });

  // Footer
  const footerY = panelY + panelH - 32;
  ctx.fillStyle = theme.muted;
  ctx.font = font(500, 14);
  ctx.textAlign = "left";
  const opened = new Date(s.openedAt);
  const dateLabel = s.closedAt ? new Date(s.closedAt) : new Date(s.generatedAt);
  const usernameLabel = s.username ? `@${s.username}` : "";
  const leftFooter = [usernameLabel, `${Number.isFinite(opened.getTime()) ? opened.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : ""}${s.closedAt ? ` → ${dateLabel.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}`]
    .filter(Boolean)
    .join(" · ");
  ctx.fillText(leftFooter.slice(0, 64), panelX + 44, footerY);
  if (config.showBranding) {
    ctx.textAlign = "right";
    ctx.fillStyle = theme.muted;
    ctx.fillText("Data from confirmed trade history", panelX + panelW - 44, footerY);
  }
  ctx.textAlign = "left";
}

export async function downloadPnlCard(data: PnlCardData, filename?: string): Promise<void> {
  const canvas = document.createElement("canvas");
  const image = data.snapshot.tokenImageUrl ? await loadImage(data.snapshot.tokenImageUrl) : null;
  await drawPnlCard(canvas, data, image);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
  if (!blob) throw new Error("PNG export failed in this browser.");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? `clouds-pnl-${(data.snapshot.tokenSymbol || "card").toLowerCase()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function PnlCardCanvas({ data, className }: { data: PnlCardData; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (data.snapshot.tokenImageUrl) {
      void loadImage(data.snapshot.tokenImageUrl).then((loaded) => {
        if (!cancelled) setImage(loaded);
      });
    } else {
      setImage(null);
    }
    return () => {
      cancelled = true;
    };
  }, [data.snapshot.tokenImageUrl]);

  useEffect(() => {
    if (!ref.current) return;
    void drawPnlCard(ref.current, data, image);
  }, [data, image]);

  return (
    <canvas
      ref={ref}
      className={className}
      style={{ width: "100%", height: "auto", display: "block", borderRadius: 16 }}
      aria-label={`${data.snapshot.tokenSymbol} ${data.snapshot.realized ? "realized" : "unrealized"} PNL card: ${formatCardUsd(data.snapshot.pnlUsd, true)} (${formatCardPct(data.snapshot.returnPct)})`}
      role="img"
    />
  );
}
