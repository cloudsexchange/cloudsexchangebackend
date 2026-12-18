"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import {
  Chrome,
  Mail,
  Loader2,
  Twitter,
  Wallet,
  ChevronLeft,
} from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type LoginMethod = "google" | "twitter" | "email" | "wallet";

const METHODS: { id: LoginMethod; label: string; icon: React.ReactNode }[] = [
  { id: "google", label: "Continue with Google", icon: <Chrome className="h-4 w-4" /> },
  { id: "twitter", label: "Continue with X", icon: <Twitter className="h-4 w-4" /> },
  { id: "wallet", label: "Connect Wallet", icon: <Wallet className="h-4 w-4" /> },
  { id: "email", label: "Continue with Email", icon: <Mail className="h-4 w-4" /> },
];

type OtpStep = "email" | "code" | "main";

export function PrivyLoginButtons({
  next,
  onComplete,
}: {
  next: string;
  onComplete: () => void;
}) {
  const router = useRouter();
  const { refresh, user: appUser, loading: appLoading } = useSession();
  const privy = usePrivy();
  const { ready, authenticated, login, getAccessToken } = privy;
  // getPrivyAccessToken() is typed as private on the Privy client but exists at
  // runtime. It returns the Privy Access Token (PAT) — a JWT verifiable against
  // the app's Privy verification key (JWKS). getAccessToken() returns the
  // Customer Access Token (CAT) which is NOT verifiable against the JWKS.
  const getPrivyAccessToken = (privy as { getPrivyAccessToken?: () => Promise<string | null> }).getPrivyAccessToken;
  const [socialBusy, setSocialBusy] = useState<LoginMethod | null>(null);
  const [exchangeBusy, setExchangeBusy] = useState(false);
  const [retryExchange, setRetryExchange] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [otpStep, setOtpStep] = useState<OtpStep>("main");
  const [otpBusy, setOtpBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const exchanged = useRef(false);

  const clearError = () => setError(null);

  const isBusy = socialBusy !== null || exchangeBusy || otpBusy;

  // Once Privy reports an authenticated session, exchange its access token
  // for a Clouds session exactly once. Retries on transient failures so new
  // accounts are not left stuck after a brief network hiccup.
  useEffect(() => {
    // Wait for Privy to report an authenticated session, then fetch the
    // Privy access token (JWT) on demand and exchange it for a Clouds
    // session. The JWT is validatable against the app's Privy verification
    // key (JWKS) on the server.
    //
    // getAccessToken() can return null briefly after authenticated flips
    // true, so retry getting the token itself a few times before giving up.
    // Token fetch retries are spaced to avoid Privy rate limiting.
    if (!ready || !authenticated || appLoading || appUser || exchanged.current) return;
    exchanged.current = true;
    setExchangeBusy(true);
    void (async () => {
      // Try getPrivyAccessToken() first (PAT — JWT verifiable against app JWKS),
      // fall back to getAccessToken() (CAT — not JWKS-verifiable).
      let accessToken: string | null = null;
      if (getPrivyAccessToken) {
        try {
          accessToken = await getPrivyAccessToken();
        } catch {
          // fall through to getAccessToken retries
        }
      }
      if (!accessToken) {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            accessToken = await getAccessToken();
          } catch {
            // token fetch failed; retry
          }
          if (accessToken) break;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
          }
        }
      }
      if (!accessToken) {
        exchanged.current = false;
        setExchangeBusy(false);
        setError("Privy did not return an access token.");
        return;
      }

      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const result = await api<{ user: unknown; needsProfileSetup?: boolean }>(
            "/api/v1/auth/privy",
            { method: "POST", body: JSON.stringify({ accessToken }) },
          );
          await refresh();
          if (result.needsProfileSetup) {
            router.push("/setup-profile");
          } else {
            router.push(next);
          }
          router.refresh();
          onComplete();
          return;
        } catch (error) {
          lastError = error;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
          }
        }
      }
      exchanged.current = false;
      setExchangeBusy(false);
      setError(errorMessage(lastError));
    })();
  }, [ready, authenticated, getAccessToken, getPrivyAccessToken, retryExchange, appLoading, appUser, refresh, router, next, onComplete]);

  // Reset exchange flag when Privy session is no longer authenticated so the
  // user can retry after a cancelled or failed login attempt.
  useEffect(() => {
    if (!authenticated) exchanged.current = false;
  }, [authenticated]);

  // Email OTP resend countdown
  useEffect(() => {
    if (resendSeconds > 0) {
      const t = setInterval(() => {
        setResendSeconds((s) => (s > 0 ? s - 1 : 0));
      }, 1000);
      return () => clearInterval(t);
    }
  }, [resendSeconds]);

  if (!ready) {
    return <div className="h-9 animate-pulse rounded-md bg-elevated" />;
  }

  // ── Email OTP: email entry step ──────────────────────────────────
  if (otpStep === "email") {
    return (
      <div className="space-y-3">
        <Label htmlFor="otp-email">Email address</Label>
        <Input
          id="otp-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearError();
          }}
          placeholder="you@clouds.exchange"
          required
        />
        {error ? (
          <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          onClick={async () => {
            if (!email) return;
            // If Privy already has an authenticated session, don't call
            // login() — the SDK throws "user is already logged in."
            if (authenticated) {
              setOtpBusy(false);
              setRetryExchange((r) => r + 1);
              return;
            }
            setOtpBusy(true);
            try {
              // Privy SDK v3: email OTP is initiated by login({ loginMethods: ["email"] }).
              // Privy's modal handles the email input and OTP delivery.
              await login({ loginMethods: ["email"] });
              setOtpStep("code");
              setResendSeconds(60);
            } catch (requestError) {
              setError(errorMessage(requestError));
            } finally {
              setOtpBusy(false);
            }
          }}
          disabled={otpBusy || !email}
          className="w-full"
        >
          {otpBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            "Send code"
          )}
        </Button>
        <button
          type="button"
          onClick={() => setOtpStep("main")}
          className="text-[11px] text-ink-3 underline underline-offset-2 hover:text-ink"
          disabled={otpBusy}
        >
          Back
        </button>
      </div>
    );
  }

  // ── Email OTP: code entry step ───────────────────────────────────
  if (otpStep === "code") {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOtpStep("email")}
            className="flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink"
            disabled={otpBusy}
          >
            <ChevronLeft className="h-3 w-3" /> Back
          </button>
        </div>
        <Label htmlFor="otp-code">Verification code</Label>
        <p className="text-[11px] text-ink-3">
          Check your email at <span className="font-medium text-ink">{email}</span> for the verification code.
        </p>
        <Input
          id="otp-code"
          type="text"
          autoComplete="one-time-code"
          value={code}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
            clearError();
          }}
          maxLength={6}
          placeholder="123456"
          required
        />
        {error ? (
          <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">
            {error}
          </p>
        ) : null}
        <div className="space-y-2">
          <Button
            type="button"
            onClick={async () => {
              if (!code) return;
              // If Privy already has an authenticated session, don't call
              // login() — the SDK throws "user is already logged in."
              if (authenticated) {
                setOtpBusy(false);
                setRetryExchange((r) => r + 1);
                return;
              }
              setOtpBusy(true);
              try {
                // After the user receives the code via Privy's email delivery,
                // completing the login with email method triggers the OTP verification
                // within Privy's embedded modal.
                await login({ loginMethods: ["email"] });
              } catch (requestError) {
                setError(errorMessage(requestError));
              } finally {
                setOtpBusy(false);
              }
            }}
            disabled={otpBusy || code.length !== 6}
            className="w-full"
          >
            {otpBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Verify code"
            )}
          </Button>
          {resendSeconds > 0 ? (
            <p className="text-center text-[11px] text-ink-3">Resend code in {resendSeconds}s</p>
          ) : (
            <button
              type="button"
              onClick={async () => {
                // If Privy already has an authenticated session, don't call
                // login() — the SDK throws "user is already logged in."
                if (authenticated) {
                  setOtpBusy(false);
                  setRetryExchange((r) => r + 1);
                  return;
                }
                setOtpBusy(true);
                try {
                  await login({ loginMethods: ["email"] });
                  setResendSeconds(60);
                } catch (requestError) {
                  setError(errorMessage(requestError));
                } finally {
                  setOtpBusy(false);
                }
              }}
              disabled={otpBusy}
              className="text-[11px] text-brand-bright underline underline-offset-2 hover:text-brand-bright"
            >
              Resend code
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Standard Privy social/wallet buttons ─────────────────────────
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {METHODS.map((method) => (
          <Button
            key={method.id}
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={async () => {
              if (method.id === "email") {
                setOtpStep("email");
                return;
              }
              // If Privy already has an authenticated session, don't call
              // login() — the SDK throws "user is already logged in."
              // Trigger a re-exchange of the identity token instead.
              if (authenticated) {
                setSocialBusy(null);
                setRetryExchange((r) => r + 1);
                return;
              }
              setError(null);
              setSocialBusy(method.id);
              try {
                await login({ loginMethods: [method.id] });
              } catch (requestError) {
                setError(errorMessage(requestError));
                exchanged.current = false;
              } finally {
                setSocialBusy(null);
              }
            }}
            className="h-11 gap-2 text-[13px] font-medium"
          >
            {socialBusy === method.id || exchangeBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              method.icon
            )}
            {method.label}
          </Button>
        ))}
      </div>
      {exchangeBusy ? (
        <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-3">
          <Loader2 className="h-3 w-3 animate-spin" /> Finishing sign-in…
        </p>
      ) : null}
      {error ? <p className="text-center text-[11px] text-down">{error}</p> : null}
    </div>
  );
}
