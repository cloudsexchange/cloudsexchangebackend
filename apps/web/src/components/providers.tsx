"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { SessionProvider } from "@/components/session-provider";
import { PrivyWalletBridge, WalletProvider } from "@/components/wallet/wallet-provider";
import { PrivyProvider } from "@privy-io/react-auth";

export function Providers({ children, privyAppId }: { children: React.ReactNode; privyAppId: string | null }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  const app = (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <WalletProvider>
          {privyAppId ? (
            <PrivyWalletBridge>
              <AppUi>{children}</AppUi>
            </PrivyWalletBridge>
          ) : <AppUi>{children}</AppUi>}
        </WalletProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
  return privyAppId ? (
    <PrivyProvider
      appId={privyAppId}
      config={{
        // Privy authentication is synchronized with the signed-in Clouds account.
        appearance: { walletChainType: "ethereum-and-solana" },
        embeddedWallets: {
          ethereum: { createOnLogin: "all-users" },
          solana: { createOnLogin: "all-users" },
        },
        // Silences "Solana wallet login enabled, but no Solana wallet connectors"
        // warning — Clouds uses embedded wallets exclusively, no external Solana
        // connectors (Phantom, etc.) are needed. A no-op config satisfies the
        // Privy type without registering any real connectors.
        externalWallets: {
          solana: {
            connectors: {
              onMount: () => {},
              onUnmount: () => {},
              get: () => [],
            },
          },
        },
      }}
    >
      {app}
    </PrivyProvider>
  ) : app;
}

function AppUi({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={200}>
      {children}
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: "var(--elevated)",
            border: "1px solid var(--line-strong)",
            color: "var(--ink)",
          },
        }}
      />
    </TooltipProvider>
  );
}
