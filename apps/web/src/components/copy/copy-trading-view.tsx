"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Pause, Play, Plus, Square, TriangleAlert } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Panel } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Strategy {
  id: string;
  name: string;
  trackedWallet: string;
  chain: string;
  walletAddress: string;
  status: "active" | "paused" | "stopped";
  rules: Record<string, unknown>;
  createdAt: string;
  lastEventAt: string | null;
}

interface CopyEvent {
  id: string;
  strategyId: string;
  sourceTxHash: string;
  side: "buy" | "sell";
  tokenAddress: string;
  decision: "mirrored" | "skipped" | "failed";
  reason: string;
  notionalUsd: number | null;
  txHash: string | null;
  createdAt: string;
}

const COPY_CHAINS = CHAINS.filter((chain) => ["solana", "ethereum", "base", "bsc", "arbitrum", "polygon", "optimism", "avalanche"].includes(chain.id));

const DEFAULT_RULES = {
  buyMirroring: true,
  sellMirroring: true,
  fixedBuyUsd: "50",
  sizePercent: "",
  maxTradeUsd: "100",
  maxPositionUsd: "500",
  maxDailySpendUsd: "300",
  maxExposureUsd: "2000",
  maxSlippageBps: "150",
  minLiquidityUsd: "50000",
  minMarketCapUsd: "",
  maxMarketCapUsd: "",
  minTokenAgeSeconds: "3600",
  minSecurityScore: "60",
};

const DECISION_TONE: Record<string, string> = {
  mirrored: "border-up/30 text-up",
  skipped: "border-line text-ink-3",
  failed: "border-down/30 text-down",
};

