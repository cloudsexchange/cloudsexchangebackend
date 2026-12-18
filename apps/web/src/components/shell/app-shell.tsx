"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeftRight,
  Bell,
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
import { CHAINS, getChain, shortAddress } from "@clouds/core";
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

const NAV = [
  {
    label: "Market",
    items: [
      { href: "/pulse", label: "Pulse", icon: Activity },
      { href: "/discover", label: "Discover", icon: Compass },
      { href: "/new-pairs", label: "New Pairs", icon: Zap },
      { href: "/trenches", label: "Trenches", icon: Flame },
      { href: "/trending", label: "Trending", icon: TrendingUp },
      { href: "/trade", label: "Trade", icon: LineChart },
      { href: "/perpetuals", label: "Perpetuals", icon: Pickaxe },
      { href: "/predictions", label: "Predictions", icon: Dices },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { href: "/smart-money", label: "Smart Money", icon: Users },
      { href: "/copy-trading", label: "Copy Trading", icon: Copy },
      { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
      { href: "/intelligence", label: "Intelligence", icon: Radar },
    ],
  },
  {
    label: "Social",
    items: [
      { href: "/social", label: "Social", icon: MessageSquare },
      { href: "/callouts", label: "Signals", icon: Megaphone },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/portfolio", label: "Portfolio", icon: PieChart },
      { href: "/watchlist", label: "Watchlist", icon: Star },
      { href: "/wallets", label: "Wallets", icon: Wallet },
      { href: "/rewards", label: "Rewards", icon: Coins },
      { href: "/referrals", label: "Referrals", icon: Gift },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_NAV = [
  { href: "/pulse", label: "Pulse", icon: Activity },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/social", label: "Social", icon: MessageSquare },
  { href: "/portfolio", label: "Portfolio", icon: PieChart },
  { href: "/wallets", label: "Wallets", icon: Wallet },
];

const DESKTOP_NAV = [
  { href: "/discover", label: "Discover" },
  { href: "/pulse", label: "Pulse" },
  { href: "/trenches", label: "Trenches" },
  { href: "/smart-money", label: "Trackers" },
  { href: "/trade", label: "Trade" },
  { href: "/perpetuals", label: "Perpetuals" },
  { href: "/predictions", label: "Predictions" },
];

const WALLET_CHAINS = CHAINS.filter(
  (chain) => chain.status !== "coming_soon" && chain.capabilities.includes("native_balance"),
);

/** Routes that render without the terminal chrome (public pre-launch pages). */
const BARE_PATHS = new Set(["/", "/home", "/terms", "/privacy"]);

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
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
  const [depositFromChain, setDepositFromChain] = useState("solana");
  const [depositAsset, setDepositAsset] = useState("SOL");
  const [depositQr, setDepositQr] = useState<string | null>(null);
  const [activeChain, setActiveChain] = useState("solana");
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [assetTab, setAssetTab] = useState("all");
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const searchRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setNavCollapsed(window.localStorage.getItem("clouds.nav-collapsed") === "1");
  }, []);

  const toggleNav = useCallback(() => {
    setNavCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem("clouds.nav-collapsed", next ? "1" : "0");
      return next;
    });
  }, []);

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
  const depositAssets = useMemo(() => depositChainDefinition.family === "solana"
    ? ["SOL", "USDC", "USDT"]
    : [depositChainDefinition.native.symbol, "USDC", "USDT"], [depositChainDefinition]);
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
  const isBarePage = BARE_PATHS.has(pathname);
  useEffect(() => {
    if (!config.waitlist.enabled || loading || user) return;
    if (BARE_PATHS.has(pathname) || pathname === "/login" || pathname === "/signup") return;
    router.replace("/");
  }, [config.waitlist.enabled, loading, user, pathname, router]);

  if (isBarePage) {
    return <>{children}</>;
  }

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-100 focus:rounded-md focus:bg-elevated focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>

      <div className="mx-auto flex w-full max-w-[1800px]">
        <aside
          className={cn(
            "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-200 ease-out lg:flex xl:hidden",
            navCollapsed ? "w-[60px]" : "w-[224px]",
          )}
        >
          <div className={cn("flex h-[56px] shrink-0 items-center border-b border-line", navCollapsed ? "justify-center px-0" : "px-4")}>
            <Link href="/pulse" className="flex items-center" aria-label="Clouds Exchange terminal">
              <Image src="/clouds-exchange-nobg.png" alt="" width={28} height={28} className="h-7 w-7 shrink-0 object-contain" />
              {!navCollapsed ? (
                <span className="ml-2 whitespace-nowrap text-[14px] font-semibold tracking-tight text-ink">
                  Clouds<span className="text-ink-3">.exchange</span>
                </span>
              ) : null}
            </Link>
            {!navCollapsed ? (
              <button
                onClick={toggleNav}
                className="focus-ring ml-auto rounded-md p-1 text-ink-3 transition-colors hover:bg-hover hover:text-ink"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
              >
                <ChevronDown className="h-4 w-4 rotate-90" />
              </button>
            ) : null}
          </div>
          {navCollapsed ? (
            <button
              onClick={toggleNav}
              className="focus-ring mx-auto mt-2 grid h-8 w-8 place-items-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink"
              aria-label="Expand sidebar"
              title="Expand sidebar"
            >
              <ChevronDown className="h-4 w-4 -rotate-90" />
            </button>
          ) : null}

          <nav className={cn("flex-1 space-y-4 overflow-y-auto py-3", navCollapsed ? "px-1.5" : "px-2")} aria-label="Primary">
            {visibleNav.map((group) => (
              <div key={group.label}>
                {!navCollapsed ? <div className="rail-label px-2 pb-1.5">{group.label}</div> : null}
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = isActive(pathname, item.href);
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          title={navCollapsed ? item.label : undefined}
                          className={cn(
                            "flex h-9 items-center gap-2.5 rounded-md text-[13px] transition-colors",
                            navCollapsed ? "justify-center px-0" : "px-2.5",
                            active
                              ? "bg-hover font-medium text-ink"
                              : "text-ink-2 hover:bg-hover/60 hover:text-ink",
                          )}
                        >
                          <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-brand" : "text-ink-3")} />
                          {!navCollapsed ? item.label : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          {!navCollapsed ? (
            <div className="shrink-0 border-t border-line p-2">
              <div className="rounded-md border border-line bg-panel px-2.5 py-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-ink-3">Platform fee</span>
                  <span className="num text-ink">0.75%</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-ink-3">Custody</span>
                  <span className="text-ink">Non-custodial</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-ink-3">Market data</span>
                  <span className="text-ink">Live</span>
                </div>
              </div>
              <p className="px-1 pb-1 pt-2 text-[10px] leading-relaxed text-ink-3">
                {config.auth.supabaseConfigured
                  ? "Supabase auth active"
                  : config.auth.localAuthAllowed
                    ? "Local dev auth · not for production"
                    : "Auth not configured"}
              </p>
            </div>
          ) : null}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex h-[56px] shrink-0 items-center gap-2 border-b border-line bg-bg/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-bg/80 sm:px-4">
            <Button
              variant="ghost"
              size="icon-sm"
              className="lg:hidden"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>
            <Link href="/pulse" className="flex shrink-0 items-center lg:hidden xl:flex" aria-label="Clouds Exchange terminal">
              <Image src="/clouds-exchange-nobg.png" alt="" width={24} height={24} className="mr-1.5 h-6 w-6 object-contain" />
              <span className="text-[14px] font-semibold tracking-tight text-ink">Clouds<span className="text-ink-3">.exchange</span></span>
            </Link>

            <nav className="hidden items-center gap-0.5 xl:flex" aria-label="Primary">
              {DESKTOP_NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "rounded px-2.5 py-1.5 text-[12px] transition-colors",
                    isActive(pathname, item.href) ? "font-medium text-brand-bright" : "text-ink-2 hover:bg-hover hover:text-ink",
                  )}
                >
                  {item.label}
                </Link>
              ))}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className={cn("flex items-center gap-1 rounded px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-hover hover:text-ink", isActive(pathname, "/intelligence") || isActive(pathname, "/copy-trading") || isActive(pathname, "/leaderboard") || isActive(pathname, "/watchlist") || isActive(pathname, "/portfolio") || isActive(pathname, "/rewards") || isActive(pathname, "/social") ? "text-brand-bright" : "")}>
                    <MoreHorizontal className="h-3.5 w-3.5" /> More
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-48">
                  <DropdownMenuItem onSelect={() => router.push("/watchlist")}>Watchlist</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/portfolio")}>Portfolio</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/rewards")}>Rewards</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/social")}>Callouts</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => router.push("/copy-trading")}>Copy trading</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/leaderboard")}>Leaderboard</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/intelligence")}>Intelligence</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => router.push("/wallets")}>Wallets</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/referrals")}>Referrals</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/settings")}>Settings</DropdownMenuItem>
                  {user?.role === "admin" ? <DropdownMenuItem onSelect={() => router.push("/admin")}>Admin</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </nav>

            <button
              ref={searchRef}
              onClick={() => setSearchOpen(true)}
              className="focus-ring flex h-8 min-w-0 flex-1 basis-0 items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-left text-[13px] text-ink-3 transition-colors hover:border-line-strong hover:text-ink-2 lg:ml-0 lg:max-w-[420px]"
              aria-label="Search tokens, pools, or wallets"
            >
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Search tokens, pools, wallets</span>
              <kbd className="ml-auto hidden shrink-0 rounded border border-line bg-elevated px-1 text-[10px] text-ink-3 sm:block">
                ⌘K
              </kbd>
            </button>

            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="focus-ring flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel px-2 text-[12px] text-ink-2 hover:border-line-strong" aria-label="Select network">
                    <ChainIcon chain={activeChainDefinition.id} size={16} />
                    <span className="hidden sm:inline">{activeChainDefinition.shortName}</span>
                    <ChevronDown className="h-3 w-3 text-ink-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-[min(70vh,480px)] w-56 overflow-y-auto">
                  <DropdownMenuLabel>Network</DropdownMenuLabel>
                  {WALLET_CHAINS.map((chain) => (
                    <DropdownMenuItem key={chain.id} onSelect={() => void selectChain(chain.id)}>
                      <ChainIcon chain={chain.id} size={17} />
                      <span className="flex-1">{chain.name}</span>
                      {chain.status === "limited" ? <span className="text-[10px] text-warn">Limited</span> : null}
                      {activeChain === chain.id ? <span className="text-brand-bright">✓</span> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <NotificationsMenu />
              <Button
                size="sm"
                onClick={() => setBridgeOpen(true)}
                className="hidden h-8 gap-1.5 bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand-bright sm:inline-flex"
              >
                Deposit
              </Button>
              {user ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="focus-ring flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel px-2 text-[12px] text-ink transition-colors hover:border-line-strong">
                      <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-dim text-[10px] font-semibold text-brand-bright">
                        {user.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="hidden max-w-24 truncate sm:block">{user.displayName}</span>
                      <ChevronDown className="h-3 w-3 text-ink-3" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuLabel>
                      <div className="truncate text-sm">{user.displayName}</div>
                      <div className="truncate text-xs font-normal text-ink-3">@{user.username}</div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => router.push(`/u/${user.username}`)}>Profile</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push("/portfolio")}>Portfolio</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push("/settings")}>Settings</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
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
                  className="hidden sm:inline-flex"
                >
                  Sign in
                </Button>
              )}

              {walletLabel ? (
                <Popover open={walletMenuOpen} onOpenChange={setWalletMenuOpen}>
                  <PopoverTrigger asChild>
                    <button className="focus-ring flex h-8 items-center gap-1.5 rounded-md border border-brand/40 bg-brand-dim px-2.5 text-[12px] font-medium text-ink transition-colors hover:border-brand">
                      <Wallet className="h-3.5 w-3.5 text-brand-bright" />
                      <span className="num">{balanceQuery.data?.native ? `${Number(balanceQuery.data.native.uiAmount.toFixed(4))} ${balanceQuery.data.native.symbol ?? activeChainDefinition.native.symbol}` : walletLabel}</span>
                      <ChevronDown className={cn("h-3 w-3 text-ink-3 transition-transform", walletMenuOpen && "rotate-180")} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" sideOffset={8} className="w-[340px] border-line bg-[#111216] p-0 shadow-2xl">
                    {/* Header: chain + portfolio value + address */}
                    <div className="border-b border-line px-3.5 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
                          <ChainIcon chain={activeChain} size={14} />
                          {activeChainDefinition.name}
                        </span>
                        {balanceQuery.data?.totalUsd != null ? (
                          <span className="num text-[15px] font-semibold text-ink">{formatUsd(balanceQuery.data.totalUsd)}</span>
                        ) : balanceQuery.isFetching ? (
                          <span className="h-4 w-16 animate-pulse rounded bg-elevated" />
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

                    {/* Asset tabs */}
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
                          <div className="flex items-center gap-1 border-b border-line px-3.5 py-2">
                            {tabs.map((tab) => (
                              <button
                                key={tab.key}
                                onClick={() => setAssetTab(tab.key)}
                                className={cn(
                                  "h-6 rounded-md px-2 text-[11px] font-medium transition-colors",
                                  assetTab === tab.key ? "bg-elevated text-ink" : "text-ink-3 hover:text-ink",
                                )}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>

                          {/* Balance cards */}
                          <div className="max-h-56 overflow-y-auto px-3.5 py-3">
                            {balanceQuery.isLoading && !balanceQuery.data ? (
                              <div className="grid grid-cols-2 gap-2">
                                {[0, 1].map((i) => <div key={i} className="h-[74px] animate-pulse rounded-lg bg-elevated" />)}
                              </div>
                            ) : visibleAssets.length === 0 ? (
                              <p className="py-4 text-center text-[11px] text-ink-3">
                                {balanceQuery.isError ? "Balance lookup failed." : "No balances found."}
                              </p>
                            ) : (
                              <div className="grid grid-cols-2 gap-2">
                                {visibleAssets.map((token) => (
                                  <div key={`${token.chain}:${token.mint}`} className="rounded-lg border border-line bg-surface px-3 py-2.5">
                                    <div className="flex items-center gap-1.5">
                                      <TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} chain={token.chain} size={18} />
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

                          {/* Footer actions */}
                          <div className="grid grid-cols-2 gap-2 border-t border-line px-3.5 py-3">
                            <button
                              onClick={() => { setWalletMenuOpen(false); setBridgeOpen(true); }}
                              className="focus-ring h-9 rounded-lg bg-brand text-[12px] font-semibold text-white transition-colors hover:bg-brand-bright"
                            >
                              Deposit
                            </button>
                            <button
                              onClick={() => { setWalletMenuOpen(false); setWithdrawOpen(true); }}
                              className="focus-ring h-9 rounded-lg border border-line bg-elevated text-[12px] font-semibold text-ink transition-colors hover:border-line-strong hover:bg-hover"
                            >
                              Withdraw
                            </button>
                          </div>
                          <div className="flex items-center justify-between border-t border-line px-3.5 py-2">
                            <button
                              onClick={() => { setWalletMenuOpen(false); router.push("/wallets"); }}
                              className="text-[10px] text-ink-3 transition-colors hover:text-ink"
                            >
                              All wallets &amp; tokens
                            </button>
                            <button
                              onClick={() => { setWalletMenuOpen(false); void wallet.disconnect(); }}
                              className="text-[10px] text-ink-3 transition-colors hover:text-down"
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
                  className="gap-1.5 bg-brand font-medium text-white hover:bg-brand-bright"
                >
                <Wallet className="h-3.5 w-3.5" />
                <span className="hidden sm:block">{wallet.connecting === "embedded" ? "Connecting…" : config.wallets.privyAppId ? "Clouds wallet" : "Connect"}</span>
                </Button>
              )}
            </div>
          </header>

          <MarketTicker />

          <main id="main" className="min-w-0 flex-1 px-3 pb-20 pt-3 sm:px-4 sm:pb-8 sm:pt-4">
            {children}
          </main>

          <footer className="sticky bottom-0 z-30 hidden h-8 items-center justify-between border-t border-line bg-surface px-3 text-[11px] text-ink-3 sm:flex">
            <div className="flex items-center gap-3">
              <Link href="/pulse" className={cn("hover:text-ink", pathname === "/pulse" && "font-medium text-ink")}>
                Pulse
              </Link>
              <Link href="/discover" className={cn("hover:text-ink", pathname.startsWith("/discover") && "font-medium text-ink")}>
                Discover
              </Link>
              <Link href="/wallets" className={cn("hover:text-ink", pathname.startsWith("/wallets") && "font-medium text-ink")}>
                Wallets
              </Link>
              <Link href="/portfolio" className={cn("hover:text-ink", pathname.startsWith("/portfolio") && "font-medium text-ink")}>
                Portfolio
              </Link>
              <Link href="/social" className={cn("hover:text-ink", pathname.startsWith("/social") && "font-medium text-ink")}>
                Social
              </Link>
              <Link href="/smart-money" className={cn("hover:text-ink", pathname.startsWith("/smart-money") && "font-medium text-ink")}>
                Smart Money
              </Link>
              <Link href="/trackers" className={cn("hover:text-ink", pathname.startsWith("/trackers") && "font-medium text-ink")}>
                Trackers
              </Link>
            </div>
            <div className="flex items-center gap-3">
              {walletLabel && balanceQuery.data ? (
                <span className="num hidden items-center gap-2 text-ink-2 md:flex" title={`${activeChainDefinition.name} wallet balances`}>
                  {balanceQuery.data.native ? (
                    <span>
                      {balanceQuery.data.native.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 4 })}{" "}
                      {balanceQuery.data.native.symbol ?? activeChainDefinition.native.symbol}
                      {balanceQuery.data.native.valueUsd != null ? ` · ${formatUsd(balanceQuery.data.native.valueUsd)}` : ""}
                    </span>
                  ) : null}
                  {(["USDC", "USDT"] as const).map((sym) => {
                    const token = balanceQuery.data!.tokens.find((t) => t.symbol?.toUpperCase() === sym && (t.valueUsd ?? 0) > 0);
                    return token ? (
                      <span key={sym}>
                        {token.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} {sym}
                      </span>
                    ) : null;
                  })}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5 text-up">
                <span className="h-1.5 w-1.5 rounded-full bg-up" />
                Live
              </span>
              <span className="num text-ink-2">0.75% fee</span>
              <Link href="/settings" className="hover:text-ink">Settings</Link>
              <Link href="/referrals" className="hover:text-ink">Referrals</Link>
            </div>
          </footer>
        </div>
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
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
            className="absolute inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col border-r border-line bg-surface">
            <div className="flex h-[52px] items-center justify-between border-b border-line px-3">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Image src="/clouds-exchange-nobg.png" alt="" width={24} height={24} className="h-6 w-6 object-contain" />
                <span>Clouds.exchange</span>
              </span>
              <Button variant="ghost" size="icon-sm" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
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
                              "flex h-9 items-center gap-2.5 rounded-md px-2 text-[13px]",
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
            <div className="border-t border-line p-3">
              {user ? (
                <Button variant="outline" className="w-full" onClick={() => void signOut()}>
                  Sign out
                </Button>
              ) : (
                <Button className="w-full" onClick={() => router.push("/login")}>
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
          <div className="absolute inset-0 bg-black/65" onClick={() => setBridgeOpen(false)} aria-hidden />
          <div className="relative w-full max-w-[380px] overflow-hidden rounded-xl border border-line bg-[#111216] shadow-2xl">
            <div className="flex h-12 items-center justify-between border-b border-line px-4">
              <h2 className="text-[13px] font-semibold">Exchange</h2>
              <Button variant="ghost" size="icon-sm" onClick={() => setBridgeOpen(false)} aria-label="Close"><X className="h-4 w-4" /></Button>
            </div>
            <div className="px-4 pt-4">
              <div className="grid grid-cols-3 rounded-lg border border-line bg-surface p-1" role="tablist" aria-label="Exchange action">
                {(["convert", "deposit", "buy"] as const).map((tab) => <button key={tab} role="tab" aria-selected={bridgeTab === tab} onClick={() => setBridgeTab(tab)} className={cn("h-8 rounded-md text-[12px] capitalize transition-colors", bridgeTab === tab ? "bg-elevated font-semibold text-ink" : "text-ink-3 hover:text-ink")}>{tab}</button>)}
              </div>
            </div>

            {bridgeTab === "deposit" ? <>
              <div className="space-y-4 px-4 py-4">
                {/* Deposit from */}
                <div className="rounded-lg border border-line bg-surface p-3">
                  <div className="mb-2 text-[10px] font-medium uppercase tracking-wide text-ink-3">Deposit from</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[11px] text-ink-2">Network
                      <select value={depositFromChain} onChange={(event) => setDepositFromChain(event.target.value)} className="h-9 w-full rounded-md border border-line bg-panel px-2.5 text-[12px] font-medium text-ink">
                        {WALLET_CHAINS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1 text-[11px] text-ink-2">Token
                      <select value={depositAsset} onChange={(event) => setDepositAsset(event.target.value)} className="h-9 w-full rounded-md border border-line bg-panel px-2.5 text-[12px] font-medium text-ink">
                        {depositAssets.map((asset) => <option key={asset} value={asset}>{asset}</option>)}
                      </select>
                    </label>
                  </div>
                </div>

                {/* Receive on */}
                <div className="rounded-lg border border-line bg-surface p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] font-medium uppercase tracking-wide text-ink-3">Receive on</span>
                    <span className="flex items-center gap-1 text-[10px] text-ink-3">
                      <ArrowLeftRight className="h-3 w-3" /> same network required
                    </span>
                  </div>
                  <label className="block space-y-1 text-[11px] text-ink-2">Network
                    <select value={depositChain} onChange={(event) => {
                      const next = event.target.value;
                      const nextDefinition = getChain(next);
                      setDepositChain(next);
                      setDepositAsset(nextDefinition?.family === "solana" ? "SOL" : nextDefinition?.native.symbol ?? "");
                    }} className="h-9 w-full rounded-md border border-line bg-panel px-2.5 text-[12px] font-medium text-ink">
                      {receiveChains.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                </div>

                {depositAddress ? <div className="rounded-xl border border-line bg-surface p-4">
                  <div className="mx-auto grid h-44 w-44 place-items-center overflow-hidden rounded-lg bg-white p-2">
                    {depositQr ? <img src={depositQr} alt={`${depositChainDefinition.name} deposit QR code`} className="h-full w-full" /> : <div className="h-full w-full animate-pulse rounded bg-gray-200" />}
                  </div>
                  <div className="mt-3 rounded-lg border border-line bg-panel px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-wide text-ink-3">{depositChainDefinition.name} receiving address</span>
                      <span className={cn("flex items-center gap-1 text-[10px]", depositStatus === "confirmed" ? "text-up" : depositStatus === "detected" ? "text-warn" : "text-ink-3")}><span className={cn("h-1.5 w-1.5 rounded-full", depositStatus === "idle" ? "animate-pulse bg-up" : depositStatus === "detected" ? "animate-pulse bg-warn" : "bg-up")} /> {depositStatus === "confirmed" ? "Deposit confirmed" : depositStatus === "detected" ? "Deposit detected — confirming" : "Monitoring"}</span>
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] leading-relaxed text-ink">{depositAddress}</div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                    <div className="rounded-md border border-line bg-panel px-2.5 py-2"><div className="text-ink-3">Asset</div><div className="mt-0.5 font-medium text-ink">{depositAsset || depositChainDefinition.native.symbol}</div></div>
                    <div className="rounded-md border border-line bg-panel px-2.5 py-2"><div className="text-ink-3">Network</div><div className="mt-0.5 font-medium text-ink">{depositChainDefinition.name}</div></div>
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-ink-3">Send {depositAsset || depositChainDefinition.native.symbol} on {depositChainDefinition.name} to this address. Deposits are detected automatically once the transaction confirms — your balance updates within seconds.</p>
                  <div className="mt-2 text-[10px] leading-relaxed text-warn">Only send assets on {depositChainDefinition.name}. Unsupported deposits may be lost.</div>
                </div> : <div className="rounded-lg border border-line bg-surface p-4 text-center">
                  <p className="text-[12px] text-ink-2">{wallet.connecting === "embedded" ? "Creating your embedded wallets…" : "Your embedded wallet is not ready yet."}</p>
                  <Button size="sm" className="mt-2" onClick={() => void connectBuiltInWallet()} disabled={wallet.connecting !== null}>{wallet.connecting === "embedded" ? "Preparing…" : "Retry setup"}</Button>
                </div>}
                <p className="text-[10px] text-ink-3">{depositChainDefinition.family === "solana" ? "SOL and supported SPL tokens can be deposited directly to this Solana address." : `${depositChainDefinition.name} native coins and supported tokens use the same EVM address.`}</p>
              </div>
              <div className="border-t border-line p-4">
                <Button className="h-9 w-full rounded-full bg-brand text-[12px] font-semibold text-white hover:bg-brand-bright" disabled={!depositAddress} onClick={() => {
                  if (!depositAddress) return;
                  void navigator.clipboard.writeText(depositAddress).then(() => toast.success("Deposit address copied")).catch(() => toast.error("Could not copy the address."));
                }}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy address</Button>
              </div>
            </> : bridgeTab === "convert" ? <div className="space-y-3 px-4 py-8 text-center">
              <p className="text-[13px] font-medium">Convert assets</p>
              <p className="text-[11px] leading-relaxed text-ink-3">Swap between supported tokens in the Trade screen with live quotes and one-click execution.</p>
              <Button variant="outline" size="sm" onClick={() => { setBridgeOpen(false); router.push("/trade"); }}>Open Trade</Button>
            </div> : <div className="px-4 py-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[12px] font-medium text-ink">Buy crypto</p>
                <span className="text-[10px] text-ink-3">via MoonPay</span>
              </div>
              {config.onramp.moonpayApiKey && activeWalletAddress ? (() => {
                const currencyCode = ({ solana: "sol", ethereum: "eth", bsc: "bnb", polygon: "matic", avalanche: "avax", optimism: "eth", arbitrum: "eth", base: "eth", linea: "eth", mantle: "eth", scroll: "eth" } as Record<string, string>)[activeChain] ?? activeChainDefinition.native.symbol.toLowerCase();
                const src = `https://buy.moonpay.com?apiKey=${encodeURIComponent(config.onramp.moonpayApiKey)}&currencyCode=${encodeURIComponent(currencyCode)}&walletAddress=${encodeURIComponent(activeWalletAddress)}&baseCurrencyCode=usd`;
                return (
                  <iframe
                    src={src}
                    title="Buy crypto with MoonPay"
                    className="h-[440px] w-full rounded-lg border border-line bg-white"
                    allow="camera; microphone; payment"
                  />
                );
              })() : (
                <div className="space-y-3 rounded-lg border border-line bg-surface p-4 text-center">
                  <p className="text-[12px] text-ink-2">
                    {activeWalletAddress ? "Card purchases are not configured yet." : "Connect a wallet to buy crypto."}
                  </p>
                  <p className="text-[11px] leading-relaxed text-ink-3">
                    {activeWalletAddress
                      ? "Set NEXT_PUBLIC_MOONPAY_API_KEY (or MOONPAY_API_KEY) to enable card and bank purchases powered by MoonPay. You can also deposit crypto to your Clouds wallet."
                      : "Your embedded wallet is not ready yet."}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setBridgeTab("deposit")}>Back to deposit</Button>
                </div>
              )}
            </div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}
