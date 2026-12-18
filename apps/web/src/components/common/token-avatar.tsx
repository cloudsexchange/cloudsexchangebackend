"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { tokenImageCandidates } from "@/lib/market/token-image";

/**
 * Token logo with guaranteed fallback. Provider artwork is tried first, then
 * deterministic public logo stores, and only then the token's initials —
 * never a broken-image glyph. When the token or URL changes the attempt state
 * resets so refreshed metadata gets another chance.
 */
export function TokenAvatar({
  symbol,
  imageUrl,
  address,
  size = 28,
  chain,
  className,
}: {
  symbol: string | null | undefined;
  imageUrl?: string | null;
  address?: string | null;
  size?: number;
  chain?: string | null;
  className?: string;
}) {
  const candidates = useMemo(
    () => tokenImageCandidates(chain, address, imageUrl),
    [chain, address, imageUrl],
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setAttempt(0);
  }, [candidates]);

  const current = candidates[attempt] ?? null;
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
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={current}
          alt=""
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setAttempt((index) => index + 1)}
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
