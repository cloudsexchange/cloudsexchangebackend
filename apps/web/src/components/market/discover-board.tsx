"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Crosshair,
  Droplets,
  Flame,
  Layers,
  Megaphone,
  Radio,
  Rocket,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { PoolsBrowser } from "@/components/market/pools-browser";
import { LiveDiscovery, type LiveView } from "@/components/market/live-discovery";
import { TrenchesFeed } from "@/components/market/trenches-feed";
import { cn } from "@/lib/utils";

type DiscoverTab = "top" | LiveView | "trenches-feed";

interface TabDef {
  id: DiscoverTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  hint: string;
  /** Navigating tabs leave the board; disabled tabs explain why they can't. */
  href?: string;
  disabled?: boolean;
}

const TABS: TabDef[] = [
  { id: "top", label: "Top", icon: Layers, hint: "Most active markets by 24h volume" },
  { id: "trending", label: "Trending", icon: TrendingUp, hint: "Live volume-to-liquidity momentum" },
  { id: "callouts", label: "Callouts", icon: Megaphone, hint: "DexScreener-boosted and promoted tokens" },
  {
    id: "trenches-feed",
    label: "Streamers",
    icon: Radio,
    hint: "No streamer data provider is configured.",
    disabled: true,
  },
  { id: "new-pairs", label: "New Pairs", icon: Rocket, hint: "Pairs created in the last 7 days" },
  { id: "new-pools", label: "New Pools", icon: Droplets, hint: "Liquidity pools created in the last 24 hours" },
  { id: "new-tokens", label: "New Tokens", icon: Sparkles, hint: "Latest token launches" },
  { id: "trenches-feed", label: "Trenches", icon: Flame, hint: "Fresh launch stream" },
  { id: "all", label: "All Tokens", icon: Zap, hint: "Every tracked token" },
  { id: "top", label: "Trackers", icon: Crosshair, hint: "Smart-money wallets and their recent buys", href: "/smart-money" },
];

const LIVE_VIEWS = new Set<DiscoverTab>(["trending", "callouts", "new-pairs", "new-pools", "new-tokens", "all"]);

/**
 * Unified Discover board: one tab bar driving the provider-pool table (Top)
 * and the live SSE-backed discovery feeds. Interval and filters are shared
 * through localStorage-backed hooks so they stay in sync across tabs.
 */
export function DiscoverBoard() {
  const router = useRouter();
  const [tab, setTab] = useState<DiscoverTab>("top");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Discovery categories">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = !item.href && !item.disabled && tab === item.id;
          return (
            <button
              key={`${item.id}:${item.label}`}
              role="tab"
              aria-selected={active}
              aria-disabled={item.disabled || undefined}
              title={item.hint}
              onClick={() => {
                if (item.disabled) return;
                if (item.href) {
                  router.push(item.href);
                  return;
                }
                setTab(item.id);
              }}
              className={cn(
                "focus-ring inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] transition-colors",
                active
                  ? "bg-hover font-medium text-ink"
                  : "text-ink-2 hover:bg-hover/60 hover:text-ink",
                item.disabled && "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-2",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "top" ? (
        <PoolsBrowser />
      ) : tab === "trenches-feed" ? (
        <TrenchesFeed limit={300} />
      ) : LIVE_VIEWS.has(tab) ? (
        <LiveDiscovery view={tab as LiveView} limit={300} />
      ) : null}
    </div>
  );
}
