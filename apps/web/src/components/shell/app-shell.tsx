"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  Check,
  ChevronDown,
  Coins,
  Compass,
  Copy,
  Flame,
  Gift,
  Dices,
  LineChart,
  LogOut,
  Menu,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  Pickaxe,
  PieChart,
  Radar,
  Search,
  Settings,
  Shield,
  Star,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsd } from "@clouds/core";
import { TokenAvatar } from "@/components/common/format";
import type { PublicConfig } from "@/lib/env";
import { useSession } from "@/components/session-provider";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useAddFunds } from "@privy-io/react-auth";
import { ChainIcon } from "@/components/common/chain-icon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CHAINS, getChain, shortAddress, ASSETS, getTokenOnChain, isAssetSupportedOnChain, type AssetSymbol, getAsset } from "@clouds/core";
import { api } from "@/lib/client";
import type { WalletBalances } from "@/lib/balances";
import { toast } from "sonner";
import { SearchDialog } from "./search-dialog";
import { NotificationsMenu } from "./notifications-menu";
import { MarketTicker } from "@/components/market/market-ticker";
import { WithdrawModal } from "@/components/wallet/withdraw-modal";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NAV = [
  {
    label: "Terminal",
    items: [
      { href: "/trade", label: "Trade", icon: LineChart },
      { href: "/social", label: "Social", icon: MessageSquare },
      { href: "/portfolio", label: "Portfolio", icon: PieChart },
      { href: "/watchlist", label: "Watchlist", icon: Star },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/wallets", label: "Wallets", icon: Wallet },
      { href: "/rewards", label: "Rewards", icon: Coins },
      { href: "/referrals", label: "Referrals", icon: Gift },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_NAV = [
  { href: "/trade", label: "Trade", icon: LineChart },
  { href: "/social", label: "Social", icon: MessageSquare },
  { href: "/portfolio", label: "Portfolio", icon: PieChart },
  { href: "/watchlist", label: "Watchlist", icon: Star },
];

const DESKTOP_NAV = [
  { href: "/trade", label: "Trade" },
  { href: "/social", label: "Social" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/watchlist", label: "Watchlist" },
];

const WALLET_CHAINS = CHAINS.filter(
  (chain) => chain.status !== "coming_soon" && chain.capabilities.includes("native_balance"),
);

/** Routes that render without the terminal chrome (public pre-launch pages). */
const BARE_PATHS = new Set(["/", "/home", "/terms", "/privacy", "/login", "/signup"]);

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Buy crypto via Privy's fiat on-ramp (Stripe, Meld, MoonPay, etc.). */
function OnRampButton({
  chain,
  asset,
  address,
  caip2,
  assetAddress,
  onComplete,
}: {
  chain: string;
  asset: string;
  address: string;
  caip2: string;
  assetAddress: string;
  onComplete: () => void;
}) {
  const { addFunds } = useAddFunds();
  const [status, setStatus] = useState<"idle" | "submitted" | "confirmed" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleBuy = async () => {
    setStatus("idle");
    setErrorMessage(null);
    try {
      const result = await addFunds({
        destination: { address, chain: caip2 as `${string}:${string}`, asset: assetAddress ?? "" },
        fiat: {
          defaultAmount: "50",
          environment: "production",
        },
      });
      if (result.method === "fiat" && (result.status === "confirmed" || result.status === "submitted")) {
        setStatus("confirmed");
        onComplete();
      } else if (result.method === "crypto" && result.status === "completed") {
        setStatus("confirmed");
        onComplete();
      } else {
        setStatus("idle");
      }
    } catch (error) {
      setStatus("error");
      setErrorMessage(error instanceof Error ? error.message : "Purchase was cancelled or failed.");
    }
  };

  return (
    <div className="space-y-2">
      {status === "error" && errorMessage ? (
        <div className="rounded-xl border border-red/[0.2] bg-red/[0.05] p-3">
          <p className="text-[11px] text-red">{errorMessage}</p>
        </div>
      ) : null}
      {status === "confirmed" ? (
        <div className="rounded-xl border border-up/[0.2] bg-up/[0.05] p-3">
          <p className="text-[11px] text-up">Purchase submitted — funds are on the way to your wallet.</p>
        </div>
      ) : null}
      <Button
        className="w-full h-10 rounded-xl bg-brand text-[12px] font-semibold text-white hover:bg-brand-bright disabled:opacity-50"
        disabled={status === "confirmed"}
        onClick={handleBuy}
      >
        {status === "confirmed" ? "Purchased — check wallet" : "Buy with Card / Bank"}
      </Button>
      <p className="text-[10px] text-ink-3">
        Powered by Privy's on-ramp — Stripe, Meld, and MoonPay. Payment methods vary by region.
      </p>
    </div>
  );
}

export function AppShell({ config, children }: { config: PublicConfig; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, signOut } = useSession();
  const wallet = useWallet();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [bridgeOpen, setBridgeOpen] = useState(false);
  const [bridgeTab, setBridgeTab] = useState<"convert" | "deposit" | "buy">("deposit");
  const [depositChain, setDepositChain] = useState("solana");
  const [depositAsset, setDepositAsset] = useState("SOL");
  const [depositQr, setDepositQr] = useState<string | null>(null);
  const [depositCopied, setDepositCopied] = useState(false);
  const [activeChain, setActiveChain] = useState("solana");
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [assetTab, setAssetTab] = useState("all");
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const searchRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const saved = window.localStorage.getItem("clouds.active-chain.v1");
    const savedChain = WALLET_CHAINS.find((chain) => chain.id === saved);
    const connectedChain = WALLET_CHAINS.find((chain) => chain.evmChainId === wallet.wallet.evmChainId);
    if (savedChain) setActiveChain(savedChain.id);
    else if (connectedChain) setActiveChain(connectedChain.id);
  }, [wallet.wallet.evmChainId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "/" && !typing) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const activeChainDefinition = getChain(activeChain) ?? WALLET_CHAINS[0];
  const activeWalletAddress = activeChainDefinition.family === "solana"
    ? wallet.wallet.solanaAddress
    : wallet.wallet.evmAddress;
  const depositChainDefinition = getChain(depositChain) ?? WALLET_CHAINS[0];
  const depositAddress = depositChainDefinition.family === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
  const receiveChains = useMemo(() => {
    const chains = WALLET_CHAINS.filter((chain) => chain.family === "solana" ? Boolean(wallet.wallet.solanaAddress) : Boolean(wallet.wallet.evmAddress));
    return chains.length ? chains : WALLET_CHAINS.filter((chain) => chain.id === "solana");
  }, [wallet.wallet.solanaAddress, wallet.wallet.evmAddress]);
  const walletLabel = activeWalletAddress ? shortAddress(activeWalletAddress, 4, 4) : null;
  const balanceQuery = useQuery({
    queryKey: ["header-balance", activeChain, activeWalletAddress],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${activeChain}&address=${activeWalletAddress}`),
    enabled: Boolean(activeWalletAddress),
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  useEffect(() => {
    if (!depositAddress || !bridgeOpen || bridgeTab !== "deposit") { setDepositQr(null); return; }
    let cancelled = false;
    void import("qrcode")
      .then(({ toDataURL }) => toDataURL(depositAddress, { width: 176, margin: 1, color: { dark: "#08090c", light: "#ffffff" } }))
      .then((url) => { if (!cancelled) setDepositQr(url); })
      .catch(() => { if (!cancelled) setDepositQr(null); });
    return () => { cancelled = true; };
  }, [depositAddress, bridgeOpen, bridgeTab]);

  // Fast deposit monitoring: poll the receiving chain's balances every 4s
  // while the deposit tab is open and detect incoming balance increases.
  const depositWatchQuery = useQuery({
    queryKey: ["deposit-watch", depositChain, depositAddress],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${depositChain}&address=${depositAddress}`),
    enabled: bridgeOpen && bridgeTab === "deposit" && Boolean(depositAddress),
    refetchInterval: 4_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  // Real tokens for the selected chain, derived from the user's balance lookup.
  // Always includes the native token plus common stablecoins so the dropdown
  // always has options even before balances finish loading.
  // Supported assets for the selected chain, from the exact Privy asset registry.
  // Always includes the native token so there is always something to deposit.
  // Deposit tokens in the exact requested order: native SOL first, then
  // OUSD, USDC, USDT, ETH, USDC.e, SOL, TRX, USDB, POL, USDT0, EURC, PathUSD.
  // Each entry lists the chains it's available on, with a "More chains"
  // indicator when it's supported on more than the listed chains.
  const DEPOSIT_TOKEN_ORDER: AssetSymbol[] = [
    "OUSD", "USDC", "USDT", "ETH", "USDC.e", "SOL", "TRX", "USDB", "POL", "USDT0", "EURC", "PathUSD",
  ];
  const depositTokens = useMemo<{ key: string; symbol: string | null; imageUrl: string | null; address: string; chains: string[]; uiAmount: number; isNative: boolean }[]>(() => {
    const definition = depositChainDefinition;
    const tokens: { key: string; symbol: string | null; imageUrl: string | null; address: string; chains: string[]; uiAmount: number; isNative: boolean }[] = [];
    // Native token of the selected chain always comes first.
    tokens.push({
      key: "native",
      symbol: definition.native.symbol,
      imageUrl: null,
      address: definition.native.address,
      chains: [definition.id],
      uiAmount: 0,
      isNative: true,
    });
    // Requested token order (native SOL is handled above when chain is solana).
    for (const symbol of DEPOSIT_TOKEN_ORDER) {
      const asset = getAsset(symbol);
      if (!asset) continue;
      const tokenEntry = getTokenOnChain(symbol, definition.id);
      if (!tokenEntry) continue;
      // Skip native assets already added (SOL on solana, ETH on ethereum, etc.)
      if (tokenEntry.isNative && tokenEntry.chain === definition.id) continue;
      // All chains this asset is supported on.
      const allChains = asset.chains.map((t) => t.chain);
      tokens.push({
        key: `${symbol}:${definition.id}`,
        symbol: asset.symbol,
        imageUrl: tokenEntry.imageUrl ?? asset.imageUrl ?? null,
        address: tokenEntry.address ?? definition.native.address,
        chains: allChains,
        uiAmount: 0,
        isNative: tokenEntry.isNative,
      });
    }
    // Overlay on-chain balance data for tokens the user already holds.
    const data = depositWatchQuery.data;
    for (const token of (data?.tokens ?? []).slice(0, 30)) {
      const existing = tokens.find((t) => t.address === token.mint);
      if (existing) {
        existing.uiAmount = token.uiAmount;
        if (!existing.imageUrl) existing.imageUrl = token.imageUrl ?? null;
      } else {
        tokens.push({ key: `chain:${token.mint}`, symbol: token.symbol, imageUrl: token.imageUrl ?? null, address: token.mint, chains: [depositChain], uiAmount: token.uiAmount, isNative: false });
      }
    }
    return tokens;
  }, [depositWatchQuery.data, depositChainDefinition]);

  const selectedToken = depositTokens.find((t) => t.symbol === depositAsset) ?? depositTokens[0] ?? null;
  const [depositStatus, setDepositStatus] = useState<"idle" | "detected" | "confirmed">("idle");
  const depositBaseline = useRef<number | null>(null);
  const depositBaselineAsset = useRef<string | null>(null);
  const depositLastChange = useRef(0);

  useEffect(() => {
    if (!bridgeOpen || bridgeTab !== "deposit") {
      depositBaseline.current = null;
      depositBaselineAsset.current = null;
      setDepositStatus("idle");
      return;
    }
    const data = depositWatchQuery.data;
    if (!data) return;
    const nativeSymbol = data.native?.symbol ?? getChain(depositChain)?.native.symbol ?? "";
    const isNative = depositAsset === nativeSymbol || (!depositAsset && Boolean(data.native));
    const amount = isNative
      ? data.native?.uiAmount ?? null
      : data.tokens.find((t) => t.symbol?.toUpperCase() === depositAsset.toUpperCase())?.uiAmount ?? 0;
    if (amount == null) return;

    if (depositBaselineAsset.current !== depositAsset || depositBaseline.current == null) {
      depositBaseline.current = amount;
      depositBaselineAsset.current = depositAsset;
      setDepositStatus("idle");
      return;
    }
    if (amount > depositBaseline.current + 1e-9) {
      depositBaseline.current = amount;
      depositLastChange.current = Date.now();
      setDepositStatus((status) => (status === "confirmed" ? status : "detected"));
    }
  }, [depositWatchQuery.data, bridgeOpen, bridgeTab, depositChain, depositAsset]);

  useEffect(() => {
    if (depositStatus !== "detected") return;
    const timer = window.setInterval(() => {
      if (Date.now() - depositLastChange.current > 8_000) setDepositStatus("confirmed");
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [depositStatus]);

  useEffect(() => {
    if (receiveChains.some((chain) => chain.id === depositChain)) return;
    const next = receiveChains[0]?.id ?? "solana";
    const nextDefinition = getChain(next);
    setDepositChain(next);
    setDepositAsset(nextDefinition?.family === "solana" ? "SOL" : nextDefinition?.native.symbol ?? "");
  }, [receiveChains, depositChain]);

  // When the user picks an asset not supported on the current chain, switch
  // to a chain that does support it (preferring the current chain if possible).
  useEffect(() => {
    if (isAssetSupportedOnChain(depositAsset, depositChain)) return;
    const supporting = receiveChains.find((c) => isAssetSupportedOnChain(depositAsset, c.id));
    if (!supporting) return;
    setDepositChain(supporting.id);
  }, [depositAsset, depositChain, receiveChains]);

  const selectChain = useCallback(async (chainId: string) => {
    const next = getChain(chainId);
    if (!next || next.status === "coming_soon") return;
    if (next.family === "evm" && wallet.wallet.evmAddress && next.evmChainId && wallet.wallet.evmChainId !== next.evmChainId) {
      const switched = await wallet.switchEvmChain(next.evmChainId);
      if (!switched) return;
    }
    setActiveChain(next.id);
    window.localStorage.setItem("clouds.active-chain.v1", next.id);
  }, [wallet]);

  const visibleNav = useMemo(() => {
    if (user?.role === "admin") {
      return [
        ...NAV,
        {
          label: "Admin",
          items: [{ href: "/admin", label: "Admin", icon: Shield }],
        },
      ];
    }
    return NAV;
  }, [user?.role]);

  const connect = useCallback(async (family: "solana" | "evm") => {
    const address = family === "solana" ? await wallet.connectSolana() : await wallet.connectEvm();
    if (address) {
      setActiveChain(family === "solana" ? "solana" : "ethereum");
      window.localStorage.setItem("clouds.active-chain.v1", family === "solana" ? "solana" : "ethereum");
      setBridgeOpen(false);
    }
  }, [wallet]);

  const connectBuiltInWallet = useCallback(async () => {
    if (!user) {
      router.push("/login");
      return;
    }
    const address = await wallet.connectEmbedded();
    if (address) {
      setActiveChain("solana");
      window.localStorage.setItem("clouds.active-chain.v1", "solana");
      setBridgeOpen(false);
    }
  }, [user, router, wallet]);

  useEffect(() => {
    if (wallet.wallet.provider !== "embedded") return;
    const preferredChain = wallet.wallet.solanaAddress ? "solana" : wallet.wallet.evmAddress ? "ethereum" : null;
    if (!preferredChain) return;
    setActiveChain(preferredChain);
    window.localStorage.setItem("clouds.active-chain.v1", preferredChain);
    setBridgeOpen(false);
  }, [wallet.wallet.provider, wallet.wallet.solanaAddress, wallet.wallet.evmAddress]);

  // Pre-launch access control: while waitlist mode is on, every terminal
  // route requires a session. "/" is the public landing page and public
  // legal pages render without the terminal chrome; /login and /signup
  // stay reachable.
  const isPublicPnl = pathname.startsWith("/pnl/");
  const isBarePage = BARE_PATHS.has(pathname) || isPublicPnl;
  const waitingGateSkipped = BARE_PATHS.has(pathname) || pathname === "/login" || pathname === "/signup" || isPublicPnl;
  useEffect(() => {
    if (!config.waitlist.enabled || loading || user) return;
    if (waitingGateSkipped) return;
    router.replace("/");
  }, [config.waitlist.enabled, loading, user, pathname, router, waitingGateSkipped]);

  if (isBarePage) {
    return <>{children}</>;
  }

  const isTradeRoute = pathname === "/trade" || pathname.startsWith("/trade/");

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-100 focus:rounded-xl focus:bg-elevated focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-bg/95 px-3 backdrop-blur-md sm:px-4">
        {/* Left: Brand + Primary Navigation */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            className="rounded-xl lg:hidden"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="h-4 w-4" />
          </Button>
          <Link href="/trade" className="flex shrink-0 items-center gap-2 rounded-xl px-1.5 py-1 transition-colors hover:bg-white/[0.04]" aria-label="Clouds Exchange terminal">
            <Image src="/clouds-exchange-nobg.png" alt="" width={26} height={26} className="h-[26px] w-[26px] shrink-0 object-contain" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              Clouds<span className="text-ink-3 font-normal">.exchange</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Primary">
            {DESKTOP_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "rounded-xl px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                  isActive(pathname, item.href)
                    ? "bg-white/[0.08] text-ink"
                    : "text-ink-3 hover:bg-white/[0.04] hover:text-ink-2",
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Center: Compact Global Search */}
        <button
          ref={searchRef}
          onClick={() => setSearchOpen(true)}
          className="focus-ring flex h-9 min-w-[160px] flex-1 items-center gap-2.5 rounded-xl border border-white/[0.07] bg-[#111119] px-3 text-left text-[12.5px] text-ink-3 transition-colors hover:border-white/[0.14] hover:bg-[#151520] hover:text-ink-2 sm:min-w-[220px] sm:max-w-[440px]"
          aria-label="Search tokens, pools, or wallets"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-ink-3" />
          <span className="truncate">Search for anything…</span>
          <kbd className="ml-auto hidden shrink-0 rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-ink-3 sm:inline-block">
            /
          </kbd>
        </button>

        {/* Right: Network, Notifications, Deposit, Account, Wallet */}
        <div className="flex shrink-0 items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="focus-ring flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#111119] px-2.5 text-[12px] text-ink-2 transition-colors hover:border-white/[0.14] hover:bg-[#151520]" aria-label="Select network">
                <ChainIcon chain={activeChainDefinition.id} size={15} />
                <span className="hidden sm:inline">{activeChainDefinition.shortName}</span>
                <ChevronDown className="h-3 w-3 text-ink-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[min(70vh,480px)] w-56 overflow-y-auto rounded-xl border-white/[0.08] bg-[#12121b] p-1">
              <DropdownMenuLabel className="text-[11px] text-ink-3">Network</DropdownMenuLabel>
              {WALLET_CHAINS.map((chain) => (
                <DropdownMenuItem key={chain.id} className="rounded-lg" onSelect={() => void selectChain(chain.id)}>
                  <ChainIcon chain={chain.id} size={16} />
                  <span className="flex-1">{chain.name}</span>
                  {chain.status === "limited" ? <span className="text-[10px] text-warn">Limited</span> : null}
                  {activeChain === chain.id ? <span className="text-brand-bright">✓</span> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <NotificationsMenu />

          <button
            onClick={() => setBridgeOpen(true)}
            className="focus-ring hidden h-9 items-center gap-2 rounded-xl border border-white/[0.07] bg-[#111119] px-3 text-[12px] transition-colors hover:border-white/[0.14] hover:bg-[#151520] sm:inline-flex"
          >
            <span className="num font-semibold text-ink">
              {balanceQuery.data?.totalUsd != null ? formatUsd(balanceQuery.data.totalUsd) : "$0.00"}
            </span>
            <span className="font-medium text-brand-bright">Deposit</span>
          </button>

          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="focus-ring flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#111119] px-2.5 text-[12px] text-ink transition-colors hover:border-white/[0.14] hover:bg-[#151520]">
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-dim text-[10px] font-semibold text-brand-bright">
                    {user.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden max-w-20 truncate sm:block">{user.displayName}</span>
                  <ChevronDown className="h-3 w-3 text-ink-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 rounded-xl border-white/[0.08] bg-[#12121b] p-1">
                <DropdownMenuLabel>
                  <div className="truncate text-sm">{user.displayName}</div>
                  <div className="truncate text-xs font-normal text-ink-3">@{user.username}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-white/[0.06]" />
                <DropdownMenuItem className="rounded-lg" onSelect={() => router.push(`/u/${user.username}`)}>Profile</DropdownMenuItem>
                <DropdownMenuItem className="rounded-lg" onSelect={() => router.push("/wallets")}>Wallets</DropdownMenuItem>
                <DropdownMenuItem className="rounded-lg" onSelect={() => router.push("/referrals")}>Referrals</DropdownMenuItem>
                <DropdownMenuItem className="rounded-lg" onSelect={() => router.push("/settings")}>Settings</DropdownMenuItem>
                {user.role === "admin" ? <DropdownMenuItem className="rounded-lg" onSelect={() => router.push("/admin")}>Admin</DropdownMenuItem> : null}
                <DropdownMenuSeparator className="bg-white/[0.06]" />
                <DropdownMenuItem
                  className="rounded-lg"
                  onSelect={async () => {
                    await signOut();
                    router.push("/");
                  }}
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => router.push("/login")}
              disabled={loading}
              className="hidden h-9 rounded-xl border-white/[0.08] bg-[#111119] sm:inline-flex"
            >
              Sign in
            </Button>
          )}

          {walletLabel ? (
            <Popover open={walletMenuOpen} onOpenChange={setWalletMenuOpen}>
              <PopoverTrigger asChild>
                <button className="focus-ring flex h-9 items-center gap-1.5 rounded-xl border border-brand/35 bg-brand-dim px-3 text-[12px] font-medium text-ink transition-colors hover:border-brand">
                  <Wallet className="h-3.5 w-3.5 text-brand-bright" />
                  <span className="num">{balanceQuery.data?.native ? `${Number(balanceQuery.data.native.uiAmount.toFixed(4))} ${balanceQuery.data.native.symbol ?? activeChainDefinition.native.symbol}` : walletLabel}</span>
                  <ChevronDown className={cn("h-3 w-3 text-ink-3 transition-transform", walletMenuOpen && "rotate-180")} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" sideOffset={8} className="w-[340px] rounded-2xl border-white/[0.08] bg-[#101018] p-0 shadow-2xl">
                <div className="border-b border-white/[0.06] px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
                      <ChainIcon chain={activeChain} size={14} />
                      {activeChainDefinition.name}
                    </span>
                    {balanceQuery.data?.totalUsd != null ? (
                      <span className="num text-[15px] font-semibold text-ink">{formatUsd(balanceQuery.data.totalUsd)}</span>
                    ) : balanceQuery.isFetching ? (
                      <span className="h-4 w-16 animate-pulse rounded-md bg-elevated" />
                    ) : null}
                  </div>
                  {activeWalletAddress ? (
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="num truncate font-mono text-[10px] text-ink-3">{activeWalletAddress}</span>
                      <button
                        className="shrink-0 text-ink-3 transition-colors hover:text-ink"
                        aria-label="Copy address"
                        onClick={() => void navigator.clipboard.writeText(activeWalletAddress).then(() => toast.success("Address copied")).catch(() => toast.error("Could not copy"))}
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {(() => {
                  const nativeSymbol = balanceQuery.data?.native?.symbol ?? activeChainDefinition.native.symbol;
                  const usdc = balanceQuery.data?.tokens.find((t) => t.symbol === "USDC");
                  const tabs = [
                    { key: "all", label: "All" },
                    { key: "native", label: nativeSymbol },
                    ...(usdc ? [{ key: `token:${usdc.mint}`, label: "USDC" }] : []),
                  ];
                  const visibleAssets = (() => {
                    const all = [
                      ...(balanceQuery.data?.native ? [balanceQuery.data.native] : []),
                      ...(balanceQuery.data?.tokens ?? []),
                    ];
                    const sorted = [...all].sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
                    if (assetTab === "native") return sorted.filter((a) => a.isNative);
                    if (assetTab.startsWith("token:")) {
                      const mint = assetTab.slice(6);
                      return sorted.filter((a) => a.mint === mint);
                    }
                    return sorted.slice(0, 6);
                  })();
                  return (
                    <>
                      <div className="flex items-center gap-1 border-b border-white/[0.06] px-4 py-2">
                        {tabs.map((tab) => (
                          <button
                            key={tab.key}
                            onClick={() => setAssetTab(tab.key)}
                            className={cn(
                              "h-6 rounded-lg px-2.5 text-[11px] font-medium transition-colors",
                              assetTab === tab.key ? "bg-elevated text-ink" : "text-ink-3 hover:text-ink",
                            )}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      <div className="max-h-56 overflow-y-auto px-4 py-3">
                        {balanceQuery.isLoading && !balanceQuery.data ? (
                          <div className="grid grid-cols-2 gap-2">
                            {[0, 1].map((i) => <div key={i} className="h-[74px] animate-pulse rounded-xl bg-elevated" />)}
                          </div>
                        ) : visibleAssets.length === 0 ? (
                          <p className="py-4 text-center text-[11px] text-ink-3">
                            {balanceQuery.isError ? "Balance lookup failed." : "No balances found."}
                          </p>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            {visibleAssets.map((token) => (
                              <div key={`${token.chain}:${token.mint}`} className="rounded-xl border border-white/[0.06] bg-surface px-3 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} address={token.mint} chain={token.chain} size={18} />
                                  <span className="truncate text-[11px] font-medium text-ink">{token.symbol ?? shortAddress(token.mint, 4, 4)}</span>
                                </div>
                                <div className="num mt-1.5 truncate text-[14px] font-semibold text-ink">
                                  {token.uiAmount.toLocaleString(undefined, { maximumFractionDigits: token.uiAmount >= 1000 ? 2 : 6 })}
                                </div>
                                <div className="num text-[10px] text-ink-3">{token.valueUsd != null ? formatUsd(token.valueUsd) : "—"}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {balanceQuery.data?.warning ? (
                          <div className="mt-2 text-[10px] leading-relaxed text-warn">{balanceQuery.data.warning}</div>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] px-4 py-3">
                        <button
                          onClick={() => { setWalletMenuOpen(false); setBridgeOpen(true); }}
                          className="focus-ring h-9 rounded-xl bg-brand text-[12px] font-semibold text-white transition-colors hover:bg-brand-bright"
                        >
                          Deposit
                        </button>
                        <button
                          onClick={() => { setWalletMenuOpen(false); setWithdrawOpen(true); }}
                          className="focus-ring h-9 rounded-xl border border-white/[0.08] bg-elevated text-[12px] font-semibold text-ink transition-colors hover:bg-hover"
                        >
                          Withdraw
                        </button>
                      </div>
                      <div className="flex items-center justify-between border-t border-white/[0.06] px-4 py-2.5">
                        <button
                          onClick={() => { setWalletMenuOpen(false); router.push("/wallets"); }}
                          className="text-[11px] text-ink-3 transition-colors hover:text-ink"
                        >
                          All wallets &amp; tokens
                        </button>
                        <button
                          onClick={() => { setWalletMenuOpen(false); void wallet.disconnect(); }}
                          className="text-[11px] text-ink-3 transition-colors hover:text-down"
                        >
                          Disconnect
                        </button>
                      </div>
                    </>
                  );
                })()}
              </PopoverContent>
            </Popover>
          ) : (
            <Button
              size="sm"
              onClick={() => config.wallets.privyAppId ? void connectBuiltInWallet() : setBridgeOpen(true)}
              disabled={wallet.connecting === "embedded"}
              className="h-9 gap-1.5 rounded-xl bg-brand px-3.5 text-[12px] font-medium text-white hover:bg-brand-bright"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span className="hidden sm:block">{wallet.connecting === "embedded" ? "Connecting…" : config.wallets.privyAppId ? "Clouds wallet" : "Connect"}</span>
            </Button>
          )}
        </div>
      </header>

      <main
        id="main"
        className={cn(
          "min-w-0 flex-1",
          isTradeRoute ? "px-2 pb-16 pt-2 sm:px-3 sm:pb-10" : "px-3 pb-20 pt-3 sm:px-5 sm:pb-12 sm:pt-4",
        )}
      >
        {children}
      </main>

      {/* Compact fixed bottom market ticker bar */}
      <footer className="fixed inset-x-0 bottom-0 z-30 hidden h-8 items-center justify-between gap-4 border-t border-white/[0.06] bg-bg/95 px-3 text-[11px] text-ink-3 backdrop-blur-md sm:flex">
        <MarketTicker />
        <div className="flex shrink-0 items-center gap-3 border-l border-white/[0.06] pl-3">
          <span className="inline-flex items-center gap-1.5 text-up">
            <span className="h-1.5 w-1.5 rounded-full bg-up" />
            Stable
          </span>
          <span className="num text-ink-3">0.75% fee</span>
          <Link href="/settings" className="hover:text-ink">Settings</Link>
          <Link href="/referrals" className="hover:text-ink">Referrals</Link>
          <Link href="/terms" className="hover:text-ink">Terms</Link>
        </div>
      </footer>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-white/[0.06] bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        aria-label="Mobile"
      >
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex h-14 flex-col items-center justify-center gap-1 text-[10px]",
                active ? "text-brand-bright" : "text-ink-3",
              )}
            >
              <Icon className="h-[18px] w-[18px]" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col border-r border-white/[0.08] bg-surface">
            <div className="flex h-[56px] items-center justify-between border-b border-white/[0.06] px-3">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Image src="/clouds-exchange-nobg.png" alt="" width={24} height={24} className="h-6 w-6 object-contain" />
                <span>Clouds.exchange</span>
              </span>
              <Button variant="ghost" size="icon-sm" className="rounded-xl" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-3">
              {visibleNav.map((group) => (
                <div key={group.label}>
                  <div className="rail-label px-2 pb-1.5">{group.label}</div>
                  <ul className="space-y-px">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = isActive(pathname, item.href);
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            className={cn(
                              "flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-[13px]",
                              active ? "bg-hover font-medium text-ink" : "text-ink-2",
                            )}
                          >
                            <Icon className={cn("h-4 w-4", active ? "text-brand" : "text-ink-3")} />
                            {item.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
            <div className="border-t border-white/[0.06] p-3">
              {user ? (
                <Button variant="outline" className="w-full rounded-xl" onClick={() => void signOut()}>
                  Sign out
                </Button>
              ) : (
                <Button className="w-full rounded-xl" onClick={() => router.push("/login")}>
                  Sign in
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />

      <WithdrawModal
        open={withdrawOpen}
        onClose={() => setWithdrawOpen(false)}
        chain={activeChain}
        walletAddress={activeWalletAddress}
      />

      {bridgeOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-xs" onClick={() => setBridgeOpen(false)} aria-hidden />
          <div className="relative w-full max-w-[390px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#101018] shadow-2xl">
            <div className="flex h-12 items-center justify-between border-b border-white/[0.06] px-4">
              <h2 className="text-[13px] font-semibold">Exchange</h2>
              <Button variant="ghost" size="icon-sm" className="rounded-xl" onClick={() => setBridgeOpen(false)} aria-label="Close"><X className="h-4 w-4" /></Button>
            </div>
            <div className="px-4 pt-4">
              <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-surface p-1" role="tablist" aria-label="Exchange action">
                {(["convert", "deposit", "buy"] as const).map((tab) => <button key={tab} role="tab" aria-selected={bridgeTab === tab} onClick={() => setBridgeTab(tab)} className={cn("h-8 rounded-lg text-[12px] capitalize transition-colors", bridgeTab === tab ? "bg-elevated font-semibold text-ink" : "text-ink-3 hover:text-ink")}>{tab}</button>)}
              </div>
            </div>

            {bridgeTab === "deposit" ? <>
              <div className="space-y-4 px-4 py-4">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[11px] text-ink-2">Token
                    <Select value={depositAsset} onValueChange={setDepositAsset}>
                      <SelectTrigger className="h-9 w-full rounded-xl text-[12px] font-medium" aria-label="Deposit token">
                        <SelectValue className="flex items-center gap-2">
                          <TokenAvatar symbol={depositAsset} imageUrl={selectedToken?.imageUrl} address={selectedToken?.address} chain={depositChain} size={16} />
                          <span className="truncate">{depositAsset}</span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border-white/[0.08] bg-[#12121b]">
                        {depositTokens.map((token) => {
                          const moreChains = token.chains.length > 1 ? ` +${token.chains.length - 1} chains` : "";
                          return (
                            <SelectItem key={token.key} value={token.symbol ?? token.address} className="flex items-center gap-2">
                              <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} address={token.address} chain={depositChain} size={20} />
                              <div className="flex-1 min-w-0">
                                <span className="block truncate text-[12px] font-medium">{token.symbol ?? shortAddress(token.address, 4, 4)}</span>
                                <span className="block truncate text-[9px] text-ink-3">{token.chains.join(", ").toUpperCase()}{moreChains}</span>
                              </div>
                              <span className="num text-[10px] text-ink-3">{token.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="space-y-1 text-[11px] text-ink-2">Chain
                    <Select value={depositChain} onValueChange={(next) => {
                      const nextDefinition = getChain(next);
                      setDepositChain(next);
                      // Reset to the native asset of the newly selected chain.
                      setDepositAsset(nextDefinition?.native.symbol ?? "");
                    }}>
                      <SelectTrigger className="h-9 w-full rounded-xl text-[12px] font-medium" aria-label="Deposit chain">
                        <SelectValue className="flex items-center gap-2">
                          <ChainIcon chain={depositChain} size={16} />
                          <span className="truncate">{getChain(depositChain)?.name ?? depositChain}</span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border-white/[0.08] bg-[#12121b]">
                        {receiveChains
                          .filter((item) => isAssetSupportedOnChain(depositAsset, item.id))
                          .map((item) => (
                            <SelectItem key={item.id} value={item.id} className="flex items-center gap-2">
                              <ChainIcon chain={item.id} size={16} />
                              <span className="flex-1 truncate">{item.name}</span>
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </label>
                </div>

                {depositAddress ? <div className="rounded-xl border border-white/[0.06] bg-surface p-4">
                  <div className="mx-auto grid h-44 w-44 place-items-center overflow-hidden rounded-xl bg-white p-2">
                    {depositQr ? <img src={depositQr} alt={`${depositChainDefinition.name} deposit QR code`} className="h-full w-full" /> : <div className="h-full w-full animate-pulse rounded-xl bg-gray-200" />}
                  </div>
                  <div className="mt-3 rounded-xl border border-white/[0.06] bg-panel px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-wide text-ink-3">{depositAsset || depositChainDefinition.native.symbol} · {depositChainDefinition.name} address</span>
                      <span className={cn("flex items-center gap-1 text-[10px]", depositStatus === "confirmed" ? "text-up" : depositStatus === "detected" ? "text-warn" : "text-ink-3")}><span className={cn("h-1.5 w-1.5 rounded-full", depositStatus === "idle" ? "animate-pulse bg-up" : depositStatus === "detected" ? "animate-pulse bg-warn" : "bg-up")} /> {depositStatus === "confirmed" ? "Deposit confirmed" : depositStatus === "detected" ? "Deposit detected — confirming" : "Monitoring"}</span>
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] leading-relaxed text-ink">{depositAddress}</div>
                  </div>
                  <div className="mt-2 text-[10px] leading-relaxed text-warn">Only send {depositAsset || depositChainDefinition.native.symbol} on {depositChainDefinition.name}. Unsupported deposits may be lost.</div>
                  <div className="mt-3">
                    <Button className="h-9 w-full rounded-xl bg-brand text-[12px] font-semibold text-white hover:bg-brand-bright" disabled={!depositAddress} onClick={() => {
                      if (!depositAddress) return;
                      void navigator.clipboard.writeText(depositAddress)
                        .then(() => {
                          setDepositCopied(true);
                          window.setTimeout(() => setDepositCopied(false), 1_600);
                        })
                        .catch(() => toast.error("Could not copy the address."));
                    }}>
                      {depositCopied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                      {depositCopied ? "Copied" : "Copy address"}
                    </Button>
                  </div>
                </div> : <div className="rounded-xl border border-white/[0.06] bg-surface p-4 text-center">
                  <p className="text-[12px] text-ink-2">{wallet.connecting === "embedded" ? "Creating your embedded wallets…" : "Your embedded wallet is not ready yet."}</p>
                  <Button size="sm" className="mt-2 rounded-xl" onClick={() => void connectBuiltInWallet()} disabled={wallet.connecting !== null}>{wallet.connecting === "embedded" ? "Preparing…" : "Retry setup"}</Button>
                </div>}
              </div>
            </> : bridgeTab === "convert" ? <div className="space-y-3 px-4 py-8 text-center">
              <p className="text-[13px] font-medium">Convert assets</p>
              <p className="text-[11px] leading-relaxed text-ink-3">Swap between supported tokens in the Trade screen with live quotes and one-click execution.</p>
              <Button variant="outline" size="sm" className="rounded-xl" onClick={() => { setBridgeOpen(false); router.push("/trade"); }}>Open Trade</Button>
            </div> : <div className="px-4 py-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[12px] font-medium text-ink">Buy crypto</p>
                <span className="text-[10px] text-ink-3">via Privy (Stripe · Meld · MoonPay)</span>
              </div>
              {config.wallets.embeddedProvider === "privy" && activeWalletAddress ? (() => {
                const chain = getChain(activeChain);
                const caip2 = chain?.family === "solana" ? "solana:mainnet" : `eip155:${chain?.evmChainId ?? ""}`;
                const assetAddress = selectedToken?.address ?? activeChainDefinition.native.address;
                return (
                  <div className="space-y-3">
                    <p className="text-[11px] leading-relaxed text-ink-3">
                      Purchase crypto with debit card, credit card, Apple Pay, Google Pay, or bank transfer.
                      Funds are sent directly to your embedded wallet on {activeChainDefinition.name}.
                    </p>
                    <OnRampButton
                      chain={activeChain}
                      asset={selectedToken?.symbol ?? activeChainDefinition.native.symbol}
                      address={activeWalletAddress}
                      caip2={caip2}
                      assetAddress={assetAddress}
                      onComplete={() => {
                        void balanceQuery.refetch();
                        toast.success("Purchase complete", { description: "Your wallet balance has been updated." });
                      }}
                    />
                    <p className="text-[10px] leading-relaxed text-ink-3">
                      Available payment methods depend on your region and Privy provider configuration.
                      Users pay their own network fees; gas sponsorship is disabled.
                    </p>
                  </div>
                );
              })() : (
                <div className="space-y-3 rounded-xl border border-white/[0.06] bg-surface p-4 text-center">
                  <p className="text-[12px] text-ink-2">
                    {!activeWalletAddress ? "Connect a wallet to buy crypto." : "Embedded wallet provider is not configured."}
                  </p>
                  <p className="text-[11px] leading-relaxed text-ink-3">
                    {activeWalletAddress
                      ? "Set PRIVY_APP_ID to enable card and bank purchases via Privy's on-ramp (Stripe, Meld, MoonPay)."
                      : "Your embedded wallet is not ready yet."}
                  </p>
                  <Button variant="outline" size="sm" className="rounded-xl" onClick={() => setBridgeTab("deposit")}>Back to deposit</Button>
                </div>
              )}
            </div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}
