"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { VersionedTransaction, Transaction } from "@solana/web3.js";
import { toast } from "sonner";
import { ClientApiError } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { api } from "@/lib/client";
import {
  usePrivy,
  useSubscribeToJwtAuthWithFlag,
  useWallets as usePrivyEvmWallets,
  useSendTransaction as usePrivySendEvmTransaction,
  useCreateWallet as useCreateEvmWallet,
} from "@privy-io/react-auth";
import {
  useWallets as usePrivySolanaWallets,
  useSignTransaction as usePrivySignSolanaTransaction,
  useSignAndSendTransaction as usePrivySignAndSendSolanaTransaction,
  useCreateWallet as useCreateSolanaWallet,
} from "@privy-io/react-auth/solana";
import bs58 from "bs58";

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
  connecting: "solana" | "evm" | "embedded" | null;
  connectSolana: () => Promise<string | null>;
  connectEvm: () => Promise<string | null>;
  disconnect: () => Promise<void>;
  connectEmbedded: () => Promise<string | null>;
  switchEvmChain: (chainId: number) => Promise<boolean>;
  signAndSendSolana: (base64: string) => Promise<string>;
  signSolanaTransaction: (base64: string) => Promise<string>;
  sendEvmTransaction: (tx: { to: string; data: string; value: string; gas?: string; chainId?: number }) => Promise<string>;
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
  const [connecting, setConnecting] = useState<"solana" | "evm" | "embedded" | null>(null);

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

  const signSolanaTransaction = useCallback(async (base64: string) => {
    const provider = solanaProvider();
    if (!provider?.signTransaction) throw new Error("This Solana wallet cannot return a signed transaction.");
    const transaction = VersionedTransaction.deserialize(Uint8Array.from(Buffer.from(base64, "base64")));
    const signed = await provider.signTransaction(transaction);
    return Buffer.from(signed.serialize()).toString("base64");
  }, []);

  const connectEmbedded = useCallback(async () => {
    toast.error("Embedded wallet is not configured", { description: "Set PRIVY_APP_ID in the deployment environment." });
    return null;
  }, []);

  const sendEvmTransaction = useCallback(
    async (tx: { to: string; data: string; value: string; gas?: string; chainId?: number }) => {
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
      connectEmbedded,
      switchEvmChain,
      signAndSendSolana,
      signSolanaTransaction,
      sendEvmTransaction,
    }),
    [wallet, connecting, connectSolana, connectEvm, disconnect, connectEmbedded, switchEvmChain, signAndSendSolana, signSolanaTransaction, sendEvmTransaction],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

