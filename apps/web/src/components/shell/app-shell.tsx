"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  ChevronDown,
  Compass,
  Copy,
  Gift,
  LineChart,
  LogOut,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PieChart,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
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
import { SearchDialog } from "./search-dialog";
import { NotificationsMenu } from "./notifications-menu";

const NAV = [
  {
    label: "Market",
    items: [
      { href: "/", label: "Pulse", icon: Activity },
      { href: "/discover", label: "Discover", icon: Compass },
      { href: "/trade", label: "Trade", icon: LineChart },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { href: "/smart-money", label: "Smart Money", icon: Users },
      { href: "/copy-trading", label: "Copy Trading", icon: Copy },
      { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
      { href: "/intelligence", label: "Intelligence", icon: Sparkles },
    ],
  },
  {
    label: "Social",
    items: [
      { href: "/social", label: "Social", icon: MessageSquare },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/portfolio", label: "Portfolio", icon: PieChart },
      { href: "/wallets", label: "Wallets", icon: Wallet },
      { href: "/referrals", label: "Referrals", icon: Gift },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_NAV = [
  { href: "/", label: "Pulse", icon: Activity },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/social", label: "Social", icon: MessageSquare },
  { href: "/portfolio", label: "Portfolio", icon: PieChart },
  { href: "/wallets", label: "Wallets", icon: Wallet },
];

const DESKTOP_NAV = [
  { href: "/discover", label: "Discover" },
  { href: "/", label: "Pulse" },
  { href: "/smart-money", label: "Trackers" },
  { href: "/trade", label: "Trade" },
  { href: "/social", label: "Callouts" },
  { href: "/portfolio", label: "Portfolio" },
];

const WALLET_CHAINS = CHAINS.filter(
  (chain) => chain.status !== "coming_soon" && chain.capabilities.includes("native_balance"),
);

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
  const [activeChain, setActiveChain] = useState("solana");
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
  const walletLabel = activeWalletAddress ? shortAddress(activeWalletAddress, 4, 4) : null;
  const balanceQuery = useQuery({
    queryKey: ["header-balance", activeChain, activeWalletAddress],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${activeChain}&address=${activeWalletAddress}`),
    enabled: Boolean(activeWalletAddress),
    refetchInterval: 30_000,
    retry: false,
  });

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

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-100 focus:rounded-md focus:bg-elevated focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>

      <div className="mx-auto flex w-full max-w-[1800px]">
        <aside className="sticky top-0 hidden h-dvh w-[208px] shrink-0 flex-col border-r border-line bg-surface lg:flex xl:hidden">
          <Link href="/" className="flex h-[52px] shrink-0 items-center border-b border-line px-4">
            <Image src="/clouds-exchange-mark.png" alt="" width={34} height={24} className="mr-2 h-7 w-9 object-contain" />
            <span className="text-[14px] font-semibold tracking-tight text-ink">Clouds<span className="text-ink-3">.exchange</span></span>
          </Link>

          <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-3" aria-label="Primary">
            {visibleNav.map((group) => (
              <div key={group.label}>
                <div className="rail-label px-2 pb-1.5">{group.label}</div>
                <ul className="space-y-px">
                  {group.items.map((item) => {
                    const active = isActive(pathname, item.href);
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className={cn(
                            "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
                            active
                              ? "bg-hover font-medium text-ink"
                              : "text-ink-2 hover:bg-hover/60 hover:text-ink",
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
            <Link href="/" className="flex shrink-0 items-center lg:hidden xl:flex" aria-label="Clouds Exchange home">
              <Image src="/clouds-exchange-mark.png" alt="" width={32} height={22} className="mr-1.5 h-6 w-8 object-contain" />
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
                  <button className={cn("flex items-center gap-1 rounded px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-hover hover:text-ink", isActive(pathname, "/intelligence") || isActive(pathname, "/copy-trading") || isActive(pathname, "/leaderboard") ? "text-brand-bright" : "")}>
                    <MoreHorizontal className="h-3.5 w-3.5" /> More
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-48">
                  <DropdownMenuItem onSelect={() => router.push("/copy-trading")}>Copy trading</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/leaderboard")}>Leaderboard</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/intelligence")}>Intelligence</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => router.push("/wallets")}>Wallets</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/referrals")}>Rewards &amp; referrals</DropdownMenuItem>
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
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="focus-ring flex h-8 items-center gap-1.5 rounded-md border border-brand/40 bg-brand-dim px-2.5 text-[12px] font-medium text-ink transition-colors hover:border-brand">
                      <Wallet className="h-3.5 w-3.5 text-brand-bright" />
                      <span className="num">{balanceQuery.data?.native ? `${Number(balanceQuery.data.native.uiAmount.toFixed(4))} ${balanceQuery.data.native.symbol ?? activeChainDefinition.native.symbol}` : walletLabel}</span>
                      <ChevronDown className="h-3 w-3 text-ink-3" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-[min(75vh,560px)] w-80 overflow-y-auto">
                    <DropdownMenuLabel className="flex items-center justify-between gap-2">
                      <span className="text-xs font-normal text-ink-3">{activeChainDefinition.name} wallet</span>
                      {balanceQuery.data?.totalUsd != null ? <span className="num text-ink">{formatUsd(balanceQuery.data.totalUsd)}</span> : null}
                    </DropdownMenuLabel>
                    {activeWalletAddress ? <div className="px-2 pb-2 text-[10px] text-ink-3">{shortAddress(activeWalletAddress, 8, 8)}</div> : null}
                    {balanceQuery.isFetching && !balanceQuery.data ? <div className="px-2 py-2 text-xs text-ink-3">Loading on-chain balances…</div> : null}
                    {balanceQuery.data?.native ? (
                      <div className="flex items-center justify-between px-2 py-1.5 text-xs">
                        <span className="flex items-center gap-2"><ChainIcon chain={activeChain} size={18} /><span>{balanceQuery.data.native.symbol ?? activeChainDefinition.native.symbol}</span></span>
                        <span className="num text-ink">{balanceQuery.data.native.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 6 })} <span className="text-ink-3">{balanceQuery.data.native.valueUsd != null ? `· ${formatUsd(balanceQuery.data.native.valueUsd)}` : ""}</span></span>
                      </div>
                    ) : null}
                    {balanceQuery.data?.tokens.slice(0, 8).map((token) => (
                      <div key={`${token.chain}:${token.mint}`} className="flex items-center justify-between gap-3 px-2 py-1.5 text-xs">
                        <span className="flex min-w-0 items-center gap-2"><TokenAvatar symbol={token.symbol} imageUrl={token.imageUrl} chain={token.chain} size={20} /><span className="truncate">{token.symbol ?? shortAddress(token.mint, 4, 4)}</span></span>
                        <span className="num shrink-0 text-ink">{token.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 5 })}{token.valueUsd != null ? <span className="text-ink-3"> · {formatUsd(token.valueUsd)}</span> : null}</span>
                      </div>
                    ))}
                    {balanceQuery.data?.warning ? <div className="px-2 py-1 text-[10px] leading-relaxed text-warn">{balanceQuery.data.warning}</div> : null}
                    {balanceQuery.isError ? <div className="px-2 py-2 text-xs text-warn">Balance lookup failed. Try again from Wallets.</div> : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[10px] font-normal text-ink-3">Other connected addresses</DropdownMenuLabel>
                    {wallet.wallet.solanaAddress ? (
                      <div className="px-2 py-1.5 text-xs">
                        <div className="text-ink-3">Solana</div>
                        <div className="num break-all text-ink">{wallet.wallet.solanaAddress}</div>
                      </div>
                    ) : null}
                    {wallet.wallet.evmAddress ? (
                      <div className="px-2 py-1.5 text-xs">
                        <div className="text-ink-3">EVM</div>
                        <div className="num break-all text-ink">{wallet.wallet.evmAddress}</div>
                      </div>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setBridgeOpen(true)}>Deposit &amp; manage</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push("/wallets")}>All wallets &amp; tokens</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void wallet.disconnect()}>Disconnect all</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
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

          <main id="main" className="min-w-0 flex-1 px-3 pb-20 pt-3 sm:px-4 sm:pb-8 sm:pt-4">
            {children}
          </main>

          <footer className="sticky bottom-0 z-30 hidden h-8 items-center justify-between border-t border-line bg-surface px-3 text-[11px] text-ink-3 sm:flex">
            <div className="flex items-center gap-3">
              <Link href="/" className={cn("hover:text-ink", pathname === "/" && "font-medium text-ink")}>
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
            </div>
            <div className="flex items-center gap-3">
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
                <Image src="/clouds-exchange-mark.png" alt="" width={28} height={20} className="h-6 w-8 object-contain" />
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

      {bridgeOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <div className="absolute inset-0 bg-black/65" onClick={() => setBridgeOpen(false)} aria-hidden />
          <div className="relative w-full max-w-[440px] rounded-lg border border-line bg-panel p-4 shadow-2xl">
            <div className="mb-1 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[15px] font-semibold">Wallets &amp; Deposit</h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-3">
                  Create a Privy wallet to receive funds and approve trades. You can still choose an external wallet below.
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setBridgeOpen(false)} aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </div>
            {wallet.wallet.solanaAddress || wallet.wallet.evmAddress ? (
              <div className="mt-3 space-y-2 rounded-md border border-line bg-surface p-2.5 text-xs">
                <div className="text-[10px] font-medium uppercase tracking-wide text-ink-3">Deposit addresses</div>
                {wallet.wallet.solanaAddress ? (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-ink-3">Solana</div>
                      <div className="num truncate font-mono text-[11px] text-ink">{wallet.wallet.solanaAddress}</div>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void navigator.clipboard.writeText(wallet.wallet.solanaAddress!)}
                    >
                      Copy
                    </Button>
                  </div>
                ) : null}
                {wallet.wallet.evmAddress ? (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-ink-3">EVM (ETH, Base, ARB, BSC, Polygon, OP)</div>
                      <div className="num truncate font-mono text-[11px] text-ink">{wallet.wallet.evmAddress}</div>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void navigator.clipboard.writeText(wallet.wallet.evmAddress!)}
                    >
                      Copy
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="mt-4 space-y-2">
              {config.wallets.privyAppId ? (
                <button
                  onClick={() => void connectBuiltInWallet()}
                  className="surface-hover flex w-full items-center justify-between rounded-md border border-brand/50 bg-brand-dim px-3 py-3 text-left disabled:cursor-wait disabled:opacity-70"
                  disabled={wallet.connecting !== null}
                >
                  <span>
                    <span className="block text-sm font-medium">Clouds built-in wallet</span>
                    <span className="block text-xs text-ink-3">Create or connect your Solana and EVM wallets with Privy</span>
                  </span>
                  <Badge variant="outline" className="border-brand/40 text-[10px] text-brand-bright">
                    {wallet.connecting === "embedded"
                      ? "Connecting…"
                      : wallet.wallet.provider === "embedded" && (wallet.wallet.solanaAddress || wallet.wallet.evmAddress)
                        ? "Connected"
                        : "Default"}
                  </Badge>
                </button>
              ) : null}
              <details className="group rounded-md border border-line bg-surface">
                <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-sm text-ink-2">
                  <span>Other wallets</span>
                  <ChevronDown className="h-3.5 w-3.5 text-ink-3 transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-2 border-t border-line p-2">
                  <button
                    onClick={() => void connect("solana")}
                    className="surface-hover flex w-full items-center justify-between rounded-md border border-line bg-panel px-3 py-2.5 text-left"
                  >
                    <span>
                      <span className="block text-sm font-medium">External Solana wallet</span>
                      <span className="block text-xs text-ink-3">Phantom or another injected Solana wallet</span>
                    </span>
                    <Badge variant="outline" className="text-[10px]">Connect</Badge>
                  </button>
                  <button
                    onClick={() => void connect("evm")}
                    className="surface-hover flex w-full items-center justify-between rounded-md border border-line bg-panel px-3 py-2.5 text-left"
                  >
                    <span>
                      <span className="block text-sm font-medium">External EVM wallet</span>
                      <span className="block text-xs text-ink-3">MetaMask, Rabby, or another injected wallet</span>
                    </span>
                    <Badge variant="outline" className="text-[10px]">Connect</Badge>
                  </button>
                </div>
              </details>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-3">
              {config.trading.solana.execution
                ? "Solana execution enabled."
                : "Solana execution is disabled until SOLANA_FEE_ACCOUNT is configured."}{" "}
              {config.trading.evm.execution
                ? "EVM execution enabled."
                : "EVM execution is disabled until ZEROEX_API_KEY and EVM_FEE_RECIPIENT are configured."}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
