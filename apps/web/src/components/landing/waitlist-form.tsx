"use client";

import { useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { api } from "@/lib/client";

/**
 * Waitlist signup. Posts to /api/v1/waitlist which validates, normalizes and
 * dedupes server-side; the same success state shows for new and existing
 * emails so the endpoint never reveals who is registered.
 */
export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [twitter, setTwitter] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (state === "loading" || state === "success") return;
    setError(null);
    setState("loading");
    try {
      await api("/api/v1/waitlist", {
        method: "POST",
        body: JSON.stringify({ email, twitter: twitter || undefined }),
      });
      setState("success");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    }
  }

  if (state === "success") {
    return (
      <div className="rounded-lg border border-up/30 bg-up/5 p-5">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-up">
          <Check className="h-4 w-4" /> You&apos;re on the list.
        </div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
          Thanks for joining Clouds.exchange. We&apos;ll reach out when early access opens.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-md space-y-2.5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <label htmlFor="waitlist-email" className="mb-1.5 block text-[12px] font-medium text-ink-2">Email address</label>
          <input
            id="waitlist-email"
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 w-full rounded-lg border border-line-strong bg-elevated px-3.5 text-[14px] text-ink shadow-[inset_0_2px_5px_rgba(0,0,0,0.5)] placeholder:text-ink-2 transition-shadow focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:shadow-[0_0_0_4px_rgba(59,130,246,0.18),inset_0_2px_5px_rgba(0,0,0,0.5)]"
          />
        </div>
        <div className="w-full sm:w-44">
          <label htmlFor="waitlist-twitter" className="mb-1.5 block text-[12px] font-medium text-ink-2">X username <span className="text-ink-2">(optional)</span></label>
          <input
            id="waitlist-twitter"
            type="text"
            autoComplete="off"
            placeholder="@username"
            value={twitter}
            onChange={(e) => setTwitter(e.target.value)}
            className="h-12 w-full rounded-lg border border-line bg-elevated px-3.5 text-[14px] text-ink shadow-[inset_0_2px_5px_rgba(0,0,0,0.5)] placeholder:text-ink-2 transition-shadow focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:shadow-[0_0_0_4px_rgba(59,130,246,0.18),inset_0_2px_5px_rgba(0,0,0,0.5)]"
          />
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button
          type="submit"
          disabled={state === "loading"}
          className="btn-3d inline-flex h-12 items-center justify-center rounded-lg px-5 text-[14px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright disabled:opacity-60 sm:w-auto sm:min-w-40"
        >
          {state === "loading" ? "Joining…" : "Join the waitlist"}
        </button>
        <p role="status" aria-live="polite" className="text-[13px] text-ink-2">
          {state === "loading" ? "Saving your spot…" : error ? <span className="text-down">{error}</span> : ""}
        </p>
      </div>
    </form>
  );
}
