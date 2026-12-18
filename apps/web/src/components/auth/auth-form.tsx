"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, LockKeyhole } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { PrivyLoginButtons } from "@/components/auth/privy-login";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/common/format";
import { cn } from "@/lib/utils";

export function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh, privyAppId } = useSession();
  const next = searchParams.get("next") ?? "/";
  const referral = searchParams.get("ref") ?? "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [referralCode, setReferralCode] = useState(referral);
  const [birthDate, setBirthDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === "signin") {
        await api("/api/v1/auth/signin", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        await refresh();
        router.push(next);
        router.refresh();
      } else {
        const result = await api<{ user: unknown; requiresEmailConfirmation?: boolean; message?: string }>(
          "/api/v1/auth/signup",
          {
            method: "POST",
            body: JSON.stringify({
              email,
              password,
              username: username.trim() || undefined,
              displayName: displayName.trim() || undefined,
              referralCode: referralCode.trim() || undefined,
              birthDate,
            }),
          },
        );
        if (result.requiresEmailConfirmation) {
          setNotice(result.message ?? "Check your email to confirm the account, then sign in.");
        } else {
          await refresh();
          router.push(next);
          router.refresh();
        }
      }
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
            <PrivyLoginButtons next={next} />
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-ink-3">
              <span className="h-px flex-1 bg-line" /> or with email <span className="h-px flex-1 bg-line" />
            </div>
          </div>
        ) : null}
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>

          {mode === "signup" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="username">Username <span className="text-ink-3">(optional)</span></Label>
                <Input
                  id="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value.toLowerCase())}
                  placeholder="lowercase, 3–24 characters"
                  autoComplete="username"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="displayName">Display name <span className="text-ink-3">(optional)</span></Label>
                <Input id="displayName" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="birthDate">Date of birth</Label>
                <Input
                  id="birthDate"
                  type="date"
                  autoComplete="bday"
                  value={birthDate}
                  onChange={(event) => setBirthDate(event.target.value)}
                  required
                  max={new Date().toISOString().slice(0, 10)}
                />
                <p className="text-[10px] text-ink-3">You must be at least 18 years old to trade.</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="referral">Referral code <span className="text-ink-3">(optional)</span></Label>
                <Input id="referral" value={referralCode} onChange={(event) => setReferralCode(event.target.value.toUpperCase())} />
              </div>
            </>
          ) : null}

          <div className="grid gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={mode === "signup" ? 8 : 1}
            />
            {mode === "signup" ? (
              <p className="text-[10px] text-ink-3">At least 8 characters. Use a unique password.</p>
            ) : null}
          </div>

          {error ? (
            <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{error}</p>
          ) : null}
          {notice ? (
            <p className="rounded border border-up/30 bg-up/10 px-2 py-1.5 text-[11px] text-up">{notice}</p>
          ) : null}

          <Button type="submit" className={cn("h-9 w-full")} disabled={busy || !email || !password || (mode === "signup" && !birthDate)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {mode === "signin" ? "Sign in" : "Create account"}
          </Button>

          <p className="text-center text-[11px] text-ink-3">
            {mode === "signin" ? (
              <>No account? <Link href={`/signup?next=${encodeURIComponent(next)}`} className="text-brand-bright hover:underline">Create one</Link></>
            ) : (
              <>Already registered? <Link href={`/login?next=${encodeURIComponent(next)}`} className="text-brand-bright hover:underline">Sign in</Link></>
            )}
          </p>

        </form>
      </Panel>
    </div>
  );
}
