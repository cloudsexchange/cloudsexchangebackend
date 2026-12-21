"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, CheckCircle2, Flag, Heart, MessageSquare, Share2, TriangleAlert } from "lucide-react";
import { getChain, shortAddress, tokenKey } from "@clouds/core";
import type { CalloutView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Price, TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const DIRECTION: Record<string, { label: string; className: string }> = {
  bullish: { label: "Bullish", className: "border-up/35 bg-up/10 text-up" },
  bearish: { label: "Bearish", className: "border-down/35 bg-down/10 text-down" },
  informational: { label: "Info", className: "border-line bg-elevated text-ink-2" },
};

const VERIFICATION: Record<string, { label: string; title: string; className: string }> = {
  verified: {
    label: "On-chain verified",
    title: "The transaction was read on-chain and matched the disclosed wallet.",
    className: "text-up",
  },
  reported: {
    label: "Reported trade",
    title: "The author supplied a transaction hash. It has not been independently verified yet.",
    className: "text-warn",
  },
  idea: {
    label: "Idea only",
    title: "No transaction is attached. Entry figures are author-supplied or taken at publication.",
    className: "text-ink-3",
  },
};

export function formatBps(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return "—";
  const pct = bps / 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

export function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function CalloutCard({ callout, onChanged }: { callout: CalloutView; onChanged?: () => void }) {
  const { user } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [liked, setLiked] = useState(callout.liked);
  const [likes, setLikes] = useState(callout.likes);
  const [bookmarked, setBookmarked] = useState(callout.bookmarked);
  const [busy, setBusy] = useState<string | null>(null);

  const direction = DIRECTION[callout.direction] ?? DIRECTION.informational;
  const verification = VERIFICATION[callout.verification] ?? VERIFICATION.idea;
  const chain = getChain(callout.chain);
  const performance = callout.performance;

  const requireAuth = () => {
    if (user) return true;
    router.push(`/login?next=${encodeURIComponent(`/social/${callout.id}`)}`);
    return false;
  };

  const toggleLike = async () => {
    if (!requireAuth() || busy) return;
    setBusy("like");
    try {
      const result = await api<{ liked: boolean; likes: number }>(`/api/v1/social/callouts/${callout.id}/like`, {
        method: "POST",
      });
      setLiked(result.liked);
      setLikes(result.likes);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const toggleBookmark = async () => {
    if (!requireAuth() || busy) return;
    setBusy("bookmark");
    try {
      const result = await api<{ bookmarked: boolean }>(`/api/v1/social/callouts/${callout.id}/bookmark`, {
        method: "POST",
      });
      setBookmarked(result.bookmarked);
      toast.success(result.bookmarked ? "Bookmarked" : "Bookmark removed");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const follow = async () => {
    if (!requireAuth() || busy) return;
    setBusy("follow");
    try {
      const result = await api<{ following: boolean }>("/api/v1/social/follow", {
        method: "POST",
        body: JSON.stringify({ userId: callout.author.id }),
      });
      toast.success(result.following ? `Following @${callout.author.username}` : `Unfollowed @${callout.author.username}`);
      onChanged?.();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const report = async () => {
    if (!requireAuth() || busy) return;
    setBusy("report");
    try {
      await api("/api/v1/social/reports", {
        method: "POST",
        body: JSON.stringify({ targetType: "callout", targetId: callout.id, reason: "misleading" }),
      });
      toast.success("Reported for moderator review");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    try {
      const url = `${window.location.origin}/social/${callout.id}`;
      await navigator.clipboard.writeText(url);
      toast.success("Callout link copied");
    } catch {
      toast.error("Could not copy the link.");
    }
  };

  return (
    <article className="border-b border-line px-3 py-3 last:border-b-0 sm:px-4">
      <div className="flex items-start gap-2.5">
        <Link href={`/u/${callout.author.username}`} className="shrink-0">
          <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-full border border-line bg-elevated text-[11px] font-semibold text-ink-2">
            {callout.author.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={callout.author.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              callout.author.displayName.slice(0, 1).toUpperCase()
            )}
          </span>
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/u/${callout.author.username}`} className="text-[13px] font-medium text-ink hover:text-brand-bright">
              {callout.author.displayName}
            </Link>
            <span className="text-[12px] text-ink-3">@{callout.author.username}</span>
            <span className="text-[11px] text-ink-3">·</span>
            <Link href={`/social/${callout.id}`} className="text-[11px] text-ink-3 hover:text-ink-2" suppressHydrationWarning>
              {timeAgo(callout.createdAt)}
            </Link>
            <span className={cn("ml-auto inline-flex items-center gap-1 text-[10px]", verification.className)} title={verification.title}>
              {callout.verification === "verified" ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : callout.verification === "reported" ? (
                <TriangleAlert className="h-3 w-3" />
              ) : null}
              {verification.label}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Link
              href={`/trade/${callout.chain}/${callout.tokenAddress}`}
              className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-1.5 py-1 hover:border-line-strong"
            >
              <TokenAvatar symbol={callout.tokenSymbol} imageUrl={callout.imageUrl} address={callout.tokenAddress} chain={callout.chain} size={18} />
              <span className="text-[12px] font-medium text-ink">{callout.tokenSymbol ?? shortAddress(callout.tokenAddress)}</span>
              <span className="text-[10px] uppercase text-ink-3">{chain?.shortName ?? callout.chain}</span>
            </Link>
            <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-medium", direction.className)}>
              {direction.label}
            </span>
            {callout.closedAt ? (
              <Badge variant="outline" className="text-[10px] text-ink-3">Closed</Badge>
            ) : (
              <Badge variant="outline" className="border-up/30 text-[10px] text-up">Active</Badge>
            )}
            {callout.visibility === "followers" ? (
              <Badge variant="outline" className="text-[10px] text-ink-3">Followers only</Badge>
            ) : null}
          </div>

          <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{callout.thesis}</p>

          {callout.tags.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {callout.tags.map((tag) => (
                <span key={tag} className="text-[11px] text-brand-bright">#{tag}</span>
              ))}
            </div>
          ) : null}

          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-2 text-[11px] sm:grid-cols-4">
            <div>
              <dt className="text-ink-3">Entry</dt>
              <dd className="num text-ink-2"><Price value={callout.entryPriceUsd} /></dd>
            </div>
            <div>
              <dt className="text-ink-3">Current</dt>
              <dd className="num text-ink-2"><Price value={callout.currentPriceUsd} /></dd>
            </div>
            <div>
              <dt className="text-ink-3">Return since call</dt>
              <dd
                className={cn(
                  "num font-medium",
                  (performance.returnBps ?? 0) > 0 ? "text-up" : (performance.returnBps ?? 0) < 0 ? "text-down" : "text-ink-3",
                )}
              >
                {formatBps(performance.returnBps)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-3">Target / stop</dt>
              <dd className="num text-ink-2">
                <Price value={callout.targetPriceUsd} /> / <Price value={callout.stopPriceUsd} />
              </dd>
            </div>
          </dl>

          <div className="mt-2.5 flex flex-wrap items-center gap-1 text-ink-3">
            <button
              onClick={() => void toggleLike()}
              disabled={busy === "like"}
              className={cn("focus-ring inline-flex h-7 items-center gap-1 rounded px-1.5 text-[11px] hover:bg-hover hover:text-ink-2", liked && "text-down")}
              aria-pressed={liked}
            >
              <Heart className={cn("h-3.5 w-3.5", liked && "fill-current")} />
              {likes}
            </button>
            <Link
              href={`/social/${callout.id}#comments`}
              className="focus-ring inline-flex h-7 items-center gap-1 rounded px-1.5 text-[11px] hover:bg-hover hover:text-ink-2"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {callout.comments}
            </Link>
            <button
              onClick={() => void toggleBookmark()}
              disabled={busy === "bookmark"}
              className={cn("focus-ring inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-hover hover:text-ink-2", bookmarked && "text-brand-bright")}
              aria-pressed={bookmarked}
              aria-label="Bookmark callout"
            >
              <Bookmark className={cn("h-3.5 w-3.5", bookmarked && "fill-current")} />
            </button>
            <button
              onClick={() => void share()}
              className="focus-ring inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-hover hover:text-ink-2"
              aria-label="Copy callout link"
            >
              <Share2 className="h-3.5 w-3.5" />
            </button>
            {user?.id !== callout.author.id ? (
              <>
                <button
                  onClick={() => void follow()}
                  disabled={busy === "follow"}
                  className="focus-ring ml-1 inline-flex h-7 items-center rounded px-1.5 text-[11px] hover:bg-hover hover:text-ink-2"
                >
                  Follow
                </button>
                <button
                  onClick={() => void report()}
                  disabled={busy === "report"}
                  className="focus-ring inline-flex h-7 items-center gap-1 rounded px-1.5 text-[11px] hover:bg-hover hover:text-ink-2"
                  aria-label="Report callout"
                >
                  <Flag className="h-3 w-3" />
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

export function CalloutMiniList({ limit = 4, chain }: { limit?: number; chain?: string }) {
  const query = useQuery({
    queryKey: ["callouts", "mini", chain ?? "all", limit],
    queryFn: () =>
      api<{ callouts: CalloutView[] }>(
        `/api/v1/social/callouts?tab=latest&limit=${limit}${chain ? `&chain=${chain}` : ""}`,
      ),
    refetchInterval: 60_000,
  });

  if (query.isLoading) {
    return (
      <div className="space-y-2 p-3">
        {Array.from({ length: limit }).map((_, index) => (
          <div key={index} className="h-12 animate-pulse rounded bg-elevated" />
        ))}
      </div>
    );
  }

  if (query.error) {
    return <p className="p-3 text-[12px] text-down">{errorMessage(query.error)}</p>;
  }

  if (!query.data || query.data.callouts.length === 0) {
    return (
      <div className="space-y-2 p-3">
        <p className="text-[12px] leading-relaxed text-ink-3">
          No public callouts yet. Published callouts appear here with live market performance.
        </p>
        <Button asChild size="sm" variant="outline" className="h-7 text-[11px]">
          <Link href="/social">Open Social</Link>
        </Button>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line">
      {query.data.callouts.map((callout) => (
        <li key={callout.id} className="px-3 py-2">
          <Link href={`/social/${callout.id}`} className="group block">
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  "text-[10px] font-medium uppercase",
                  callout.direction === "bullish" ? "text-up" : callout.direction === "bearish" ? "text-down" : "text-ink-3",
                )}
              >
                {callout.direction}
              </span>
              <span className="text-[12px] font-medium text-ink group-hover:text-brand-bright">
                {callout.tokenSymbol ?? shortAddress(callout.tokenAddress)}
              </span>
              <span className="ml-auto text-[11px] text-ink-3" suppressHydrationWarning>{timeAgo(callout.createdAt)}</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-ink-3">{callout.thesis}</p>
            <div className="mt-1 flex items-center justify-between text-[11px]">
              <span className="text-ink-3">@{callout.author.username}</span>
              <span
                className={cn(
                  "num",
                  (callout.performance.returnBps ?? 0) > 0 ? "text-up" : (callout.performance.returnBps ?? 0) < 0 ? "text-down" : "text-ink-3",
                )}
              >
                {formatBps(callout.performance.returnBps)}
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