export function CopyTradingView() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", trackedWallet: "", chain: "solana", walletAddress: "" });
  const [rules, setRules] = useState({ ...DEFAULT_RULES });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const query = useQuery({
    queryKey: ["copy"],
    queryFn: () => api<{ strategies: Strategy[]; events: CopyEvent[]; executionNote: string }>("/api/v1/copy"),
  });

  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () => api<{ wallets: { id: string; chain: string; address: string; label: string | null }[] }>("/api/v1/wallets"),
  });

  const create = async () => {
    setError(null);
    setSaving(true);
    try {
      await api("/api/v1/copy", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          trackedWallet: form.trackedWallet.trim(),
          chain: form.chain,
          walletAddress: form.walletAddress.trim(),
          buyMirroring: rules.buyMirroring,
          sellMirroring: rules.sellMirroring,
          fixedBuyUsd: rules.sizePercent ? null : Number(rules.fixedBuyUsd || 0) || null,
          sizePercent: rules.sizePercent ? Number(rules.sizePercent) : null,
          maxTradeUsd: Number(rules.maxTradeUsd),
          maxPositionUsd: Number(rules.maxPositionUsd),
          maxDailySpendUsd: Number(rules.maxDailySpendUsd),
          maxExposureUsd: Number(rules.maxExposureUsd),
          maxSlippageBps: Number(rules.maxSlippageBps),
          minLiquidityUsd: Number(rules.minLiquidityUsd || 0),
          minMarketCapUsd: rules.minMarketCapUsd ? Number(rules.minMarketCapUsd) : null,
          maxMarketCapUsd: rules.maxMarketCapUsd ? Number(rules.maxMarketCapUsd) : null,
          minTokenAgeSeconds: Number(rules.minTokenAgeSeconds || 0),
          minSecurityScore: rules.minSecurityScore ? Number(rules.minSecurityScore) : null,
          allowlist: [],
          blocklist: [],
        }),
      });
      toast.success("Strategy created", { description: "It is stored with hard spend limits. The worker is required to act on it." });
      setOpen(false);
      setForm({ name: "", trackedWallet: "", chain: "solana", walletAddress: "" });
      setRules({ ...DEFAULT_RULES });
      void query.refetch();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (id: string, status: Strategy["status"]) => {
    setBusy(id);
    try {
      await api("/api/v1/copy", { method: "PATCH", body: JSON.stringify({ id, status }) });
      toast.success(`Strategy ${status}`);
      void query.refetch();
    } catch (requestError) {
      toast.error(errorMessage(requestError));
    } finally {
      setBusy(null);
    }
  };

  const strategyName = (id: string) => query.data?.strategies.find((strategy) => strategy.id === id)?.name ?? id.slice(0, 8);
  const chainWallets = walletsQuery.data?.wallets.filter((wallet) => wallet.chain === form.chain) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <Badge variant="outline" className="text-[10px]">Non-custodial</Badge>
          <span>Strategies detect swaps and enforce hard spend limits. Live signing requires an embedded wallet session.</span>
        </div>
        <Button size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setOpen(true)}>
          <Plus className="h-3 w-3" /> New strategy
        </Button>
      </div>

      <div className="rounded-md border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] leading-relaxed text-warn">
        <div className="flex items-center gap-1.5 font-medium"><TriangleAlert className="h-3.5 w-3.5" /> Automated execution is gated</div>
        <p className="mt-0.5">{query.data?.executionNote ?? "Loading execution status…"}</p>
      </div>

      <Panel title={`Strategies · ${query.data?.strategies.length ?? 0}`} dense>
        {query.error ? <p className="px-3 py-2 text-[12px] text-down">{errorMessage(query.error)}</p> : null}
        {query.isLoading ? <div className="space-y-2 p-3">{Array.from({ length: 2 }).map((_, index) => <div key={index} className="h-14 animate-pulse rounded bg-elevated" />)}</div> : null}
        {!query.isLoading && (query.data?.strategies.length ?? 0) === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-ink-3">
            No copy strategies yet. Create one to mirror a public wallet you choose, with explicit limits.
          </div>
        ) : null}
        <ul className="divide-y divide-line">
          {query.data?.strategies.map((strategy) => {
            const r = strategy.rules as Record<string, number | boolean | null>;
            return (
              <li key={strategy.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium text-ink">{strategy.name}</span>
                    <Badge variant="outline" className={cn("text-[10px] uppercase", strategy.status === "active" ? "border-up/30 text-up" : strategy.status === "paused" ? "border-warn/30 text-warn" : "text-ink-3")}>
                      {strategy.status}
                    </Badge>
                    <span className="rounded border border-line px-1 text-[9px] uppercase text-ink-3">{strategy.chain}</span>
                  </div>
                  <div className="num mt-0.5 text-[10px] text-ink-3">
                    Tracked {strategy.trackedWallet.slice(0, 8)}… → executes on {strategy.walletAddress.slice(0, 8)}…
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-ink-3">
                    <span>max trade ${String(r.maxTradeUsd ?? "—")}</span>
                    <span>max daily ${String(r.maxDailySpendUsd ?? "—")}</span>
                    <span>slippage {Number(r.maxSlippageBps ?? 0) / 100}%</span>
                    <span>min liquidity ${Number(r.minLiquidityUsd ?? 0).toLocaleString("en-US")}</span>
                    <span>min security {r.minSecurityScore == null ? "off" : String(r.minSecurityScore)}</span>
                  </div>
                </div>
                <div className="flex gap-1">
                  {strategy.status === "active" ? (
                    <Button variant="outline" size="sm" className="h-6 gap-1 px-2 text-[10px]" onClick={() => void setStatus(strategy.id, "paused")} disabled={busy === strategy.id}>
                      {busy === strategy.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Pause className="h-3 w-3" />} Pause
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" className="h-6 gap-1 px-2 text-[10px]" onClick={() => void setStatus(strategy.id, "active")} disabled={busy === strategy.id}>
                      {busy === strategy.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Resume
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-[10px] text-ink-3 hover:text-down" onClick={() => void setStatus(strategy.id, "stopped")} disabled={busy === strategy.id || strategy.status === "stopped"}>
                    <Square className="h-3 w-3" /> Stop
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title={`Copy events · ${query.data?.events.length ?? 0}`} dense>
        <div className="overflow-x-auto">
          <table className="dt min-w-[720px]">
            <thead>
              <tr>
                <th className="pl-3">Strategy</th>
                <th>Side</th>
                <th>Decision</th>
                <th>Reason</th>
                <th className="text-right">Notional</th>
                <th className="pr-3 text-right">Time</th>
              </tr>
            </thead>
            <tbody>
              {query.isLoading ? <tr><td colSpan={6} className="px-3 py-6 text-center text-[12px] text-ink-3">Loading events…</td></tr> : null}
              {!query.isLoading && (query.data?.events.length ?? 0) === 0 ? (
                <tr><td colSpan={6} className="px-3 py-8 text-center text-[12px] text-ink-3">
                  No copy events. Events are written only when the worker evaluates a tracked wallet swap.
                </td></tr>
              ) : null}
              {query.data?.events.map((event) => (
                <tr key={event.id}>
                  <td className="pl-3 text-[11px] text-ink-2">{strategyName(event.strategyId)}</td>
                  <td className={cn("text-[10px] uppercase", event.side === "buy" ? "text-up" : "text-down")}>{event.side}</td>
                  <td><Badge variant="outline" className={cn("text-[10px]", DECISION_TONE[event.decision])}>{event.decision}</Badge></td>
                  <td className="max-w-[260px] truncate text-[10px] text-ink-3">{event.reason}</td>
                  <td className="num text-right text-[10px] text-ink-2">{event.notionalUsd == null ? "—" : `$${event.notionalUsd.toFixed(2)}`}</td>
                  <td className="num pr-3 text-right text-[10px] text-ink-3">{new Date(event.createdAt).toLocaleString("en-US", { hour12: false })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-[620px]">
          <DialogHeader>
            <DialogTitle>New copy strategy</DialogTitle>
            <DialogDescription>
              Choose a public wallet to track and a linked wallet to execute from. Limits are enforced by the worker
              before any quote is requested.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="strategy-name">Strategy name</Label>
              <Input id="strategy-name" value={form.name} onChange={(event) => setForm((c) => ({ ...c, name: event.target.value }))} maxLength={60} placeholder="Solana momentum mirror" />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>Chain</Label>
                <Select value={form.chain} onValueChange={(value) => setForm((c) => ({ ...c, chain: value, walletAddress: "" }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {COPY_CHAINS.map((chain) => <SelectItem key={chain.id} value={chain.id}>{chain.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Execution wallet</Label>
                <Select value={form.walletAddress} onValueChange={(value) => setForm((c) => ({ ...c, walletAddress: value }))}>
                  <SelectTrigger><SelectValue placeholder={chainWallets.length === 0 ? "No linked wallet" : "Select a wallet"} /></SelectTrigger>
                  <SelectContent>
                    {chainWallets.map((wallet) => (
                      <SelectItem key={wallet.id} value={wallet.address}>{wallet.label ?? `${wallet.address.slice(0, 8)}…`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {chainWallets.length === 0 ? <p className="text-[10px] text-warn">Link a {form.chain} wallet in Wallets first.</p> : null}
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="tracked-wallet">Tracked wallet</Label>
              <Input id="tracked-wallet" value={form.trackedWallet} onChange={(event) => setForm((c) => ({ ...c, trackedWallet: event.target.value }))} placeholder="Public address to mirror" className="num" />
            </div>

            <div className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2">
              <div>
                <div className="text-[12px]">Mirror buys</div>
                <p className="text-[10px] text-ink-3">Open a position when the tracked wallet buys.</p>
              </div>
              <Switch checked={rules.buyMirroring} onCheckedChange={(value) => setRules((c) => ({ ...c, buyMirroring: value }))} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2">
              <div>
                <div className="text-[12px]">Mirror sells</div>
                <p className="text-[10px] text-ink-3">Exit when the tracked wallet sells.</p>
              </div>
              <Switch checked={rules.sellMirroring} onCheckedChange={(value) => setRules((c) => ({ ...c, sellMirroring: value }))} />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {[
                ["fixedBuyUsd", "Fixed buy size (USD)"],
                ["sizePercent", "Or size percent (%)"],
                ["maxTradeUsd", "Max trade (USD)"],
                ["maxPositionUsd", "Max position (USD)"],
                ["maxDailySpendUsd", "Max daily spend (USD)"],
                ["maxExposureUsd", "Max total exposure (USD)"],
                ["maxSlippageBps", "Max slippage (bps)"],
                ["minLiquidityUsd", "Min liquidity (USD)"],
                ["minMarketCapUsd", "Min market cap (USD)"],
                ["maxMarketCapUsd", "Max market cap (USD)"],
                ["minTokenAgeSeconds", "Min token age (seconds)"],
                ["minSecurityScore", "Min security score (0–100)"],
              ].map(([key, label]) => (
                <div key={key} className="grid gap-1">
                  <Label htmlFor={key} className="text-[11px] text-ink-2">{label}</Label>
                  <Input
                    id={key}
                    value={String(rules[key as keyof typeof rules] ?? "")}
                    onChange={(event) => setRules((c) => ({ ...c, [key]: event.target.value }))}
                    inputMode="decimal"
                    className="num h-8"
                    placeholder="blank = not set"
                  />
                </div>
              ))}
            </div>

            <p className="text-[10px] leading-relaxed text-ink-3">
              Rules must be internally consistent: the minimum must not exceed the maximum, and percent sizing requires a
              position cap. Invalid combinations are rejected server-side.
            </p>

            {error ? <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{error}</p> : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => void create()} disabled={saving || !form.name.trim() || !form.trackedWallet.trim() || !form.walletAddress}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create strategy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
