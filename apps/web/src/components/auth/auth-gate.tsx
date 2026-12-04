"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";

export function AuthGate({ children, message }: { children: React.ReactNode; message?: string }) {
  const { user, loading } = useSession();
  const pathname = usePathname();

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-14 w-64 animate-pulse rounded bg-elevated" />
        <div className="h-72 animate-pulse rounded-lg border border-line bg-panel" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center text-center">
        <span className="grid h-10 w-10 place-items-center rounded-full border border-line bg-panel text-ink-3">
          <LockKeyhole className="h-4 w-4" />
        </span>
        <h1 className="mt-3 text-[18px] font-semibold">Sign in required</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
          {message ?? "This page contains account data — positions, wallets, orders, and settings — so it requires a signed-in session."}
        </p>
        <div className="mt-4 flex gap-2">
          <Button asChild><Link href={`/login?next=${encodeURIComponent(pathname)}`}>Sign in</Link></Button>
          <Button asChild variant="outline"><Link href={`/signup?next=${encodeURIComponent(pathname)}`}>Create account</Link></Button>
        </div>
        <p className="mt-4 text-[11px] text-ink-3">
          Public market pages and social feeds stay readable without an account.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
