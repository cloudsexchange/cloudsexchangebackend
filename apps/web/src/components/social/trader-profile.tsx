"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, CalendarDays, Loader2, Users } from "lucide-react";
import type { CalloutView, TraderStatsView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { CalloutCard, formatBps } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProfileResponse {
  profile: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    bio: string | null;
    role: "user" | "admin" | "moderator";
    createdAt: string;
    publicWallets: boolean;
    publicActivity: boolean;
  };
  stats: TraderStatsView;
  callouts: CalloutView[];
  isFollowing: boolean;
  isSelf: boolean;
}

export function TraderProfile({ username }: { username: string }) {
  const { user } = useSession();
  const router = useRouter();
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["profile", username],
    queryFn: () => api<ProfileResponse>(`/api/v1/social/users/${encodeURIComponent(username)}`),
  });

  const toggleFollow = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/u/${username}`)}`);
      return;
    }
    if (!query.data) return;
    setBusy(true);
    try {
      const result = await api<{ following: boolean }>("/api/v1/social/follow", {
        method: "POST",
        body: JSON.stringify({ userId: query.data.profile.id }),
      });
      setFollowing(result.following);
      toast.success(result.following ? `Following @${username}` : `Unfollowed @${username}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="mx-auto max-w-[860px] space-y-3">
        <div className="h-28 animate-pulse rounded-lg border border-line bg-panel" />
        <div className="h-52 animate-pulse rounded-lg border border-line bg-panel" />
      </div>
    );
  }

  if (query.error || !query.data) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-[18px] font-semibold">Trader unavailable</h1>
        <p className="mt-2 text-[13px] text-ink-2">{errorMessage(query.error)}</p>
        <Button asChild variant="outline" className="mt-4"><Link href="/leaderboard">Browse leaderboard</Link></Button>
      </div>
    );
  }

  const { profile, stats, callouts, isSelf } = query.data;
  const isFollowing = following ?? query.data.isFollowing;
  const metrics = [
    { label: "Win rate", value: stats.winRate == null ? "—" : `${(stats.winRate * 100).toFixed(1)}%` },
    { label: "Avg return", value: formatBps(stats.avgReturnBps), tone: (stats.avgReturnBps ?? 0) >= 0 ? "up" : "down" },
    { label: "Best return", value: formatBps(stats.bestReturnBps), tone: (stats.bestReturnBps ?? 0) >= 0 ? "up" : "down" },
    { label: "Scored callouts", value: String(stats.scored) },
    { label: "Callouts", value: String(stats.callouts) },
    { label: "Followers", value: stats.followers.toLocaleString("en-US") },
  ];

  return (
    <div className="mx-auto max-w-[860px] space-y-3">
      <Link href="/leaderboard" className="inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink-2">
        <ArrowLeft className="h-3 w-3" /> Leaderboard
      </Link>

      <div className="panel p-4">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid h-14 w-14 place-items-center overflow-hidden rounded-full border border-line bg-elevated text-[18px] font-semibold text-ink-2">
            {profile.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              profile.displayName.slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-semibold leading-tight">{profile.displayName}</h1>
              {profile.role !== "user" ? (
                <Badge variant="outline" className="gap-1 border-brand/40 text-[10px] text-brand-bright">
                  <BadgeCheck className="h-3 w-3" /> {profile.role}
                </Badge>
              ) : null}
            </div>
            <div className="text-[12px] text-ink-3">@{profile.username}</div>
            {profile.bio ? <p className="mt-1.5 max-w-xl text-[12px] leading-relaxed text-ink-2">{profile.bio}</p> : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" /> {stats.followers} followers · {stats.following} following</span>
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" /> Joined {new Date(profile.createdAt).toLocaleDateString("en-US")}</span>
            </div>
          </div>
          <div className="flex gap-2">
            {isSelf ? (
              <Button asChild variant="outline" size="sm"><Link href="/settings">Edit profile</Link></Button>
            ) : (
              <Button
                size="sm"
                variant={isFollowing ? "outline" : "default"}
                onClick={() => void toggleFollow()}
                disabled={busy}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {isFollowing ? "Following" : "Follow"}
              </Button>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-6">
          {metrics.map((metric) => (
            <div key={metric.label} className="bg-panel px-2.5 py-2">
              <dt className="text-[10px] uppercase tracking-wide text-ink-3">{metric.label}</dt>
              <dd className={cn("num mt-0.5 text-[13px] font-medium", metric.tone === "up" ? "text-up" : metric.tone === "down" ? "text-down" : "text-ink")}>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="panel overflow-hidden">
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <span className="text-[12px] font-medium text-ink-2">Callouts</span>
          <span className="text-[11px] text-ink-3">{callouts.length} shown</span>
        </header>
        {callouts.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-ink-3">
            {isSelf ? "You have not published a callout yet." : "This trader has not published a public callout yet."}
            {isSelf ? (
              <div className="mt-3"><Button asChild size="sm"><Link href="/social">Publish a callout</Link></Button></div>
            ) : null}
          </div>
        ) : (
          callouts.map((callout) => <CalloutCard key={callout.id} callout={callout} />)
        )}
      </div>
    </div>
  );
}
