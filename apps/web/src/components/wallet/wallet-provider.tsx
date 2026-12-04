"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { VersionedTransaction, Transaction } from "@solana/web3.js";
import { toast } from "sonner";
import { ClientApiError } from "@/lib/client";

type WalletProviderName = "phantom" | "injected" | "embedded";

interface SolanaProvider {
  isPhantom?: boolean;
  publicKey?: { toString(): string } | null;
  connect(options?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: { toString(): string } }>;
  disconnect(): Promise<void>;
  signAndSendTransaction?(transaction: VersionedTransaction | Transaction): Promise<{ signature: string }>;
  signTransaction?<T extends VersionedTransaction | Transaction>(transaction: T): Promise<T>;
  on?(event: string, handler: (...args: never[]) => void): void;
  off?(event: string, handler: (...args: never[]) => void): void;
}

interface EvmProvider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
  isMetaMask?: boolean;
}

declare global {
  interface Window {
    phantom?: { solana?: SolanaProvider };
    solana?: SolanaProvider;
    ethereum?: EvmProvider;
  }
}

export interface ConnectedWallet {
  solanaAddress: string | null;
  evmAddress: string | null;
  evmChainId: number | null;
  provider: WalletProviderName;
}

interface WalletState {
  wallet: ConnectedWallet;
  connecting: "solana" | "evm" | null;
  connectSolana: () => Promise<string | null>;
  connectEvm: () => Promise<string | null>;
  disconnect: () => Promise<void>;
  switchEvmChain: (chainId: number) => Promise<boolean>;
  signAndSendSolana: (base64: string) => Promise<string>;
  sendEvmTransaction: (tx: { to: string; data: string; value: string; gas?: string }) => Promise<string>;
}

const EMPTY: ConnectedWallet = { solanaAddress: null, evmAddress: null, evmChainId: null, provider: "phantom" };
const STORAGE_KEY = "clouds.wallet.v1";

const WalletContext = createContext<WalletState | null>(null);

