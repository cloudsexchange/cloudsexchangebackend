"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { PrivyLoginButtons } from "@/components/auth/privy-login";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/common/format";
import { cn } from "@/lib/utils";

export function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh, privyAppId } = useSession();
  const next = searchParams.get("next") ?? "/";

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePrivyComplete = async () => {
    setBusy(true);
    try {
      await refresh();
      router.push(next);
      router.refresh();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto grid w-full max-w-[900px] gap-4 py-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="hidden flex-col justify-between rounded-lg border border-line bg-panel p-6 lg:flex">
        <div>
          <div className="rail-label">Clouds Exchange</div>
          <h1 className="mt-2 text-[24px] font-semibold leading-tight tracking-tight">
            A trading terminal that shows you the real numbers.
          </h1>
          <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
            Live pools from GeckoTerminal and DexScreener, non-custodial execution through your own wallet, a 0.75% fee
            on completed swaps, and callouts scored against actual prices.
          </p>
        </div>
        <ul className="mt-6 space-y-2 border-t border-line pt-4 text-[12px] text-ink-2">
          <li>· No custody. Keys stay in your wallet.</li>
          <li>· Missing credentials are shown, never faked.</li>
          <li>· Market data is provider-sourced and labelled.</li>
          <li>· Fees accrue only on completed trades.</li>
        </ul>
      </div>

      <Panel
        title={mode === "signin" ? "Sign in" : "Create account"}
        action={<LockKeyhole className="h-3.5 w-3.5 text-ink-3" />}
      >
        {privyAppId ? (
          <div className="mb-3 space-y-2">
            <PrivyLoginButtons next={next} onComplete={handlePrivyComplete} />
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-ink-3">
              <span className="h-px flex-1 bg-line" /> or continue with email <span className="h-px flex-1 bg-line" />
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{error}</p>
        ) : null}

        <p className="text-center text-[11px] text-ink-3">
          All accounts are created through Privy. Sign in with Google, X, email magic link, or an external wallet.
        </p>

        {mode === "signin" ? (
          <p className="text-center text-[11px] text-ink-3">
            No account? Sign in with Privy above — your profile will be created automatically.
          </p>
        ) : null}
      </Panel>
    </div>
  );
}
