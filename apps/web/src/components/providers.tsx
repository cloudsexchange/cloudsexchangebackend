"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { SessionProvider } from "@/components/session-provider";
import { WalletProvider } from "@/components/wallet/wallet-provider";

export function Providers({ children }: { children: React.ReactNode }) {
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

  return (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <WalletProvider>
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
        </WalletProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
