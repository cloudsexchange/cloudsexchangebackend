"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  signMessage?(message: Uint8Array, display?: string): Promise<{ signature: Uint8Array } | Uint8Array>;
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
  signMessage: (family: "solana" | "evm", message: string) => Promise<string>;
}

const EMPTY: ConnectedWallet = { solanaAddress: null, evmAddress: null, evmChainId: null, provider: "phantom" };
const STORAGE_KEY = "clouds.wallet.v1";
const EMBEDDED_STORAGE_PREFIX = "clouds.embedded-wallet.v1:";
const LAST_EMBEDDED_USER_KEY = "clouds.last-embedded-user.v1";

function embeddedStorageKey(userId: string) {
  return `${EMBEDDED_STORAGE_PREFIX}${userId}`;
}

function readEmbeddedWallet(userId: string): ConnectedWallet | null {
  try {
    const raw = localStorage.getItem(embeddedStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConnectedWallet>;
    return parsed.provider === "embedded" ? { ...EMPTY, ...parsed, provider: "embedded" } : null;
  } catch {
    return null;
  }
}

function writeEmbeddedWallet(userId: string, wallet: ConnectedWallet) {
  try {
    localStorage.setItem(embeddedStorageKey(userId), JSON.stringify({ ...wallet, provider: "embedded" }));
  } catch {
    // private mode
  }
}

const WalletContext = createContext<WalletState | null>(null);

// Layout effect on the client, plain effect during SSR — restores cached
// wallet addresses before the first paint so the terminal never flashes an
// empty wallet state.
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function solanaProvider(): SolanaProvider | null {
  if (typeof window === "undefined") return null;
  return window.phantom?.solana ?? window.solana ?? null;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [wallet, setWallet] = useState<ConnectedWallet>(EMPTY);
  const [connecting, setConnecting] = useState<"solana" | "evm" | "embedded" | null>(null);

  useIsomorphicLayoutEffect(() => {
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

  const signMessage = useCallback(
    async (family: "solana" | "evm", message: string): Promise<string> => {
      if (family === "solana") {
        const provider = solanaProvider();
        if (!provider?.signMessage) throw new Error("Connected Solana wallet does not support message signing.");
        const encoded = new TextEncoder().encode(message);
        const result = await provider.signMessage(encoded, "utf8");
        const sigBytes = result instanceof Uint8Array ? result : result.signature;
        return bs58.encode(sigBytes);
      }
      const provider = window.ethereum;
      if (!provider || !wallet.evmAddress) throw new Error("Connect an EVM wallet first.");
      const hex = `0x${Array.from(new TextEncoder().encode(message))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")}`;
      const sig = (await provider.request({
        method: "personal_sign",
        params: [hex, wallet.evmAddress],
      })) as string;
      return sig;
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
      signMessage,
    }),
    [wallet, connecting, connectSolana, connectEvm, disconnect, connectEmbedded, switchEvmChain, signAndSendSolana, signSolanaTransaction, sendEvmTransaction, signMessage],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

/** Adds Privy's embedded wallets while keeping Supabase as the app identity. */
export function PrivyWalletBridge({ children }: { children: React.ReactNode }) {
  const base = useWallet();
  const { authenticated, ready: privyReady, user: privyUser, logout: privyLogout } = usePrivy();
  const { user: appUser, loading: appSessionLoading } = useSession();
  const appUserId = appUser?.id ?? null;
  const appUserAuthMode = appUser?.authMode ?? null;
  const isSupabaseUser = appUserAuthMode === "supabase";
  // Privy-native sign-ins (Google/X/wallet) produce a local-mode Clouds
  // session while Privy itself stays authenticated — they skip JWT sync.
  // Use `privyUser` (available once Privy SDK initializes AND the user is
  // authenticated in Privy) to detect Privy users eligible for embedded
  // wallets. Privy cannot create embedded wallets for an unauthenticated user,
  // so `privyUser` must be non-null before any wallet creation is attempted.
  // Embedded wallets are tied to the Privy identity, not the Clouds/Supabase
  // account — do not gate them on `appUserId`, or returning Privy users
  // without an active Clouds session would never see their wallet.
  const isPrivyUser = Boolean(privyUser);
  const embeddedEligible = isPrivyUser;
  const lastAppAuthMode = useRef<string | null>(null);
  useEffect(() => {
    if (!appSessionLoading) lastAppAuthMode.current = appUserAuthMode;
  }, [appSessionLoading, appUserAuthMode]);
  useSubscribeToJwtAuthWithFlag({
    // Only Supabase accounts sync through the custom-JWT bridge. Privy-native
    // users are already authenticated inside Privy; feeding them isAuthenticated
    // would sign them out of the very session their embedded wallet needs.
    // JWT sync also requires PRIVY_JWT_PRIVATE_KEY to be configured server-side;
    // without it the bridge returns 503 and breaks embedded wallet init.
    // JWT sync requires PRIVY_JWT_PRIVATE_KEY configured server-side. Without it
    // the bridge returns 503 and breaks embedded wallet initialization. Enable
    // by setting privyJwtConfigured=true via the Providers prop when the key is set.
    enabled: false,
    isAuthenticated: Boolean(appUser) && isSupabaseUser,
    isLoading: appSessionLoading,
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
  // Signing out of a Privy-native account must also end the Privy session,
  // otherwise the next visit silently signs back in.
  useEffect(() => {
    if (appSessionLoading || appUserId) return;
    if (lastAppAuthMode.current === "local" && authenticated) {
      lastAppAuthMode.current = null;
      void privyLogout();
    }
  }, [appSessionLoading, appUserId, authenticated, privyLogout]);
  const { wallets: evmWallets, ready: evmReady } = usePrivyEvmWallets();
  const { wallets: solanaWallets, ready: solanaReady } = usePrivySolanaWallets();
  const { sendTransaction: sendWithPrivy } = usePrivySendEvmTransaction();
  const { signTransaction: signWithPrivy } = usePrivySignSolanaTransaction();
  const { signAndSendTransaction: signAndSendWithPrivy } = usePrivySignAndSendSolanaTransaction();
  const { createWallet: createEvmWallet } = useCreateEvmWallet();
  const { createWallet: createSolanaWallet } = useCreateSolanaWallet();
  const [embeddedWallet, setEmbeddedWallet] = useState<ConnectedWallet | null>(null);
  const [embeddedSelected, setEmbeddedSelected] = useState(false);
  const [embeddedConnecting, setEmbeddedConnecting] = useState(false);
  const embeddedSetupInFlight = useRef(false);
  const embeddedSetupForUser = useRef<string | null>(null);
  const evmWallet = evmWallets.find((item) => item.walletClientType === "privy" || item.walletClientType === "privy-v2");
  const solanaWallet = solanaWallets.find((item) => Boolean((item.standardWallet as { isPrivyWallet?: boolean }).isPrivyWallet));

  const privyLinkedWallets = useMemo(
    () => (privyUser?.linkedAccounts ?? []).flatMap((account) =>
      account.type === "wallet" && (account.walletClientType === "privy" || account.walletClientType === "privy-v2") ? [account] : [],
    ),
    [privyUser],
  );
  const linkedEvmAddress = privyLinkedWallets.find((account) => account.chainType === "ethereum")?.address ?? null;
  const linkedSolanaAddress = privyLinkedWallets.find((account) => account.chainType === "solana")?.address ?? null;

  // Wallet state is considered resolved once the Privy SDK is ready AND the
  // user is authenticated in Privy. `createEvmWallet`/`createSolanaWallet`
  // both require `privyUser` to be non-null, so waiting only for `privyReady`
  // used to attempt creation on an unauthenticated user and fail.
  const walletsResolved = privyReady && Boolean(privyUser);

  // Paint cached addresses before the first paint, before the app session
  // resolves. The session effect below reconciles this with the real user.
  useIsomorphicLayoutEffect(() => {
    try {
      const lastUser = localStorage.getItem(LAST_EMBEDDED_USER_KEY);
      if (!lastUser) return;
      const cached = readEmbeddedWallet(lastUser);
      if (cached && (cached.solanaAddress || cached.evmAddress)) {
        setEmbeddedWallet(cached);
        setEmbeddedSelected(true);
      }
    } catch {
      // storage unavailable
    }
  }, []);

  useEffect(() => {
    if (appSessionLoading) return;
    if (!appUserId || !embeddedEligible) {
      setEmbeddedWallet(null);
      setEmbeddedSelected(false);
      return;
    }
    try {
      localStorage.setItem(LAST_EMBEDDED_USER_KEY, appUserId);
    } catch {
      // storage unavailable
    }
    const cached = readEmbeddedWallet(appUserId);
    setEmbeddedWallet(cached);
    setEmbeddedSelected(Boolean(cached));
  }, [appSessionLoading, embeddedEligible]);

  const wallet = useMemo<ConnectedWallet>(() => {
    if (!embeddedSelected) return base.wallet.provider === "embedded" ? EMPTY : base.wallet;
    const privyLinked = Boolean(privyUser);
    const solanaAddress = solanaWallet?.address ?? (privyLinked ? linkedSolanaAddress : null) ?? embeddedWallet?.solanaAddress ?? base.wallet.solanaAddress ?? null;
    const evmAddress = evmWallet?.address ?? (privyLinked ? linkedEvmAddress : null) ?? embeddedWallet?.evmAddress ?? base.wallet.evmAddress ?? null;
    return {
      ...base.wallet,
      provider: "embedded",
      evmAddress,
      evmChainId: evmWallet ? Number(evmWallet.chainId.split(":").at(-1)) : evmAddress ? embeddedWallet?.evmChainId ?? 1 : null,
      solanaAddress,
    };
  }, [base.wallet, embeddedSelected, embeddedWallet, privyUser, evmWallet, linkedEvmAddress, linkedSolanaAddress, solanaWallet]);


  useEffect(() => {
    if (!embeddedSelected || !appUserId || !embeddedEligible) return;
    if (!wallet.solanaAddress && !wallet.evmAddress) return;
    writeEmbeddedWallet(appUserId, wallet);
  }, [embeddedSelected, embeddedEligible, wallet]);

  const linkEmbeddedWallets = useCallback(async () => {
    if (!appUserId || !privyUser || !(isSupabaseUser || isPrivyUser)) return;
    const evmAddress = evmWallet?.address ?? linkedEvmAddress;
    const solanaAddress = solanaWallet?.address ?? linkedSolanaAddress;
    const walletList = [
      ...(evmAddress ? [{ chain: "ethereum", address: evmAddress }] : []),
      ...(solanaAddress ? [{ chain: "solana", address: solanaAddress }] : []),
    ];
    for (const item of walletList) {
      const key = `clouds.privy-linked.v1:${appUserId}:${item.chain}:${item.address.toLowerCase()}`;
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
  }, [appUserId, isSupabaseUser, isPrivyUser, authenticated, evmWallet?.address, solanaWallet?.address, linkedEvmAddress, linkedSolanaAddress]);

  useEffect(() => { void linkEmbeddedWallets(); }, [linkEmbeddedWallets]);

  const activateEmbeddedWallet = useCallback(async () => {
    const existingEvmAddress = evmWallet?.address ?? linkedEvmAddress;
    const existingSolanaAddress = solanaWallet?.address ?? linkedSolanaAddress;
    const existing: ConnectedWallet = {
      ...base.wallet,
      provider: "embedded",
      evmAddress: existingEvmAddress,
      solanaAddress: existingSolanaAddress,
      evmChainId: evmWallet ? Number(evmWallet.chainId.split(":").at(-1)) : existingEvmAddress ? 1 : null,
    };
    if (existing.evmAddress || existing.solanaAddress) {
      setEmbeddedWallet(existing);
      setEmbeddedSelected(true);
      if (embeddedEligible && appUserId) writeEmbeddedWallet(appUserId, existing);
    }
    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string) =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out. Check your connection and try again.`)), ms)),
      ]);
    // allSettled: a failure on one chain must not discard the other — a
    // Solana-only result still gives the user a receive address.
    const [evmResult, solanaResult] = await withTimeout(Promise.allSettled([
      existingEvmAddress ? Promise.resolve(null) : createEvmWallet(),
      existingSolanaAddress ? Promise.resolve(null) : createSolanaWallet(),
    ]), 20_000, "Embedded wallet creation");
    const createdEvm = evmResult.status === "fulfilled" ? evmResult.value : null;
    const createdSolana = solanaResult.status === "fulfilled" ? solanaResult.value : null;
    if (!existingEvmAddress && evmResult.status === "rejected") {
      console.warn("Embedded EVM wallet creation failed", evmResult.reason);
    }
    if (!existingSolanaAddress && solanaResult.status === "rejected") {
      console.warn("Embedded Solana wallet creation failed", solanaResult.reason);
    }
    if (!existingEvmAddress && !existingSolanaAddress && !createdEvm && !createdSolana) {
      throw new Error("Embedded wallet creation failed on both chains. Try again.");
    }
    const next: ConnectedWallet = {
      ...existing,
      evmAddress: existingEvmAddress ?? createdEvm?.address ?? null,
      solanaAddress: existingSolanaAddress ?? createdSolana?.wallet.address ?? null,
    };
    next.evmChainId = evmWallet ? Number(evmWallet.chainId.split(":").at(-1)) : next.evmAddress ? 1 : null;
    setEmbeddedWallet(next);
    setEmbeddedSelected(true);
    setEmbeddedConnecting(false);
    if (embeddedEligible && appUserId) writeEmbeddedWallet(appUserId, next);
    return next.solanaAddress;
  }, [appUserId, embeddedEligible, evmWallet, solanaWallet, linkedEvmAddress, linkedSolanaAddress, createEvmWallet, createSolanaWallet, base.wallet]);

  useEffect(() => {
    if (appSessionLoading) return;
    if (!embeddedEligible) {
      embeddedSetupForUser.current = null;
      setEmbeddedConnecting(false);
      return;
    }
    // Only require Privy to be ready — authenticated (JWT sync) is optional for
    // embedded wallets created via createOnLogin: "all-users".
    if (!privyReady || !walletsResolved) return;
    if (embeddedSetupForUser.current === appUserId) return;
    if (embeddedSetupInFlight.current) return;
    const hasEmbeddedAddress = Boolean(evmWallet || solanaWallet || linkedEvmAddress || linkedSolanaAddress || embeddedWallet?.evmAddress || embeddedWallet?.solanaAddress);
    setEmbeddedConnecting(!hasEmbeddedAddress);
    embeddedSetupForUser.current = appUserId;
    embeddedSetupInFlight.current = true;
    void activateEmbeddedWallet()
      .catch((error: unknown) => {
        embeddedSetupForUser.current = null;
        setEmbeddedConnecting(false);
        toast.error("Could not create embedded wallets", {
          description: error instanceof Error ? error.message : "Try again.",
        });
      })
      .finally(() => { embeddedSetupInFlight.current = false; });
  }, [appSessionLoading, embeddedEligible, privyReady, privyUser, walletsResolved, evmReady, solanaReady, linkedEvmAddress, linkedSolanaAddress, embeddedWallet?.evmAddress, embeddedWallet?.solanaAddress, activateEmbeddedWallet]);

  const connectEmbedded = useCallback(async () => {
    if (!isPrivyUser) {
      toast.error("Sign in to Privy first", { description: "Embedded wallets require a Privy account — log in with Google, X, email, or a wallet to create one." });
      return null;
    }
    try {
      // If the embedded wallet is already active, return its address immediately.
      if (embeddedSelected && (embeddedWallet?.solanaAddress || embeddedWallet?.evmAddress)) {
        return embeddedWallet.solanaAddress ?? embeddedWallet.evmAddress ?? null;
      }
      // Never leave the connecting spinner stuck: if Privy isn't ready yet but
      // activation is already in flight, wait for it instead of spinning forever.
      if (embeddedSetupInFlight.current) {
        return solanaWallet?.address ?? linkedSolanaAddress ?? embeddedWallet?.solanaAddress ?? null;
      }
      // Only require Privy to be ready — authenticated (JWT sync) is optional for
      // embedded wallets created via createOnLogin: "all-users".
      if (!privyReady || !walletsResolved) {
        setEmbeddedConnecting(false);
        toast.message("Clouds wallet is still starting", {
          description: privyReady
            ? "Your wallet service is still initializing — try again in a few seconds."
            : "Privy is still loading — try again in a few seconds.",
        });
        return null;
      }
      embeddedSetupForUser.current = appUserId ?? privyUser?.id ?? null;
      embeddedSetupInFlight.current = true;
      setEmbeddedConnecting(true);
      return await activateEmbeddedWallet();
    } catch (error) {
      embeddedSetupForUser.current = null;
      setEmbeddedConnecting(false);
      toast.error("Could not create embedded wallets", { description: error instanceof Error ? error.message : "Try again." });
      return null;
    } finally {
      embeddedSetupInFlight.current = false;
    }
  }, [appUserId, isSupabaseUser, isPrivyUser, privyReady, walletsResolved, activateEmbeddedWallet, solanaWallet?.address, linkedSolanaAddress, embeddedWallet?.solanaAddress, embeddedSelected, embeddedWallet?.evmAddress]);

  const connectSolana = useCallback(async () => { setEmbeddedConnecting(false); setEmbeddedSelected(false); return base.connectSolana(); }, [base.connectSolana]);
  const connectEvm = useCallback(async () => { setEmbeddedConnecting(false); setEmbeddedSelected(false); return base.connectEvm(); }, [base.connectEvm]);
  const disconnect = useCallback(async () => {
    setEmbeddedConnecting(false);
    setEmbeddedSelected(false);
    await base.disconnect();
  }, [base.disconnect]);

  const switchEvmChain = useCallback(async (chainId: number) => {
    if (embeddedSelected) {
      if (!evmWallet) {
        toast.error("Embedded wallet is still loading", { description: "Try again in a moment." });
        return false;
      }
      try {
        await evmWallet.switchChain(chainId);
        return true;
      } catch (error) {
        toast.error("Could not switch embedded wallet network", { description: error instanceof Error ? error.message : "Try again." });
        return false;
      }
    }
    return base.switchEvmChain(chainId);
  }, [embeddedSelected, evmWallet, base.switchEvmChain]);

  const sendEvmTransaction = useCallback(async (tx: { to: string; data: string; value: string; gas?: string; chainId?: number }) => {
    if (embeddedSelected) {
      if (!evmWallet) throw new Error("Embedded wallet is still loading. Try again in a moment.");
      const result = await sendWithPrivy({
        to: tx.to,
        data: tx.data,
        value: BigInt(tx.value || "0"),
        chainId: tx.chainId ?? Number(evmWallet.chainId.split(":").at(-1)),
        ...(tx.gas ? { gasLimit: BigInt(tx.gas) } : {}),
      }, { address: evmWallet.address });
      return result.hash;
    }
    return base.sendEvmTransaction(tx);
  }, [embeddedSelected, evmWallet, base.sendEvmTransaction, sendWithPrivy]);

  const signSolanaTransaction = useCallback(async (base64: string) => {
    if (embeddedSelected) {
      if (!solanaWallet) throw new Error("Embedded Solana wallet is still loading. Try again in a moment.");
      const result = await signWithPrivy({
        transaction: Uint8Array.from(Buffer.from(base64, "base64")),
        wallet: solanaWallet,
        chain: "solana:mainnet",
      });
      return Buffer.from(result.signedTransaction).toString("base64");
    }
    return base.signSolanaTransaction(base64);
  }, [embeddedSelected, solanaWallet, base.signSolanaTransaction, signWithPrivy]);

  const signAndSendSolana = useCallback(async (base64: string) => {
    if (embeddedSelected) {
      if (!solanaWallet) throw new Error("Embedded Solana wallet is still loading. Try again in a moment.");
      const result = await signAndSendWithPrivy({
        transaction: Uint8Array.from(Buffer.from(base64, "base64")),
        wallet: solanaWallet,
        chain: "solana:mainnet",
      });
      return bs58.encode(result.signature);
    }
    return base.signAndSendSolana(base64);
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
