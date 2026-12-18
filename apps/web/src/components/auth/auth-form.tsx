"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, LockKeyhole } from "lucide-react";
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
  const [error, setError] = useState<string | null>(null);

  const handlePrivyComplete = () => {
    void refresh();
    router.push(next);
    router.refresh();
  };

  return (
    <div className="mx-auto grid w-full max-w-md gap-6 py-8 lg:py-12">
      <button
        type="button"
        onClick={() => router.push("/")}
        className="flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink underline underline-offset-2"
      >
        <ArrowLeft className="h-3 w-3" /> Home
      </button>
      <div className="flex flex-col items-center gap-2">
        <Image
          src="/clouds-exchange-logo.png"
          alt="Clouds Exchange"
          width={48}
          height={48}
          className="h-12 w-12"
        />
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {mode === "signin" ? "Welcome back" : "Create account"}
          </h1>
          <p className="mt-1 text-[13px] text-ink-3">
            Sign in or create your account to access Clouds.exchange.
          </p>
        </div>
      </div>

      <Panel title={mode === "signin" ? "Sign in" : "Create account"}>
        {privyAppId ? (
          <PrivyLoginButtons next={next} onComplete={handlePrivyComplete} />
        ) : null}
        {error ? (
          <p className="mt-2 rounded border border-down/30 bg-down/10 px-3 py-2 text-[11px] text-down">
            {error}
          </p>
        ) : null}

        <p className="mt-4 text-center text-[11px] text-ink-3">
          {mode === "signin" ? (
            <>No account? <Link href={`/signup?next=${encodeURIComponent(next)}`} className="text-brand-bright underline underline-offset-2 hover:text-brand-bright/80">Create one</Link></>
          ) : (
            <>Already registered? <Link href={`/login?next=${encodeURIComponent(next)}`} className="text-brand-bright underline underline-offset-2 hover:text-brand-bright/80">Sign in</Link></>
          )}
        </p>
      </Panel>
    </div>
  );
}
