"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { SessionUser } from "@/lib/auth/types";
import { api } from "@/lib/client";

interface SessionState {
  user: SessionUser | null;
  loading: boolean;
  /** Privy app id when embedded-wallet/social login is configured. */
  privyAppId: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [privyAppId, setPrivyAppId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await api<{ user: SessionUser | null; privyAppId?: string | null }>("/api/v1/auth/session");
      setUser(result.user);
      setPrivyAppId(result.privyAppId ?? null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api("/api/v1/auth/signout", { method: "POST" });
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, privyAppId, refresh, signOut }), [user, loading, privyAppId, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}