/** Adds Privy's embedded wallets while keeping Supabase as the app identity. */
export function PrivyWalletBridge({ children }: { children: React.ReactNode }) {
  const base = useWallet();
  const { authenticated, ready: privyReady } = usePrivy();
  const { user: appUser, loading: appSessionLoading } = useSession();
  useSubscribeToJwtAuthWithFlag({
    isAuthenticated: Boolean(appUser),
    isLoading: appSessionLoading,
    enabled: true,
    getExternalJwt: async () => {
      if (!appUser || appUser.authMode !== "supabase") return undefined;
      try {
        const result = await api<{ token: string }>("/api/v1/auth/privy-token");
        return result.token;
      } catch (error) {
        console.error("Could not sync Clouds account with Privy", error);
        return undefined;
      }
    },
  });
  const { wallets: evmWallets, ready: evmReady } = usePrivyEvmWallets();
  const { wallets: solanaWallets, ready: solanaReady } = usePrivySolanaWallets();
  const { sendTransaction: sendWithPrivy } = usePrivySendEvmTransaction();
  const { signTransaction: signWithPrivy } = usePrivySignSolanaTransaction();
  const { signAndSendTransaction: signAndSendWithPrivy } = usePrivySignAndSendSolanaTransaction();
  const { createWallet: createEvmWallet } = useCreateEvmWallet();
  const { createWallet: createSolanaWallet } = useCreateSolanaWallet();
  const [embeddedSelected, setEmbeddedSelected] = useState(false);
  const [pendingEmbeddedConnect, setPendingEmbeddedConnect] = useState(false);
  const [embeddedConnecting, setEmbeddedConnecting] = useState(false);
  const embeddedSetupInFlight = useRef(false);
  const evmWallet = evmWallets.find((item) => item.walletClientType === "privy" || item.walletClientType === "privy-v2");
  const solanaWallet = solanaWallets.find((item) => Boolean((item.standardWallet as { isPrivyWallet?: boolean }).isPrivyWallet));

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && (JSON.parse(saved) as Partial<ConnectedWallet>).provider === "embedded") setEmbeddedSelected(true);
    } catch { /* ignore invalid local state */ }
  }, []);

  const wallet = useMemo<ConnectedWallet>(() => embeddedSelected
    ? {
        ...base.wallet,
        provider: "embedded",
        evmAddress: authenticated ? evmWallet?.address ?? null : null,
        evmChainId: authenticated && evmWallet ? Number(evmWallet.chainId.split(":").at(-1)) : null,
        solanaAddress: authenticated ? solanaWallet?.address ?? null : null,
      }
    : base.wallet,
  [base.wallet, embeddedSelected, authenticated, evmWallet, solanaWallet]);

  useEffect(() => {
    if (!embeddedSelected || !authenticated) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet)); } catch { /* private mode */ }
  }, [embeddedSelected, authenticated, wallet]);

  const linkEmbeddedWallets = useCallback(async () => {
    if (!appUser || !authenticated) return;
    const walletList = [
      ...(evmWallet ? [{ chain: "ethereum", address: evmWallet.address }] : []),
      ...(solanaWallet ? [{ chain: "solana", address: solanaWallet.address }] : []),
    ];
    for (const item of walletList) {
      const key = `clouds.privy-linked.v1:${appUser.id}:${item.chain}:${item.address.toLowerCase()}`;
      if (localStorage.getItem(key) === "1") continue;
      try {
        await api("/api/v1/wallets", {
          method: "POST",
          body: JSON.stringify({ chain: item.chain, address: item.address, label: "Clouds embedded wallet", provider: "embedded", makePrimary: true }),
        });
        localStorage.setItem(key, "1");
      } catch {
        // Linking is retried on the next render; wallet use never depends on this metadata.
      }
    }
  }, [appUser, authenticated, evmWallet?.address, solanaWallet?.address]);

  useEffect(() => { void linkEmbeddedWallets(); }, [linkEmbeddedWallets]);

  const activateEmbeddedWallet = useCallback(async () => {
    let evmAddress = evmWallet?.address ?? null;
    let solanaAddress = solanaWallet?.address ?? null;
    if (!evmAddress) evmAddress = (await createEvmWallet()).address;
    if (!solanaAddress) solanaAddress = (await createSolanaWallet()).wallet.address;
    setEmbeddedSelected(true);
    setPendingEmbeddedConnect(false);
    setEmbeddedConnecting(false);
    const next: ConnectedWallet = {
      ...base.wallet,
      provider: "embedded",
      evmAddress,
      solanaAddress,
      evmChainId: evmWallet ? Number(evmWallet.chainId.split(":").at(-1)) : 1,
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    toast.success("Clouds wallet connected", { description: "Your Solana and EVM wallets are ready." });
    return solanaAddress;
  }, [evmWallet, solanaWallet, createEvmWallet, createSolanaWallet, base.wallet]);

  useEffect(() => {
    if (!pendingEmbeddedConnect || !authenticated || !privyReady || !evmReady || !solanaReady) return;
    if (embeddedSetupInFlight.current) return;
    embeddedSetupInFlight.current = true;
    void activateEmbeddedWallet()
      .catch((error: unknown) => {
        setPendingEmbeddedConnect(false);
        setEmbeddedConnecting(false);
        toast.error("Could not create embedded wallets", {
          description: error instanceof Error ? error.message : "Try again.",
        });
      })
      .finally(() => { embeddedSetupInFlight.current = false; });
  }, [pendingEmbeddedConnect, authenticated, privyReady, evmReady, solanaReady, activateEmbeddedWallet]);

  const connectEmbedded = useCallback(async () => {
    if (!appUser) {
      toast.error("Sign in to Clouds first", { description: "Your embedded wallets are linked to your Clouds account." });
      return null;
    }
    try {
      if (!authenticated) {
        setPendingEmbeddedConnect(true);
        setEmbeddedConnecting(true);
        toast.message("Connecting your Clouds account", { description: "Your embedded wallet will be ready shortly." });
        return null;
      }
      if (!privyReady || !evmReady || !solanaReady) {
        // Keep the user action pending; the readiness effect will finish setup
        // as soon as Privy has restored both wallet adapters.
        setPendingEmbeddedConnect(true);
        setEmbeddedConnecting(true);
        return null;
      }
      setEmbeddedConnecting(true);
      return await activateEmbeddedWallet();
    } catch (error) {
      setPendingEmbeddedConnect(false);
      setEmbeddedConnecting(false);
      toast.error("Could not create embedded wallets", { description: error instanceof Error ? error.message : "Try again." });
      return null;
    }
  }, [appUser, privyReady, evmReady, solanaReady, authenticated, activateEmbeddedWallet]);

  const connectSolana = useCallback(async () => { setPendingEmbeddedConnect(false); setEmbeddedConnecting(false); setEmbeddedSelected(false); return base.connectSolana(); }, [base.connectSolana]);
  const connectEvm = useCallback(async () => { setPendingEmbeddedConnect(false); setEmbeddedConnecting(false); setEmbeddedSelected(false); return base.connectEvm(); }, [base.connectEvm]);
  const disconnect = useCallback(async () => {
    setPendingEmbeddedConnect(false);
    setEmbeddedConnecting(false);
    setEmbeddedSelected(false);
    await base.disconnect();
  }, [base.disconnect]);

  const switchEvmChain = useCallback(async (chainId: number) => {
    if (!embeddedSelected || !evmWallet) return base.switchEvmChain(chainId);
    try {
      await evmWallet.switchChain(chainId);
      return true;
    } catch (error) {
      toast.error("Could not switch embedded wallet network", { description: error instanceof Error ? error.message : "Try again." });
      return false;
    }
  }, [embeddedSelected, evmWallet, base.switchEvmChain]);

  const sendEvmTransaction = useCallback(async (tx: { to: string; data: string; value: string; gas?: string; chainId?: number }) => {
    if (!embeddedSelected || !evmWallet) return base.sendEvmTransaction(tx);
    const result = await sendWithPrivy({
      to: tx.to,
      data: tx.data,
      value: BigInt(tx.value || "0"),
      chainId: tx.chainId ?? Number(evmWallet.chainId.split(":").at(-1)),
      ...(tx.gas ? { gasLimit: BigInt(tx.gas) } : {}),
    }, { address: evmWallet.address });
    return result.hash;
  }, [embeddedSelected, evmWallet, base.sendEvmTransaction, sendWithPrivy]);

  const signSolanaTransaction = useCallback(async (base64: string) => {
    if (!embeddedSelected || !solanaWallet) return base.signSolanaTransaction(base64);
    const result = await signWithPrivy({
      transaction: Uint8Array.from(Buffer.from(base64, "base64")),
      wallet: solanaWallet,
      chain: "solana:mainnet",
    });
    return Buffer.from(result.signedTransaction).toString("base64");
  }, [embeddedSelected, solanaWallet, base.signSolanaTransaction, signWithPrivy]);

  const signAndSendSolana = useCallback(async (base64: string) => {
    if (!embeddedSelected || !solanaWallet) return base.signAndSendSolana(base64);
    const result = await signAndSendWithPrivy({
      transaction: Uint8Array.from(Buffer.from(base64, "base64")),
      wallet: solanaWallet,
      chain: "solana:mainnet",
    });
    return bs58.encode(result.signature);
  }, [embeddedSelected, solanaWallet, base.signAndSendSolana, signAndSendWithPrivy]);

  const value = useMemo<WalletState>(() => ({
    ...base,
    connecting: embeddedConnecting ? "embedded" : base.connecting,
    wallet,
    connectEmbedded,
    connectSolana,
    connectEvm,
    disconnect,
    switchEvmChain,
    sendEvmTransaction,
    signSolanaTransaction,
    signAndSendSolana,
  }), [base, wallet, embeddedConnecting, connectEmbedded, connectSolana, connectEvm, disconnect, switchEvmChain, sendEvmTransaction, signSolanaTransaction, signAndSendSolana]);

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
