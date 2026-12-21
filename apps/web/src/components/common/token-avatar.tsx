"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { tokenImageCandidates } from "@/lib/market/token-image";

/**
 * Shared, bounded failure cache: a provider URL that 404s for one avatar
 * (common for fresh tokens missing from logo stores) is skipped immediately
 * by every other avatar for the same token instead of firing another request.
 * Entries expire so a transient network error can recover later.
 */
const FAILED_URL_TTL_MS = 5 * 60_000;
const MAX_FAILED_URLS = 500;
const failedUntil = new Map<string, number>();

function isKnownFailed(url: string, now = Date.now()): boolean {
  const until = failedUntil.get(url);
  if (until == null) return false;
  if (until > now) return true;
  failedUntil.delete(url);
  return false;
}

function markFailed(url: string, now = Date.now()): void {
  if (failedUntil.size >= MAX_FAILED_URLS) {
    for (const [cached, until] of failedUntil) {
      if (until <= now || failedUntil.size >= MAX_FAILED_URLS) failedUntil.delete(cached);
      if (failedUntil.size < MAX_FAILED_URLS) break;
    }
  }
  failedUntil.set(url, now + FAILED_URL_TTL_MS);
}

/**
 * Token logo with guaranteed fallback. Provider artwork is tried first, then
 * deterministic public logo stores, and only then a single-letter monogram —
 * never a broken-image glyph. A plain <img> (not next/image) is used so the
 * browser fetches provider URLs directly even when the optimizer has no
 * allowlist entry; onError advances to the next candidate before falling back.
 * When the token or URL changes the attempt state resets so refreshed metadata
 * gets another chance.
 */
export function TokenAvatar({
  symbol,
  imageUrl,
  address,
  size = 28,
  chain,
  className,
  priority = false,
}: {
  symbol: string | null | undefined;
  imageUrl?: string | null;
  address?: string | null;
  size?: number;
  chain?: string | null;
  className?: string;
  /** Eager-load for above-the-fold avatars (header). Lists stay lazy. */
  priority?: boolean;
}) {
  const candidates = useMemo(
    () => tokenImageCandidates(chain, address, imageUrl),
    [chain, address, imageUrl],
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setAttempt(0);
  }, [chain, address, imageUrl]);

  // Re-evaluate after each failed load (`attempt`) so the next candidate is
  // chosen immediately, skipping URLs other avatars already know are broken.
  const current = useMemo(() => {
    void attempt;
    const now = Date.now();
    return candidates.find((url) => !isKnownFailed(url, now)) ?? null;
  }, [candidates, attempt]);
  // Single-letter monogram fallback — three-letter clusters read as noise at
  // table sizes and collide with ticker text.
  const initial = (symbol ?? "?").trim().charAt(0).toUpperCase() || "?";

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-elevated font-semibold text-ink-2",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)) }}
      aria-hidden
    >
      {current ? (
        <img
          src={current}
          alt=""
          width={size}
          height={size}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => {
            markFailed(current);
            setAttempt((index) => index + 1);
          }}
        />
      ) : (
        <span className="select-none">{initial}</span>
      )}
      {chain ? (
        <span className="absolute -bottom-px -right-px h-2 w-2 rounded-full border border-bg bg-brand" />
      ) : null}
    </span>
  );
}