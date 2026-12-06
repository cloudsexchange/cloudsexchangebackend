"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("Route error:", error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-[18px] font-semibold text-ink">Something went wrong</h1>
      <p className="text-[13px] leading-relaxed text-ink-2">
        This view hit an unexpected error. Your wallet, session, and data are unaffected.
      </p>
      {error.message ? <p className="num max-w-full truncate text-[11px] text-ink-3">{error.message}</p> : null}
      <div className="flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button variant="outline" onClick={() => window.location.assign("/")}>Back to Pulse</Button>
      </div>
    </div>
  );
}
