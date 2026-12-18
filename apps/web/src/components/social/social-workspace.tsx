"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MessageSquareText, Radar, Trophy } from "lucide-react";
import { Leaderboard } from "@/components/social/leaderboard";
import { SocialFeed } from "@/components/social/social-feed";
import { TrackersWorkspace } from "@/components/trackers/wallet-tracker";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "callouts", label: "Callouts", icon: MessageSquareText },
  { id: "leaderboard", label: "Leaderboard", icon: Trophy },
  { id: "trackers", label: "Trackers", icon: Radar },
] as const;

type SocialTab = (typeof TABS)[number]["id"];

const TAB_HINTS: Record<SocialTab, string> = {
  callouts:
    "Publish callouts with a verified $5 minimum holding, follow traders, and track returns against live prices.",
  leaderboard:
    "Rank public traders by realized PNL, volume, trade count, win rate, and callout performance across 24H, 7D, 30D, and all-time windows.",
  trackers:
    "Watch wallets, tokens, and traders with server-side conditions, alert history, and async delivery.",
};

export function SocialWorkspace() {
  const searchParams = useSearchParams();
  const requested = searchParams.get("tab");
  const active: SocialTab = TABS.some((tab) => tab.id === requested) ? (requested as SocialTab) : "callouts";

  return (
    <div className="space-y-3">
      <div className="panel flex flex-wrap items-center gap-2 p-1.5">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Social sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = active === tab.id;
            return (
              <Link
                key={tab.id}
                href={`/social?tab=${tab.id}`}
                role="tab"
                aria-selected={selected}
                scroll={false}
                className={cn(
                  "focus-ring inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] transition-colors",
                  selected
                    ? "bg-hover font-medium text-ink"
                    : "text-ink-3 hover:bg-hover/60 hover:text-ink-2",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </Link>
            );
          })}
        </div>
        <p className="ml-auto hidden max-w-[620px] px-2 text-right text-[10.5px] leading-snug text-ink-3 lg:block">
          {TAB_HINTS[active]}
        </p>
      </div>

      {active === "callouts" ? <SocialFeed /> : null}
      {active === "leaderboard" ? <Leaderboard /> : null}
      {active === "trackers" ? <TrackersWorkspace /> : null}
    </div>
  );
}
