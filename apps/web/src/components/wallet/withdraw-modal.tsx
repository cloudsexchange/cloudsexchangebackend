"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, Check, Copy, Loader2, TriangleAlert } from "lucide-react";
import { getChain, isAddressForChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import type { WalletBalances, TokenBalance } from "@/lib/balances";
import { useWallet } from "@/components/wallet/wallet-provider";
import { TokenAvatar } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const fmtUsd = (value: number | null | undefined) =>
  value == null ? "—" : `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const fmtAmount = (value: number) =>
  value.toLocaleString("en-US", { maximumFractionDigits: value >= 1000 ? 2 : 6 });

interface WithdrawModalProps {
  open: boolean;
  onClose: () => void;
  chain: string;
  walletAddress: string | null;
}

export function WithdrawModal({ open, onClose, chain, walletAddress }: WithdrawModalProps) {
  const wallet = useWallet();
  const chainDef = getChain(chain);
  const [assetKey, setAssetKey] = useState<string>("native");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ hash: string; kind: string } | null>(null);

  const balanceQuery = useQuery({
    queryKey: ["balance", chain, walletAddress],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${chain}&address=${walletAddress}`),
    enabled: open && Boolean(walletAddress),
    staleTime: 10_000,
    refetchInterval: open ? 15_000 : false,
  });

  const assets = useMemo<(TokenBalance & { key: string })[]>(() => {
    const data = balanceQuery.data;
    if (!data) return [];
    return [
      ...(data.native ? [{ ...data.native, key: "native" }] : []),
      ...data.tokens.slice(0, 30).map((t) => ({ ...t, key: t.mint })),
    ];
  }, [balanceQuery.data]);

  const asset = assets.find((a) => a.key === assetKey) ?? assets[0] ?? null;

  const toValid = useMemo(() => {
    const trimmed = to.trim();
    if (trimmed.length < 20) return false;
    return isAddressForChain(chain, trimmed);
  }, [to, chain]);

  const amountNum = Number(amount);
  const amountValid = Number.isFinite(amountNum) && amountNum > 0 && asset != null && amountNum <= asset.uiAmount + 1e-9;
  const usdEstimate = asset && Number.isFinite(amountNum) && amountNum > 0
    ? asset.priceUsd != null ? amountNum * asset.priceUsd : null
    : null;

  const reset = () => {
    setTo(""); setAmount(""); setDone(null); setAssetKey("native");
  };

  const close = () => {
    if (submitting) return;
    reset();
    onClose();
  };

  const confirm = async () => {
    if (!asset || !walletAddress || !toValid || !amountValid || submitting) return;
    setSubmitting(true);
    try {
      const prepared = await api<
        | { kind: "solana"; transaction: string }
        | { kind: "evm"; chain: string; to: string; data: string; value: string }
      >("/api/v1/withdraw", {
        method: "POST",
        body: JSON.stringify({
          chain,
          from: walletAddress,
          to: to.trim(),
          mint: asset.isNative ? null : asset.mint,
          symbol: asset.symbol,
          amount,
          decimals: asset.decimals,
        }),
      });

      if (prepared.kind === "solana") {
        const signature = await wallet.signAndSendSolana(prepared.transaction);
        setDone({ hash: signature, kind: "solana" });
        toast.success("Withdrawal submitted");
      } else {
        const hash = await wallet.sendEvmTransaction({
          to: prepared.to,
          data: prepared.data,
          value: prepared.value,
          chainId: wallet.wallet.evmChainId ?? undefined,
        });
        setDone({ hash, kind: "evm" });
        toast.success("Withdrawal submitted");
      }
      void balanceQuery.refetch();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const explorer = chainDef?.explorer;
  const feeNote = chain === "solana"
    ? "Network fee (~0.000005 SOL) is paid by your wallet in SOL."
    : "Gas is paid by your wallet in the network's native coin.";

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/65" onClick={close} aria-hidden />
      <div className="relative w-full max-w-[400px] overflow-hidden rounded-xl border border-line bg-[#111216] shadow-2xl">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold">
            <ArrowDownToLine className="h-4 w-4 text-brand-bright" /> Withdraw
          </h2>
          <Button variant="ghost" size="icon-sm" onClick={close} aria-label="Close"><XIcon /></Button>
        </div>

        {done ? (
          <div className="space-y-4 px-4 py-6 text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-up/15">
              <Check className="h-6 w-6 text-up" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-ink">Withdrawal submitted</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
                Your wallet signed and broadcast the transaction. It will appear on-chain after network confirmation.
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="num break-all text-[11px] text-ink-2">{shortAddress(done.hash, 10, 8)}</span>
                <button
                  className="text-ink-3 hover:text-ink"
                  onClick={() => { void navigator.clipboard.writeText(done.hash).then(() => toast.success("Hash copied")); }}
                  aria-label="Copy transaction hash"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {explorer ? (
              <a
                href={`${explorer.tx}${done.hash}`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex h-8 items-center rounded-md border border-line px-3 text-[12px] text-ink-2 hover:border-line-strong"
              >
                View on {explorer.name}
              </a>
            ) : null}
            <Button className="h-9 w-full" onClick={close}>Done</Button>
          </div>
        ) : !walletAddress ? (
          <div className="space-y-3 px-4 py-8 text-center">
            <p className="text-[13px] text-ink-2">Connect a {chainDef?.name ?? chain} wallet to withdraw.</p>
            <Button variant="outline" size="sm" onClick={close}>Close</Button>
          </div>
        ) : (
          <div className="space-y-4 px-4 py-4">
            {/* Asset selector */}
            <div>
              <div className="mb-1.5 text-[11px] text-ink-2">Asset</div>
              {balanceQuery.isLoading ? (
                <div className="h-16 animate-pulse rounded-lg bg-elevated" />
              ) : assets.length === 0 ? (
                <p className="rounded-lg border border-line bg-surface p-3 text-[11px] text-ink-3">
                  {balanceQuery.isError ? "Balance lookup failed." : "No balances found for this wallet."}
                </p>
              ) : (
                <div className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto">
                  {assets.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setAssetKey(item.key)}
                      className={cn(
                        "focus-ring flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                        asset?.key === item.key ? "border-brand/50 bg-brand-dim/40" : "border-line bg-surface hover:border-line-strong",
                      )}
                    >
                      <TokenAvatar symbol={item.symbol} imageUrl={item.imageUrl} address={item.mint} chain={item.chain} size={24} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium text-ink">{item.symbol ?? shortAddress(item.mint, 4, 4)}</span>
                        <span className="num block text-[10px] text-ink-3">{fmtAmount(item.uiAmount)}</span>
                      </span>
                      <span className="num text-[11px] text-ink-2">{fmtUsd(item.valueUsd)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Destination */}
            <label className="block space-y-1.5">
              <span className="text-[11px] text-ink-2">Destination address</span>
              <div className="relative">
                <Input
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder={chain === "solana" ? "Solana address…" : "0x…"}
                  className={cn("h-9 font-mono text-[12px]", to && !toValid ? "border-down/60" : "")}
                  spellCheck={false}
                />
                {to.trim().length > 0 ? (
                  <span className={cn("absolute right-2 top-1/2 -translate-y-1/2 text-[10px]", toValid ? "text-up" : "text-down")}>
                    {toValid ? "Valid" : "Invalid"}
                  </span>
                ) : null}
              </div>
              {walletAddress ? (
                <button
                  type="button"
                  className="text-[10px] text-ink-3 hover:text-ink-2"
                  onClick={() => { setTo(walletAddress); }}
                >
                  Use my own address ({shortAddress(walletAddress, 4, 4)})
                </button>
              ) : null}
            </label>

            {/* Amount */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-ink-2">Amount</span>
                {asset ? (
                  <span className="num text-[10px] text-ink-3">
                    Balance {fmtAmount(asset.uiAmount)} {asset.symbol ?? ""} · {fmtUsd(asset.valueUsd)}
                  </span>
                ) : null}
              </div>
              <div className="relative">
                <Input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="0.00"
                  inputMode="decimal"
                  className="h-9 pr-16 text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => asset && setAmount(String(asset.uiAmount))}
                  className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-line bg-elevated px-2 py-0.5 text-[10px] font-medium text-ink-2 hover:text-ink"
                >
                  MAX
                </button>
              </div>
              {amount && !amountValid ? (
                <p className="flex items-center gap-1 text-[10px] text-down"><TriangleAlert className="h-3 w-3" /> Exceeds available balance</p>
              ) : null}
              {usdEstimate != null ? <p className="num text-[10px] text-ink-3">≈ {fmtUsd(usdEstimate)}</p> : null}
            </div>

            <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[10px] leading-relaxed text-ink-3">{feeNote}</p>

            <Button
              className="h-10 w-full bg-brand text-[13px] font-semibold text-white hover:bg-brand-bright"
              disabled={!toValid || !amountValid || submitting || assets.length === 0}
              onClick={() => void confirm()}
            >
              {submitting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {submitting ? "Awaiting wallet signature…" : `Withdraw ${asset?.symbol ?? ""}`.trim()}
            </Button>
            <p className="text-center text-[10px] leading-relaxed text-ink-3">
              Review the amount and destination carefully — on-chain transfers cannot be reversed.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
