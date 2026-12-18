"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Panel } from "@/components/common/format";
import { cn } from "@/lib/utils";

export default function SetupProfilePage() {
  const router = useRouter();
  const { user, refresh, loading } = useSession();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [tosAgreed, setTosAgreed] = useState(false);
  const [over18, setOver18] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    if (!loading && user) {
      // Already set up — redirect away
      if (user.username && !user.username.startsWith("privy_")) {
        router.push("/");
        router.refresh();
      }
    }
  }, [loading, user, router]);

  const checkUsername = async (value: string) => {
    if (!value || value.length < 3) {
      setUsernameAvailable(null);
      return;
    }
    setChecking(true);
    try {
      const existing = await api<{ exists: boolean }>(
        `/api/v1/profiles/check-username?username=${encodeURIComponent(value)}`,
      );
      setUsernameAvailable(!!existing.exists ? false : true);
    } catch {
      setUsernameAvailable(null);
    } finally {
      setChecking(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/v1/auth/profile-setup", {
        method: "POST",
        body: JSON.stringify({
          username: username.trim().toLowerCase(),
          displayName: displayName.trim() || undefined,
          tosAgreed,
          over18,
        }),
      });
      await refresh();
      router.push("/");
      router.refresh();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto h-72 max-w-[420px] animate-pulse rounded-lg border border-line bg-panel" />
    );
  }

  if (!user) {
    router.push("/login");
    return null;
  }

  const canSubmit =
    !busy &&
    username.length >= 3 &&
    /^[a-z0-9_]+$/.test(username) &&
    (usernameAvailable === true || checking) &&
    tosAgreed &&
    over18;

  return (
    <div className="mx-auto grid w-full max-w-[900px] gap-4 py-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="hidden flex-col justify-between rounded-lg border border-line bg-panel p-6 lg:flex">
        <div>
          <div className="rail-label">Clouds Exchange</div>
          <h1 className="mt-2 text-[24px] font-semibold leading-tight tracking-tight">
            Complete your profile
          </h1>
          <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
            Choose a username and agree to the Terms of Service to start trading.
          </p>
        </div>
      </div>

      <Panel title="Create your profile">
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-1.5">
            <Label htmlFor="username">Username <span className="text-ink-3">(required)</span></Label>
            <Input
              id="username"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value.toLowerCase());
                setUsernameAvailable(null);
                void checkUsername(event.target.value.toLowerCase());
              }}
              placeholder="lowercase, 3–24 characters"
              autoComplete="username"
              required
            />
            {checking ? (
              <p className="text-[10px] text-ink-3">Checking availability…</p>
            ) : usernameAvailable === false ? (
              <p className="text-[10px] text-down">That username is already taken.</p>
            ) : usernameAvailable === true ? (
              <p className="text-[10px] text-up">Username is available.</p>
            ) : null}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="displayName">Display name <span className="text-ink-3">(optional — defaults to username)</span></Label>
            <Input
              id="displayName"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="e.g. Alex Trader"
              autoComplete="name"
            />
          </div>

          <div className="grid gap-1.5 p-2 rounded-lg border border-white/[0.05] bg-[#14141e]">
            <div className="flex items-start gap-2">
              <Checkbox
                id="tos"
                checked={tosAgreed}
                onCheckedChange={(checked) => setTosAgreed(checked === true)}
                required
              />
              <div className="text-[12px] leading-relaxed text-ink-2">
                I agree to the{" "}
                <Link
                  href="/terms"
                  className="text-brand-bright underline underline-offset-4 hover:text-brand-bright/80"
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link
                  href="/privacy"
                  className="text-brand-bright underline underline-offset-4 hover:text-brand-bright/80"
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Privacy Policy
                </Link>{" "}
                , and I confirm I am over 18 years old.
              </div>
            </div>
          </div>

          {error ? (
            <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{error}</p>
          ) : null}

          <Button type="submit" className={cn("h-9 w-full")} disabled={!canSubmit || busy}>
            {busy ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
            Continue
          </Button>
        </form>
      </Panel>
    </div>
  );
}
