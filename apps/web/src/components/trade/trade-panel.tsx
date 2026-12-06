"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownUp, Check, Loader2, Star, Wallet } from "lucide-react";
import { formatUnits, parseUnits } from "@clouds/core";
import { formatUnits as formatViemUnits } from "viem";
import type { QuoteView, PreparedSwap, TokenDetailView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const SLIPPAGE_PRESETS = [50, 100, 200];

function usd(value: number | null | undefined, digits = 2) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function formatAmount(value: string, decimals: number | null): string {
  if (decimals == null) return value;
  try {
    return formatUnits(BigInt(value), decimals);
  } catch {
    return value;
  }
}

async function waitForEvmReceipt(hash: string, timeoutMs = 120_000): Promise<void> {
  const provider = window.ethereum;
  if (!provider) throw new Error("EVM wallet is not available.");
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const receipt = (await provider.request({
      method: "eth_getTransactionReceipt",
      params: [hash],
    })) as { status?: string } | null;
    if (receipt) {
      if (receipt.status === "0x0") throw new Error("The approval transaction reverted on-chain.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  throw new Error("The approval did not confirm in time. Check the wallet before retrying.");
}

export function TradePanel({ detail }: { detail: TokenDetailView }) {
  const { user } = useSession();
  const wallet = useWallet();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialAmount = searchParams.get("amount");
  const queryClient = useQueryClient();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState(
    initialAmount && Number(initialAmount) > 0 ? initialAmount : "0.1",
  );
  const [slippageBps, setSlippageBps] = useState(100);
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [prepared, setPrepared] = useState<PreparedSwap | null>(null);
  const [lastSignature, setLastSignature] = useState<string | null>(null);
  const [limitOpen, setLimitOpen] = useState(false);
  const [limitType, setLimitType] = useState("limit_buy");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [orderAmount, setOrderAmount] = useState("");

  const isSolana = detail.chain.family === "solana";
  const nativeMint = detail.chain.native.address;
  const tokenMint = detail.token.address;
  const walletAddress = isSolana ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
  const inputMint = side === "buy" ? nativeMint : tokenMint;
  const outputMint = side === "buy" ? tokenMint : nativeMint;
  const inputDecimals = side === "buy" ? detail.chain.native.decimals : detail.token.decimals;
  const outputDecimals = side === "buy" ? detail.token.decimals : detail.chain.native.decimals;

  const quoteMutation = useMutation({
    mutationFn: async () => {
      const value = amount.trim();
      if (!value || Number(value) <= 0) throw new Error("Enter an amount greater than zero.");
      return api<{ quote: QuoteView }>("/api/v1/trading/quote", {
        method: "POST",
        body: JSON.stringify({
          chain: detail.chain.id,
          inputMint,
          outputMint,
          amount: value,
          side,
          slippageBps,
          walletAddress: walletAddress ?? null,
        }),
      });
    },
    onSuccess: (data) => {
      setQuote(data.quote);
      setPrepared(null);
      setLastSignature(null);
    },
  });

  const executeMutation = useMutation({
    mutationFn: async () => {
      if (!quote) throw new Error("Request a quote first.");
      if (!walletAddress) throw new Error("Connect a wallet for this chain.");
      const preparedResult = await api<{ prepared: PreparedSwap }>("/api/v1/trading/prepare", {
        method: "POST",
        body: JSON.stringify({ quoteId: quote.id, walletAddress }),
      });
      setPrepared(preparedResult.prepared);

      let txHash: string;
      if (preparedResult.prepared.kind === "solana") {
        if (!preparedResult.prepared.transactionBase64) throw new Error("The swap transaction was not returned.");
        txHash = await wallet.signAndSendSolana(preparedResult.prepared.transactionBase64);
      } else {
        const tx = preparedResult.prepared.transaction;
        if (!tx) throw new Error("The swap transaction was not returned.");
        if (preparedResult.prepared.approval) {
          const approvalHash = await wallet.sendEvmTransaction(preparedResult.prepared.approval);
          toast.message("Approval submitted", { description: "Waiting for the exact allowance to confirm." });
          await waitForEvmReceipt(approvalHash);
        }
        txHash = await wallet.sendEvmTransaction(tx);
      }
      setLastSignature(txHash);

      const confirmed = await api<{
        trade: { id: string; status: string };
        fee: { feeUsdCents: string } | null;
        confirmation: { status: string; error: string | null };
        note: string | null;
      }>("/api/v1/trading/confirm", {
        method: "POST",
        body: JSON.stringify({ quoteId: quote.id, txHash, walletAddress }),
      });
      return { ...confirmed, txHash };
    },
    onSuccess: (data) => {
      if (data.confirmation.status === "confirmed") {
        toast.success("Swap confirmed on-chain", {
          description: `Fee recorded: ${usd(Number(data.fee?.feeUsdCents ?? 0) / 100)}`,
        });
      } else if (data.confirmation.status === "failed") {
        toast.error("Swap failed on-chain", { description: data.confirmation.error ?? undefined });
      } else {
        toast.message("Transaction submitted", { description: data.note ?? "Waiting for confirmation." });
      }
      setQuote(null);
      queryClient.invalidateQueries({ queryKey: ["portfolio"] });
      queryClient.invalidateQueries({ queryKey: ["callouts"] });
    },
    onError: (error) => {
      toast.error("Swap was not completed", { description: errorMessage(error) });
    },
  });

  const watchlistQuery = useQuery({
    queryKey: ["watchlist"],
    queryFn: () =>
      api<{ watches: { id: string; chain: string; tokenAddress: string }[] }>("/api/v1/watchlist"),
    enabled: Boolean(user?.id),
    staleTime: 30_000,
  });
  const watched = (watchlistQuery.data?.watches ?? []).some(
    (w) =>
      w.chain === detail.chain.id &&
      w.tokenAddress.toLowerCase() === detail.token.address.toLowerCase(),
  );

  const watch = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/trade/${detail.chain.id}/${detail.token.address}`)}`);
      return;
    }
    try {
      if (watched) {
        await api(
          `/api/v1/watchlist?chain=${encodeURIComponent(detail.chain.id)}&tokenAddress=${encodeURIComponent(detail.token.address)}`,
          { method: "DELETE" },
        );
        toast.success("Removed from watchlist");
      } else {
        await api("/api/v1/watchlist", {
          method: "POST",
          body: JSON.stringify({
            chain: detail.chain.id,
            tokenAddress: detail.token.address,
            symbol: detail.token.symbol,
            name: detail.token.name,
          }),
        });
        toast.success("Added to watchlist");
      }
      void queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      void queryClient.invalidateQueries({ queryKey: ["watchlist-keys"] });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const createLimitOrder = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/trade/${detail.chain.id}/${detail.token.address}`)}`);
      return;
    }
    if (!walletAddress) {
      toast.error("Connect a wallet first.");
      return;
    }
    try {
      await api("/api/v1/orders", {
        method: "POST",
        body: JSON.stringify({
          chain: detail.chain.id,
          tokenAddress: detail.token.address,
          side: limitType === "limit_buy" ? "buy" : "sell",
          type: limitType,
          triggerPriceUsd: Number(triggerPrice || detail.token.priceUsd || 0),
          amount: orderAmount,
          amountKind: "usd",
          slippageBps,
          walletAddress,
        }),
      });
      toast.success("Order created", {
        description: "Execution requires the automation worker. The order will not fill from a browser timer.",
      });
      setLimitOpen(false);
      setOrderAmount("");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const needsAuth = !user;
  const needsWallet = !walletAddress;
  const canQuote = !needsAuth && amount.trim().length > 0;
  const executionBlocked = quote ? !quote.executionEnabled : false;

  const priceImpact = quote?.priceImpactPct ?? null;
  const highImpact = priceImpact != null && priceImpact >= 5;

  const balanceQuery = useQuery({
    queryKey: ["balance", detail.chain.id, walletAddress],
    queryFn: () =>
      api<{
        native: { uiAmount: number; symbol: string | null } | null;
        tokens: { mint: string; uiAmount: number; symbol: string | null }[];
        warning: string | null;
      }>(`/api/v1/balances?chain=${detail.chain.id}&address=${walletAddress}`),
    enabled: Boolean(walletAddress),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const sellBalance = useMemo(() => {
    if (!balanceQuery.data) return null;
    if (side === "buy") return balanceQuery.data.native?.uiAmount ?? null;
    const token = balanceQuery.data.tokens.find(
      (item) => item.mint.toLowerCase() === detail.token.address.toLowerCase(),
    );
    return token?.uiAmount ?? 0;
  }, [balanceQuery.data, side, detail.token.address]);

  const balanceLabel = useMemo(() => {
    if (!walletAddress) return null;
    if (balanceQuery.isLoading) return "loading balance…";
    if (balanceQuery.error) return "balance unavailable";
    if (sellBalance == null) return null;
    return `${sellBalance.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${side === "buy" ? detail.chain.native.symbol : detail.token.symbol}`;
  }, [walletAddress, balanceQuery.isLoading, balanceQuery.error, sellBalance, side, detail]);

  const receiveLabel = useMemo(() => {
    if (!quote) return "—";
    const symbol = side === "buy" ? detail.token.symbol : detail.chain.native.symbol;
    return `${quote.outputHuman ?? formatAmount(quote.outputAmount, outputDecimals)} ${symbol}`;
  }, [quote, side, detail, outputDecimals]);

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="grid grid-cols-2 border-b border-line">
          {(["buy", "sell"] as const).map((item) => (
            <button
              key={item}
              onClick={() => {
                setSide(item);
                setQuote(null);
                setAmount(item === "buy" ? "0.1" : "1000");
              }}
              className={cn(
                "focus-ring h-10 text-[13px] font-medium transition-colors",
                side === item
                  ? item === "buy"
                    ? "border-b-2 border-up bg-up/5 text-up"
                    : "border-b-2 border-down bg-down/5 text-down"
                  : "text-ink-3 hover:text-ink-2",
              )}
              aria-pressed={side === item}
            >
              {item === "buy" ? "Buy" : "Sell"} {detail.token.symbol}
            </button>
          ))}
        </div>

        <div className="space-y-3 p-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="trade-amount" className="text-[11px] text-ink-3">
                {side === "buy" ? `Amount in ${detail.chain.native.symbol}` : `Amount in ${detail.token.symbol}`}
              </Label>
              <span className="text-[10px] text-ink-3">
                {balanceLabel
                  ? `Balance: ${balanceLabel}`
                  : `Wallet: ${walletAddress ? `${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}` : "not connected"}`}
              </span>
            </div>
            <div className="relative">
              <Input
                id="trade-amount"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value.replace(/[^0-9.]/g, ""));
                  setQuote(null);
                }}
                inputMode="decimal"
                placeholder="0.0"
                className="h-11 pr-16 text-[16px] num"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-ink-3">
                {side === "buy" ? detail.chain.native.symbol : detail.token.symbol}
              </span>
            </div>
            {side === "sell" && detail.token.decimals != null ? (
              <div className="flex gap-1">
                {[25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    disabled={sellBalance == null || sellBalance <= 0}
                    onClick={() => {
                      if (sellBalance == null) return;
                      setAmount(String((sellBalance * pct) / 100));
                      setQuote(null);
                    }}
                    className="h-6 flex-1 rounded border border-line text-[10px] text-ink-3 hover:border-line-strong hover:text-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                    title={
                      sellBalance == null
                        ? "Connect a wallet to load this token balance."
                        : "Set the sell amount from your current balance."
                    }
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex gap-1">
                {[0.05, 0.1, 0.25, 0.5, 1, 2].map((value) => (
                  <button
                    key={value}
                    onClick={() => {
                      setAmount(String(value));
                      setQuote(null);
                    }}
                    className="h-6 flex-1 rounded border border-line text-[10px] text-ink-3 hover:border-line-strong hover:text-ink-2"
                  >
                    {value}
                  </button>
                ))}
                <button
                  disabled={sellBalance == null || sellBalance <= 0}
                  onClick={() => {
                    // sellBalance holds the native balance on the buy side.
                    if (sellBalance == null) return;
                    setAmount(String(Math.max(0, sellBalance - 0.01)));
                    setQuote(null);
                  }}
                  className="h-6 flex-1 rounded border border-line text-[10px] font-medium text-ink-3 hover:border-line-strong hover:text-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                  title={
                    sellBalance == null
                      ? "Connect a wallet to load your native balance."
                      : `Spend up to ${sellBalance.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${detail.chain.native.symbol} (reserves 0.01 for fees)`
                  }
                >
                  MAX
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-[11px] text-ink-3">Slippage</Label>
            <div className="flex gap-1">
              {SLIPPAGE_PRESETS.map((bps) => (
                <button
                  key={bps}
                  onClick={() => {
                    setSlippageBps(bps);
                    setQuote(null);
                  }}
                  className={cn(
                    "h-6 rounded border px-2 text-[10px]",
                    slippageBps === bps ? "border-brand/50 bg-brand-dim text-brand-bright" : "border-line text-ink-3",
                  )}
                >
                  {bps / 100}%
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={5000}
                value={slippageBps / 100}
                onChange={(event) => {
                  const pct = Math.max(0.01, Math.min(50, Number(event.target.value) || 0.5));
                  setSlippageBps(Math.round(pct * 100));
                  setQuote(null);
                }}
                className="h-6 w-14 rounded border border-line bg-transparent px-1.5 text-[10px] num"
                aria-label="Custom slippage percent"
              />
            </div>
          </div>

          {needsAuth ? (
            <div className="rounded-md border border-line bg-surface p-2.5 text-[11px] text-ink-2">
              Sign in to request executable quotes.
              <Button asChild size="sm" className="mt-2 h-7 w-full text-[11px]">
                <Link href={`/login?next=${encodeURIComponent(`/trade/${detail.chain.id}/${detail.token.address}`)}`}>
                  Sign in to trade
                </Link>
              </Button>
            </div>
          ) : needsWallet ? (
            <div className="rounded-md border border-line bg-surface p-2.5 text-[11px] text-ink-2">
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <Wallet className="h-3.5 w-3.5" /> Connect a {isSolana ? "Solana" : "EVM"} wallet
              </div>
              <p className="mt-1 text-ink-3">Clouds never holds keys. Quotes work before connecting; signing requires a wallet.</p>
              <Button
                size="sm"
                className="mt-2 h-7 w-full text-[11px]"
                onClick={() => void (isSolana ? wallet.connectSolana() : wallet.connectEvm())}
              >
                Connect {isSolana ? "Phantom / Solana" : "EIP-1193 wallet"}
              </Button>
            </div>
          ) : null}

          {!quote ? (
            <Button
              className="h-10 w-full"
              disabled={!canQuote || quoteMutation.isPending}
              onClick={() => quoteMutation.mutate()}
            >
              {quoteMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {quoteMutation.isPending ? "Requesting quote…" : `Review ${side}`}
            </Button>
          ) : (
            <Button
              className={cn("h-10 w-full font-medium", side === "buy" ? "bg-up text-[#031208] hover:bg-up/90" : "bg-down text-white hover:bg-down/90")}
              disabled={executeMutation.isPending || executionBlocked}
              onClick={() => executeMutation.mutate()}
            >
              {executeMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {executeMutation.isPending
                ? "Awaiting wallet…"
                : executionBlocked
                  ? "Execution unavailable"
                  : `Sign & ${side} with ${isSolana ? "Phantom" : "wallet"}`}
            </Button>
          )}

          {quoteMutation.error ? (
            <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">
              {errorMessage(quoteMutation.error)}
            </p>
          ) : null}

          {quote && !quote.executionEnabled ? (
            <p className="flex items-start gap-1.5 rounded border border-warn/30 bg-warn/10 px-2 py-1.5 text-[11px] leading-relaxed text-warn">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {quote.executionBlockReason ?? "Execution is disabled for this route."}
            </p>
          ) : null}

          {quote ? (
            <div className="space-y-1 border-t border-line pt-2 text-[11px]">
              <Row label="You pay" value={`${quote.inputHuman} ${quote.inputSymbol ?? (side === "buy" ? detail.chain.native.symbol : detail.token.symbol)}`} />
              <Row label="You receive (est.)" value={receiveLabel} />
              <Row label="Minimum received" value={`${formatAmount(quote.minOutputAmount, outputDecimals)} ${side === "buy" ? detail.token.symbol : detail.chain.native.symbol}`} />
              {(() => {
                const integratorFee = quote.fees?.integratorFee;
                let feeBigInt = 0n;
                if (integratorFee) {
                  try {
                    feeBigInt = BigInt(integratorFee.amount);
                  } catch {
                    feeBigInt = 0n;
                  }
                }
                if (integratorFee && feeBigInt > 0n) {
                  const decimals = quote.integratorFeeMeta?.decimals ?? outputDecimals ?? 18;
                  const formatted = formatViemUnits(feeBigInt, decimals);
                  const symbol =
                    quote.integratorFeeMeta?.symbol ??
                    (integratorFee.token.toLowerCase() === outputMint.toLowerCase()
                      ? quote.outputSymbol ?? (side === "buy" ? detail.token.symbol : detail.chain.native.symbol)
                      : quote.inputSymbol ?? (side === "buy" ? detail.chain.native.symbol : detail.token.symbol));
                  return (
                    <Row
                      label="Platform Fee (0.75%)"
                      value={`${formatted} ${symbol}${quote.feeUsd != null ? ` (${usd(quote.feeUsd)})` : ""}`}
                      tone="warn"
                    />
                  );
                }
                return (
                  <Row
                    label={`Clouds fee (${(quote.feeBps / 100).toFixed(2)}%)`}
                    value={`${usd(quote.feeUsd)}${quote.feeUsd == null ? " · in output token" : ""}`}
                    tone="warn"
                  />
                );
              })()}
              <Row label="Price impact" value={priceImpact == null ? "—" : `${priceImpact.toFixed(2)}%`} tone={highImpact ? "down" : undefined} />
              <Row label="Network fee" value={quote.networkFeeUsd == null ? "Set by wallet" : usd(quote.networkFeeUsd)} />
              <Row label="Route" value={quote.route.map((hop) => `${hop.label} ${hop.percent}%`).join(" · ") || quote.provider} />
              <Row label="Quote expires" value={new Date(quote.expiresAt).toLocaleTimeString("en-US", { hour12: false })} />
            </div>
          ) : null}

          {highImpact ? (
            <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">
              Price impact is above 5%. Confirm liquidity and the minimum received amount before signing.
            </p>
          ) : null}

          {lastSignature ? (
            <div className="rounded border border-line bg-surface px-2 py-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 text-up">
                <Check className="h-3.5 w-3.5" /> Transaction submitted
              </div>
              <div className="num mt-0.5 break-all text-ink-3">{lastSignature}</div>
            </div>
          ) : null}

          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" className="h-7 flex-1 gap-1 text-[11px]" onClick={() => void watch()}>
              <Star className={cn("h-3 w-3", watched && "fill-brand-bright text-brand-bright")} />
              {watched ? "Watching" : "Watch"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 flex-1 gap-1 text-[11px]"
              onClick={() => {
                if (!user) {
                  router.push(`/login?next=${encodeURIComponent(`/trade/${detail.chain.id}/${detail.token.address}`)}`);
                  return;
                }
                setTriggerPrice(String(detail.token.priceUsd ?? ""));
                setOrderAmount(amount);
                setLimitOpen(true);
              }}
            >
              <ArrowDownUp className="h-3 w-3" /> Limit order
            </Button>
            <Button asChild variant="outline" size="sm" className="h-7 flex-1 text-[11px]">
              <Link
                href={`/social?token=${detail.chain.id}:${detail.token.address}`}
              >
                Callout
              </Link>
            </Button>
          </div>

          <p className="text-[10px] leading-relaxed text-ink-3">
            The 0.75% fee applies only to completed swaps. Quotes are live and move with the market; execution
            re-validates the route before your wallet signs.
          </p>
        </div>
      </div>

      <Dialog open={limitOpen} onOpenChange={setLimitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create an order</DialogTitle>
            <DialogDescription>
              Orders are stored server-side and require the automation worker to trigger. Nothing executes from this
              browser after you close it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="order-type">Order type</Label>
              <Select value={limitType} onValueChange={setLimitType}>
                <SelectTrigger id="order-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="limit_buy">Limit buy</SelectItem>
                  <SelectItem value="limit_sell">Limit sell</SelectItem>
                  <SelectItem value="stop_loss">Stop loss</SelectItem>
                  <SelectItem value="take_profit">Take profit</SelectItem>
                  <SelectItem value="trailing_stop">Trailing stop</SelectItem>
                  <SelectItem value="dca">DCA</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label htmlFor="trigger-price">Trigger price (USD)</Label>
                <Input id="trigger-price" value={triggerPrice} onChange={(event) => setTriggerPrice(event.target.value)} inputMode="decimal" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="order-amount">Amount (USD)</Label>
                <Input id="order-amount" value={orderAmount} onChange={(event) => setOrderAmount(event.target.value)} inputMode="decimal" />
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-3">
              Trigger prices are not guaranteed fill prices. Before execution the worker must re-quote, check slippage,
              balance, and wallet authorization.
            </p>
            <Badge variant="outline" className="w-fit border-warn/40 text-[10px] text-warn">
              Worker deployment required for fills
            </Badge>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLimitOpen(false)}>Cancel</Button>
            <Button onClick={() => void createLimitOrder()} disabled={!triggerPrice || !orderAmount}>
              Create order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: "warn" | "down" }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-ink-3">{label}</span>
      <span className={cn("num max-w-[62%] break-words text-right text-ink-2", tone === "warn" && "text-warn", tone === "down" && "text-down")}>
        {value}
      </span>
    </div>
  );
}
