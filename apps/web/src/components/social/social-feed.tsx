"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageSquarePlus, RefreshCw } from "lucide-react";
import { CHAINS, getChain, getAsset, getTokenOnChain, shortAddress } from "@clouds/core";
import type { CalloutView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { useWallet } from "@/components/wallet/wallet-provider";
import { CalloutCard } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { TokenBalance } from "@/lib/balances";

type Tab = "latest" | "following" | "trending" | "tokens";

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "latest", label: "Latest", hint: "Newest published callouts" },
  { id: "following", label: "Following", hint: "Callouts from traders you follow" },
  { id: "trending", label: "Trending", hint: "Ranked by engagement and performance" },
  { id: "tokens", label: "Tokens", hint: "One most-recent callout per token" },
];

const CHAINS_WITH_MARKET = CHAINS.filter((chain) => chain.marketNetwork !== null);

const DIRECTIONS = [
  { id: "all", label: "All" },
  { id: "bullish", label: "Bullish" },
  { id: "bearish", label: "Bearish" },
  { id: "informational", label: "Info" },
] as const;

interface ComposerState {
  chain: string;
  tokenAddress: string;
  direction: "bullish" | "bearish" | "informational";
  thesis: string;
  entryPrice: string;
  targetPrice: string;
  stopPrice: string;
  horizon: string;
  tags: string;
  visibility: "public" | "followers";
  txHash: string;
}

const emptyComposer: ComposerState = {
  chain: "solana",
  tokenAddress: "",
  direction: "bullish",
  thesis: "",
  entryPrice: "",
  targetPrice: "",
  stopPrice: "",
  horizon: "",
  tags: "",
  visibility: "public",
  txHash: "",
};

