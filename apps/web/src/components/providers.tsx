"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { SessionProvider } from "@/components/session-provider";
import { PrivyWalletBridge, WalletProvider } from "@/components/wallet/wallet-provider";
import { PrivyProvider } from "@privy-io/react-auth";
import { toSolanaWalletConnectors } from "@privy-io/react-auth/solana";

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
        appearance: { walletChainType: "ethereum-and-solana" },
        embeddedWallets: {
          ethereum: { createOnLogin: "off" },
          solana: { createOnLogin: "off" },
        },
        externalWallets: { solana: { connectors: toSolanaWalletConnectors({ shouldAutoConnect: false }) } },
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
