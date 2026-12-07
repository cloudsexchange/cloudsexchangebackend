import Link from "next/link";
import {
  Bell,
  Compass,
  Flame,
  LineChart,
  Megaphone,
  Rocket,
  Settings,
  TrendingUp,
  Zap,
} from "lucide-react";
import { DiscoverSearch } from "@/components/market/discover-search";
import { DiscoverBoard } from "@/components/market/discover-board";
import { cn } from "@/lib/utils";

export const metadata = { title: "Discover" };
export const dynamic = "force-dynamic";

const RAIL = [
  { href: "/discover", label: "Discover", icon: Compass, active: true },
  { href: "/trenches", label: "Trenches", icon: Flame },
  { href: "/new-pairs", label: "New pairs", icon: Rocket },
  { href: "/trending", label: "Trending", icon: TrendingUp },
  { href: "/", label: "Pulse", icon: Zap },
  { href: "/smart-money", label: "Smart money", icon: LineChart },
  { href: "/social", label: "Callouts", icon: Megaphone },
  { href: "/callouts", label: "Alerts", icon: Bell },
];

export default function DiscoverPage() {
  return (
    <div className="mx-auto max-w-[1680px]">
      {/* Compact header — Axiom-style: one line, no hero block. */}
      <div className="mb-3 flex items-baseline gap-2">
        <h1 className="text-[15px] font-semibold text-ink">Discover</h1>
        <span className="hidden text-[11px] text-ink-3 sm:inline">
          Search any token across every supported chain — results link straight into the trade terminal.
        </span>
      </div>

      <DiscoverSearch />

      <div className="flex items-start gap-3">
        {/* Side toolbar */}
        <nav
          className="sticky top-20 hidden w-11 shrink-0 flex-col items-center gap-1 rounded-lg border border-line bg-panel py-2 lg:flex"
          aria-label="Discovery views"
        >
          {RAIL.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                aria-label={item.label}
                className={cn(
                  "focus-ring grid h-9 w-9 place-items-center rounded-md transition-colors",
                  item.active
                    ? "bg-brand-dim text-brand-bright"
                    : "text-ink-3 hover:bg-hover hover:text-ink",
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
              </Link>
            );
          })}
          <div className="mt-auto flex flex-col items-center gap-1 border-t border-line pt-2">
            <Link
              href="/settings"
              title="Settings"
              aria-label="Settings"
              className="focus-ring grid h-9 w-9 place-items-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink"
            >
              <Settings className="h-[18px] w-[18px]" />
            </Link>
          </div>
        </nav>

        <div className="min-w-0 flex-1">
          <DiscoverBoard />
        </div>
      </div>
    </div>
  );
}
