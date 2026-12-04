import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatPct, formatUsd } from "@clouds/core";

export function TokenAvatar({
  symbol,
  imageUrl,
  size = 28,
  chain,
}: {
  symbol: string | null | undefined;
  imageUrl?: string | null;
  size?: number;
  chain?: string | null;
}) {
  const initials = (symbol ?? "?").slice(0, 3).toUpperCase();
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-elevated font-semibold text-ink-2"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)) }}
      aria-hidden
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        initials
      )}
      {chain ? (
        <span className="absolute -bottom-px -right-px h-2 w-2 rounded-full border border-bg bg-brand" />
      ) : null}
    </span>
  );
}

export function Change({
  value,
  digits = 2,
  className,
  showZero = true,
}: {
  value: number | null | undefined;
  digits?: number;
  className?: string;
  showZero?: boolean;
}) {
  if (value == null || !Number.isFinite(value)) {
    return <span className={cn("num text-ink-3", className)}>—</span>;
  }
  if (value === 0 && !showZero) return <span className={cn("num text-ink-3", className)}>—</span>;
  return (
    <span
      className={cn(
        "num tabular-nums",
        value > 0 ? "text-up" : value < 0 ? "text-down" : "text-ink-3",
        className,
      )}
    >
      {formatPct(value, digits, true)}
    </span>
  );
}

export function Price({ value, className }: { value: number | null | undefined; className?: string }) {
  const isTiny = value != null && value > 0 && value < 0.01;
  return (
    <span className={cn("num tabular-nums", className)}>
      {isTiny ? formatPriceTiny(value) : formatUsd(value, value != null && value >= 1000 ? 0 : 2)}
    </span>
  );
}

function formatPriceTiny(value: number): string {
  if (value < 0.00000001) return `$${value.toExponential(2)}`;
  return `$${value.toPrecision(4).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function StatusDot({ tone = "live", label }: { tone?: "live" | "warn" | "down" | "idle"; label?: string }) {
  const color =
    tone === "live" ? "bg-up" : tone === "warn" ? "bg-warn" : tone === "down" ? "bg-down" : "bg-ink-3";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      <span className={cn("h-1.5 w-1.5 rounded-full", color)} />
      {label}
    </span>
  );
}

export function Panel({
  children,
  className,
  title,
  action,
  dense,
}: {
  children: React.ReactNode;
  className?: string;
  title?: React.ReactNode;
  action?: React.ReactNode;
  dense?: boolean;
}) {
  return (
    <section className={cn("panel overflow-hidden", className)}>
      {title ? (
        <header className="flex h-10 items-center justify-between gap-3 border-b border-line px-3">
          <div className="text-[12px] font-medium tracking-wide text-ink-2">{title}</div>
          {action}
        </header>
      ) : null}
      <div className={dense ? "" : "p-3"}>{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ? <div className="mb-1 text-ink-3">{icon}</div> : null}
      <p className="text-sm font-medium text-ink">{title}</p>
      {description ? <p className="max-w-sm text-xs leading-relaxed text-ink-3">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow: _eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
      <div>
        <h1 className="text-[20px] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-[13px] text-ink-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function ExternalLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className={cn("text-ink-2 underline-offset-2 hover:text-ink hover:underline", className)}
    >
      {children}
    </a>
  );
}

export function TokenLink({
  chain,
  address,
  symbol,
  className,
  children,
}: {
  chain: string;
  address: string;
  symbol?: string | null;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <Link
      href={`/trade/${chain}/${address}`}
      className={cn("font-medium text-ink hover:text-brand-bright", className)}
    >
      {children ?? symbol ?? address.slice(0, 6)}
    </Link>
  );
}