export function SocialFeed() {
  const { user } = useSession();
  const wallet = useWallet();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const tokenParam = searchParams.get("token");

  const [tab, setTab] = useState<Tab>("latest");
  const [chain, setChain] = useState("all");
  const [direction, setDirection] = useState<(typeof DIRECTIONS)[number]["id"]>("all");
  const [composerOpen, setComposerOpen] = useState(Boolean(tokenParam));
  const [composer, setComposer] = useState<ComposerState>(emptyComposer);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** Tokens the connected wallet holds on the selected chain, for callout token picker. */
  const [heldTokens, setHeldTokens] = useState<TokenBalance[]>([]);
  const [heldTokensLoading, setHeldTokensLoading] = useState(false);

  useEffect(() => {
    if (!tokenParam) return;
    const [tokenChain, tokenAddress] = tokenParam.split(":");
    if (tokenChain && tokenAddress) {
      setComposer((current) => ({ ...current, chain: tokenChain, tokenAddress }));
      setComposerOpen(true);
    }
  }, [tokenParam]);

  // Fetch held tokens for the selected chain when the composer opens, so the
  // user can pick from tokens they actually own instead of pasting addresses.
  useEffect(() => {
    if (!composerOpen) {
      setHeldTokens([]);
      return;
    }
    const chainDef = getChain(composer.chain);
    if (!chainDef) return;
    const address = chainDef.family === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
    if (!address) return;
    setHeldTokensLoading(true);
    api<{ native: { symbol: string; uiAmount: number } | null; tokens: TokenBalance[] }>(`/api/v1/balances?chain=${composer.chain}&address=${address}`)
      .then((data) => {
        const all = [...(data.tokens ?? []).filter((t) => t.uiAmount > 0)];
        setHeldTokens(all);
      })
      .catch(() => setHeldTokens([]))
      .finally(() => setHeldTokensLoading(false));
  }, [composerOpen, composer.chain, wallet.wallet.solanaAddress, wallet.wallet.evmAddress]);

  const query = useQuery({
    queryKey: ["callouts", tab, chain, direction],
    queryFn: () => {
      const params = new URLSearchParams({ tab, limit: "30" });
      if (chain !== "all") params.set("chain", chain);
      if (direction !== "all") params.set("direction", direction);
      return api<{ callouts: CalloutView[]; requiresAuth?: boolean }>(`/api/v1/social/callouts?${params.toString()}`);
    },
    refetchInterval: 60_000,
  });

  const startCompose = () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent("/social")}`);
      return;
    }
    setSubmitError(null);
    setComposer(emptyComposer);
    setComposerOpen(true);
  };

  const submit = async () => {
    setSubmitError(null);
    if (!user) {
      setSubmitError("Sign in to publish a callout.");
      return;
    }
    if (composer.thesis.trim().length < 20) {
      setSubmitError("Thesis must be at least 20 characters.");
      return;
    }
    const chainDef = getChain(composer.chain);
    if (!chainDef || chainDef.family === "tron") {
      setSubmitError("Callouts are currently supported on Solana and EVM chains.");
      return;
    }
    const family = chainDef.family;
    let walletAddress = family === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
    if (!walletAddress) {
      walletAddress = family === "solana" ? await wallet.connectSolana() : await wallet.connectEvm();
    }
    if (!walletAddress) {
      setSubmitError(`Connect a ${family === "solana" ? "Solana" : "EVM"} wallet holding at least $5 of this token.`);
      return;
    }
    setSubmitting(true);
    try {
      const tokenAddr = composer.tokenAddress.trim();
      const signedMessage = [
        "Clouds.exchange Callout Verification",
        `User: ${user.id}`,
        `Chain: ${composer.chain}`,
        `Token: ${tokenAddr}`,
        `Wallet: ${walletAddress}`,
        `Timestamp: ${Date.now()}`,
      ].join("\n");
      const signature = await wallet.signMessage(family, signedMessage);

      const tags = composer.tags
        .split(",")
        .map((tag) => tag.trim().replace(/^#/, ""))
        .filter(Boolean)
        .slice(0, 6);
      const result = await api<{ callout: CalloutView }>("/api/v1/social/callouts", {
        method: "POST",
        body: JSON.stringify({
          chain: composer.chain,
          tokenAddress: tokenAddr,
          direction: composer.direction,
          entryPrice: composer.entryPrice || undefined,
          targetPrice: composer.targetPrice || undefined,
          stopPrice: composer.stopPrice || undefined,
          horizon: composer.horizon || undefined,
          thesis: composer.thesis.trim(),
          tags: tags.length > 0 ? tags : undefined,
          txHash: composer.txHash.trim() || undefined,
          walletAddress,
          signature,
          signedMessage,
          visibility: composer.visibility,
        }),
      });
      toast.success("Verified callout published", { description: "Holding verified & performance tracked live." });
      setComposerOpen(false);
      setComposer(emptyComposer);
      queryClient.invalidateQueries({ queryKey: ["callouts"] });
      queryClient.invalidateQueries({ queryKey: ["token-callouts"] });
      router.push(`/social/${result.callout.id}`);
    } catch (error) {
      setSubmitError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const list = query.data?.callouts ?? [];
  const requiresAuth = query.data?.requiresAuth;

  const description = useMemo(() => {
    if (tab === "following") return "Callouts from traders you follow, with live performance.";
    if (tab === "trending") return "Ranked by likes, comments, and return since publication.";
    if (tab === "tokens") return "One most-recent callout per token, so a token is not repeated.";
    return "Every public callout, newest first. Returns are computed from live pool prices.";
  }, [tab]);

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-px" role="tablist" aria-label="Callout feed">
            {TABS.map((item) => (
              <button
                key={item.id}
                role="tab"
                aria-selected={tab === item.id}
                title={item.hint}
                onClick={() => setTab(item.id)}
                className={cn(
                  "focus-ring h-7 rounded px-2.5 text-[12px] transition-colors",
                  tab === item.id ? "bg-hover font-medium text-ink" : "text-ink-2 hover:bg-hover/60 hover:text-ink",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="ghost" size="icon-sm" onClick={() => void query.refetch()} aria-label="Refresh callouts">
              <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
            </Button>
            <Button size="sm" className="h-7 gap-1.5 text-[11px]" onClick={startCompose}>
              <MessageSquarePlus className="h-3 w-3" /> New callout
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => setDirection("all")}
              className={cn(
                "focus-ring h-6 rounded border px-2 text-[11px]",
                direction === "all" ? "border-brand/50 bg-brand-dim text-brand-bright" : "border-line text-ink-2 hover:text-ink",
              )}
            >
              All directions
            </button>
            {DIRECTIONS.filter((item) => item.id !== "all").map((item) => (
              <button
                key={item.id}
                onClick={() => setDirection(item.id)}
                className={cn(
                  "focus-ring h-6 rounded border px-2 text-[11px]",
                  direction === item.id
                    ? item.id === "bullish"
                      ? "border-up/40 bg-up/10 text-up"
                      : item.id === "bearish"
                        ? "border-down/40 bg-down/10 text-down"
                        : "border-line bg-elevated text-ink"
                    : "border-line text-ink-2 hover:text-ink",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Select value={chain} onValueChange={setChain}>
            <SelectTrigger className="ml-auto h-7 w-[150px] text-[11px]" aria-label="Filter by chain">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All chains</SelectItem>
              {CHAINS_WITH_MARKET.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <p className="border-b border-line px-3 py-1.5 text-[11px] text-ink-3">{description}</p>

        {query.error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-down/10 px-3 py-2 text-[12px] text-down">
            <span>{errorMessage(query.error)}</span>
            <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : null}

        {query.isLoading ? (
          <div className="space-y-3 p-3">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-32 animate-pulse rounded border border-line bg-elevated" />
            ))}
          </div>
        ) : null}

        {!query.isLoading && requiresAuth ? (
          <div className="px-4 py-10 text-center">
            <p className="text-[13px] font-medium">Sign in to see callouts from traders you follow</p>
            <p className="mt-1 text-[12px] text-ink-3">Following is per-account and private to you.</p>
            <Button asChild size="sm" className="mt-3"><Link href="/login?next=/social">Sign in</Link></Button>
          </div>
        ) : null}

        {!query.isLoading && !requiresAuth && list.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-[13px] font-medium">No callouts match these filters</p>
            <p className="mt-1 text-[12px] text-ink-3">
              {tab === "following"
                ? "Follow a trader from any callout, or switch to Latest."
                : "Publish the first one, or clear the direction and chain filters."}
            </p>
            <div className="mt-3 flex justify-center gap-2">
              <Button variant="outline" size="sm" onClick={() => { setDirection("all"); setChain("all"); }}>Clear filters</Button>
              <Button size="sm" onClick={startCompose}>Write a callout</Button>
            </div>
          </div>
        ) : null}

        {!requiresAuth
          ? list.map((callout) => (
              <CalloutCard
                key={callout.id}
                callout={callout}
                onChanged={() => void queryClient.invalidateQueries({ queryKey: ["callouts"] })}
              />
            ))
          : null}
      </div>

      <Dialog open={composerOpen} onOpenChange={setComposerOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-[620px]">
          <DialogHeader>
            <DialogTitle>Publish a callout</DialogTitle>
            <DialogDescription>
              A callout needs a live DEX pool. Entry is recorded from the pool price unless you supply one. Performance
              is tracked against the live price and never back-filled.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="callout-chain">Chain</Label>
                <Select value={composer.chain} onValueChange={(value) => setComposer((c) => ({ ...c, chain: value }))}>
                  <SelectTrigger id="callout-chain"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CHAINS_WITH_MARKET.map((item) => (
                      <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="callout-direction">Direction</Label>
                <Select
                  value={composer.direction}
                  onValueChange={(value) => setComposer((c) => ({ ...c, direction: value as ComposerState["direction"] }))}
                >
                  <SelectTrigger id="callout-direction"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bullish">Bullish</SelectItem>
                    <SelectItem value="bearish">Bearish</SelectItem>
                    <SelectItem value="informational">Informational</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="callout-token">Token</Label>
              {heldTokens.length > 0 ? (
                <div className="grid gap-1">
                  <p className="text-[10px] text-ink-3">Select a token you hold</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {heldTokens.map((t) => {
                      const asset = getAsset(t.symbol ?? "");
                      const chainDef = getChain(t.chain);
                      const imageUrl = asset?.imageUrl ?? t.imageUrl ?? null;
                      return (
                        <button
                          key={`${t.chain}:${t.mint}`}
                          type="button"
                          onClick={() => {
                            setComposer((c) => ({
                              ...c,
                              chain: t.chain,
                              tokenAddress: t.mint,
                            }));
                            if (chainDef?.family === "evm") setChain(t.chain);
                          }}
                          className={cn(
                            "flex flex-col items-center gap-1 px-2 py-2 rounded-lg border transition-colors",
                            composer.tokenAddress === t.mint && composer.chain === t.chain
                              ? "border-brand bg-brand/10"
                              : "border-line hover:border-white/[0.1]",
                          )}
                        >
                          {imageUrl ? (
                            <img src={imageUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
                          ) : (
                            <div className="h-8 w-8 rounded-full bg-elevated flex items-center justify-center">
                              <span className="text-[10px] font-medium text-ink-2">{t.symbol?.slice(0, 2) ?? "?"}</span>
                            </div>
                          )}
                          <span className="text-[10px] font-medium text-ink">{t.symbol ?? shortAddress(t.mint, 4, 4)}</span>
                          <span className="text-[9px] text-ink-3">{t.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="border-t border-white/[0.05] pt-1.5">
                    <Label htmlFor="callout-token-manual">Or enter contract address</Label>
                    <Input
                      id="callout-token-manual"
                      value={composer.tokenAddress}
                      onChange={(event) => setComposer((c) => ({ ...c, tokenAddress: event.target.value }))}
                      placeholder={composer.chain === "solana" ? "So11111111111111111111111111111111111111112" : "0x…"}
                      className="num"
                    />
                    <p className="text-[10px] text-ink-3">
                      The address is validated for {getChain(composer.chain)?.name ?? composer.chain} and must resolve to a live pool.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {heldTokensLoading ? (
                    <div className="flex items-center gap-2 text-[11px] text-ink-3">Loading your tokens…</div>
                  ) : (
                    <Input
                      id="callout-token"
                      value={composer.tokenAddress}
                      onChange={(event) => setComposer((c) => ({ ...c, tokenAddress: event.target.value }))}
                      placeholder={composer.chain === "solana" ? "So11111111111111111111111111111111111111112" : "0x…"}
                      className="num"
                    />
                  )}
                  <p className="text-[10px] text-ink-3">
                    The address is validated for {getChain(composer.chain)?.name ?? composer.chain} and must resolve to a live pool.
                  </p>
                </>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="callout-thesis">Thesis</Label>
              <Textarea
                id="callout-thesis"
                value={composer.thesis}
                onChange={(event) => setComposer((c) => ({ ...c, thesis: event.target.value }))}
                placeholder="What is the setup, the catalyst, and what invalidates it?"
                rows={4}
                maxLength={2000}
              />
              <div className="text-right text-[10px] text-ink-3">{composer.thesis.length}/2000 · minimum 20</div>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="callout-entry">Entry (USD)</Label>
                <Input id="callout-entry" value={composer.entryPrice} onChange={(event) => setComposer((c) => ({ ...c, entryPrice: event.target.value }))} inputMode="decimal" placeholder="Live price" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="callout-target">Target (USD)</Label>
                <Input id="callout-target" value={composer.targetPrice} onChange={(event) => setComposer((c) => ({ ...c, targetPrice: event.target.value }))} inputMode="decimal" placeholder="Optional" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="callout-stop">Stop (USD)</Label>
                <Input id="callout-stop" value={composer.stopPrice} onChange={(event) => setComposer((c) => ({ ...c, stopPrice: event.target.value }))} inputMode="decimal" placeholder="Optional" />
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="callout-horizon">Horizon</Label>
                <Select value={composer.horizon || "none"} onValueChange={(value) => setComposer((c) => ({ ...c, horizon: value === "none" ? "" : value }))}>
                  <SelectTrigger id="callout-horizon"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not specified</SelectItem>
                    <SelectItem value="intraday">Intraday</SelectItem>
                    <SelectItem value="days">Days</SelectItem>
                    <SelectItem value="weeks">Weeks</SelectItem>
                    <SelectItem value="months">Months</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="callout-visibility">Visibility</Label>
                <Select value={composer.visibility} onValueChange={(value) => setComposer((c) => ({ ...c, visibility: value as ComposerState["visibility"] }))}>
                  <SelectTrigger id="callout-visibility"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="public">Public</SelectItem>
                    <SelectItem value="followers">Followers only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="callout-tags">Tags</Label>
              <Input id="callout-tags" value={composer.tags} onChange={(event) => setComposer((c) => ({ ...c, tags: event.target.value }))} placeholder="momentum, solana, liquidity" />
              <p className="text-[10px] text-ink-3">Comma separated, up to 6.</p>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="callout-tx">Transaction hash (optional)</Label>
              <Input id="callout-tx" value={composer.txHash} onChange={(event) => setComposer((c) => ({ ...c, txHash: event.target.value }))} placeholder="Attach a trade for reported verification" className="num" />
              <p className="text-[10px] text-ink-3">
                A supplied hash is labelled “reported” until an indexer matches it. With no hash the callout is an idea.
              </p>
            </div>

            {submitError ? (
              <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{submitError}</p>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setComposerOpen(false)}>Cancel</Button>
            <Button onClick={() => void submit()} disabled={submitting || composer.thesis.trim().length < 20 || composer.tokenAddress.trim().length < 20}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Publish callout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
