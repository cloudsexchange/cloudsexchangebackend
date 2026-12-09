"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Chrome, Loader2, Twitter, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";

type LoginMethod = "google" | "twitter" | "wallet";

const METHODS: { id: LoginMethod; label: string; icon: React.ReactNode }[] = [
  { id: "google", label: "Google", icon: <Chrome className="h-4 w-4" /> },
  { id: "twitter", label: "X", icon: <Twitter className="h-4 w-4" /> },
  { id: "wallet", label: "Wallet", icon: <Wallet className="h-4 w-4" /> },
];

/**
 * Privy-powered sign-in (Google, X, external wallets). The Privy access token
 * is exchanged for a Clouds session at /api/v1/auth/privy, which verifies it
 * against Privy's JWKS and maps the DID to a deterministic profile.
 */
export function PrivyLoginButtons({ next }: { next: string }) {
  const router = useRouter();
  const { refresh, user: appUser, loading: appLoading } = useSession();
  const { ready, authenticated, login, getAccessToken } = usePrivy();
  const [busy, setBusy] = useState<LoginMethod | "exchange" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exchanged = useRef(false);

  // Once Privy reports an authenticated session, exchange its access token
  // for a Clouds session exactly once.
  useEffect(() => {
    if (!ready || !authenticated || appLoading || appUser || exchanged.current) return;
    exchanged.current = true;
    setBusy("exchange");
    void (async () => {
      try {
        const accessToken = await getAccessToken();
        if (!accessToken) throw new Error("Privy did not return an access token.");
        await api("/api/v1/auth/privy", {
          method: "POST",
          body: JSON.stringify({ accessToken }),
        });
        await refresh();
        router.push(next);
        router.refresh();
      } catch (requestError) {
        exchanged.current = false;
        setError(errorMessage(requestError));
      } finally {
        setBusy(null);
      }
    })();
  }, [ready, authenticated, appLoading, appUser, getAccessToken, refresh, router, next]);

  if (!ready) {
    return <div className="h-9 animate-pulse rounded-md bg-elevated" />;
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {METHODS.map((method) => (
          <Button
            key={method.id}
            type="button"
            variant="outline"
            disabled={busy != null}
            onClick={() => {
              setError(null);
              setBusy(method.id);
              login({ loginMethods: [method.id] });
              // login() opens Privy's modal; busy clears when the flow settles
              // via the authenticated effect or modal close. Reset shortly so
              // a cancelled modal does not wedge the buttons.
              setTimeout(() => setBusy((current) => (current === method.id ? null : current)), 60_000);
            }}
            className="h-9 gap-1.5 text-[12px]"
          >
            {busy === method.id || busy === "exchange" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : method.icon}
            {method.label}
          </Button>
        ))}
      </div>
      {busy === "exchange" ? (
        <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-3">
          <Loader2 className="h-3 w-3 animate-spin" /> Finishing sign-in…
        </p>
      ) : null}
      {error ? <p className="text-center text-[11px] text-down">{error}</p> : null}
    </div>
  );
}
