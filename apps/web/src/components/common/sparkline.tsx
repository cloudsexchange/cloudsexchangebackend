interface SparklineProps {
  points: number[];
  /** null = neutral gray (unknown direction). */
  positive?: boolean | null;
  className?: string;
}

/** Compact SVG sparkline — no axes, no labels, cheap to render per row. */
export function Sparkline({ points, positive = null, className }: SparklineProps) {
  if (points.length < 2) {
    return <span className="num text-[10px] text-ink-3">—</span>;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = 100 / (points.length - 1);
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(28 - ((p - min) / span) * 26).toFixed(1)}`)
    .join(" ");
  const color = positive == null ? "#8b93a7" : positive ? "#22c55e" : "#ef4444";
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className ?? "h-7 w-16"} aria-hidden>
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