function solanaProvider(): SolanaProvider | null {
  if (typeof window === "undefined") return null;
  return window.phantom?.solana ?? window.solana ?? null;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [wallet, setWallet] = useState<ConnectedWallet>(EMPTY);
  const [connecting, setConnecting] = useState<"solana" | "evm" | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setWallet({ ...EMPTY, ...(JSON.parse(raw) as Partial<ConnectedWallet>) });
    } catch {
      // ignore corrupt storage
    }
  }, []);

  const persist = useCallback((next: ConnectedWallet) => {
    setWallet(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // private mode
    }
  }, []);

  useEffect(() => {
    const provider = solanaProvider();
    if (!provider?.on) return;
    const handler = (...args: never[]) => {
      const publicKey = (args[0] ?? null) as { toString(): string } | null;
      setWallet((current) => {
        const next = { ...current, solanaAddress: publicKey ? publicKey.toString() : null };
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    };
    provider.on("accountChanged", handler);
    return () => {
      provider.off?.("accountChanged", handler);
    };
  }, []);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider?.on) return;
    const onAccounts = (accounts: unknown) => {
      const list = accounts as string[];
      setWallet((current) => {
        const next = { ...current, evmAddress: list?.[0] ?? null };
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    };
    const onChain = (chainId: unknown) => {
      setWallet((current) => ({ ...current, evmChainId: Number(chainId) }));
    };
    provider.on("accountsChanged", onAccounts);
    provider.on("chainChanged", onChain);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const connectSolana = useCallback(async () => {
    const provider = solanaProvider();
    if (!provider) {
      toast.error("No Solana wallet detected", {
        description: "Install Phantom or another Solana wallet, then reload this page.",
      });
      return null;
    }
    setConnecting("solana");
    try {
      const result = await provider.connect();
      const address = result.publicKey.toString();
      persist({ ...wallet, solanaAddress: address, provider: provider.isPhantom ? "phantom" : "injected" });
      return address;
    } catch (error) {
      toast.error("Wallet connection was cancelled", {
        description: error instanceof Error ? error.message : "Approve the connection request in your wallet.",
      });
      return null;
    } finally {
      setConnecting(null);
    }
  }, [persist, wallet]);

  const connectEvm = useCallback(async () => {
    const provider = window.ethereum;
    if (!provider) {
      toast.error("No EVM wallet detected", {
        description: "Install MetaMask, Rabby, or another browser wallet, then reload this page.",
      });
      return null;
    }
    setConnecting("evm");
    try {
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      const chainId = Number(await provider.request({ method: "eth_chainId" }));
      if (!accounts?.[0]) throw new Error("The wallet returned no account.");
      persist({ ...wallet, evmAddress: accounts[0], evmChainId: chainId, provider: "injected" });
      return accounts[0];
    } catch (error) {
      toast.error("Wallet connection was cancelled", {
        description: error instanceof Error ? error.message : "Approve the connection request in your wallet.",
      });
      return null;
    } finally {
      setConnecting(null);
    }
  }, [persist, wallet]);

  const disconnect = useCallback(async () => {
    const provider = solanaProvider();
    if (provider) {
      try {
        await provider.disconnect();
      } catch {
        // some injected wallets do not implement disconnect
      }
    }
    setWallet(EMPTY);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const switchEvmChain = useCallback(
    async (chainId: number) => {
      const provider = window.ethereum;
      if (!provider) return false;
      const hex = `0x${chainId.toString(16)}`;
      try {
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
        setWallet((current) => ({ ...current, evmChainId: chainId }));
        return true;
      } catch (error) {
        const code = (error as { code?: number }).code;
        if (code === 4902) {
          toast.error("Add this network to your wallet", {
            description: "The wallet does not know this chain. Add it in the wallet and retry.",
          });
        } else {
          toast.error("Network switch was cancelled");
        }
        return false;
      }
    },
    [],
  );

  const signAndSendSolana = useCallback(async (base64: string) => {
    const provider = solanaProvider();
    if (!provider) throw new Error("Solana wallet is not connected.");
    const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
    const transaction = VersionedTransaction.deserialize(bytes);
    if (typeof provider.signAndSendTransaction === "function") {
      const result = await provider.signAndSendTransaction(transaction);
      return result.signature;
    }
    if (provider.signTransaction) {
      const signed = await provider.signTransaction(transaction);
      const response = await fetch("https://api.mainnet-beta.solana.com", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "sendTransaction",
          params: [Buffer.from(signed.serialize()).toString("base64"), { encoding: "base64", skipPreflight: false }],
        }),
      });
      const json = (await response.json()) as { result?: string; error?: { message?: string } };
      if (!json.result) throw new Error(json.error?.message ?? "The transaction could not be submitted.");
      return json.result;
    }
    throw new Error("This wallet cannot sign Solana transactions.");
  }, []);

  const sendEvmTransaction = useCallback(
    async (tx: { to: string; data: string; value: string; gas?: string }) => {
      const provider = window.ethereum;
      if (!provider) throw new Error("EVM wallet is not connected.");
      if (!wallet.evmAddress) throw new Error("Connect an EVM wallet first.");
      const hash = (await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: wallet.evmAddress,
            to: tx.to,
            data: tx.data,
            value: `0x${BigInt(tx.value || "0").toString(16)}`,
            ...(tx.gas ? { gas: `0x${BigInt(tx.gas).toString(16)}` } : {}),
          },
        ],
      })) as string;
      return hash;
    },
    [wallet.evmAddress],
  );

  const value = useMemo<WalletState>(
    () => ({
      wallet,
      connecting,
      connectSolana,
      connectEvm,
      disconnect,
      switchEvmChain,
      signAndSendSolana,
      sendEvmTransaction,
    }),
    [wallet, connecting, connectSolana, connectEvm, disconnect, switchEvmChain, signAndSendSolana, sendEvmTransaction],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const context = useContext(WalletContext);
  if (!context) throw new Error("useWallet must be used inside WalletProvider");
  return context;
}

export function describeWalletError(error: unknown): string {
  if (error instanceof ClientApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "The wallet rejected or failed the request.";
}
