"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Panel } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface OverviewResponse {
  counts: { profiles: number; callouts: number; trades: number; fees: number; orders: number; reports: number };
  reports: { open: number; total: number; recent: { id: string; reason: string; targetType: string; status: string; createdAt: string }[] };
  fees: { entries: number; feeUsd: number; grossNotionalUsd: number; feeBps: number; note: string };
  audit: { id: string; actorId: string | null; action: string; targetType: string | null; targetId: string | null; createdAt: string }[];
  live: {
    tokens: number;
    trades: number;
    counters: { chainEvents: number; tradesEmitted: number; indexerErrors: number; lastChainEventAt: string | null; avgIngestMs: number | null };
    providers: Record<string, string>;
    providerList: { name: string; configured: boolean; status: string; lastEventAt: string | null; detail?: string }[];
    candleStats: Record<string, { requests: number; empty: number; availability: number | null; lastCount: number; lastAt: string | null }>;
  };
  configuration: {
    authMode: string;
    storeMode: string;
    redis: boolean;
    ai: boolean;
    solanaExecution: boolean;
    evmExecution: boolean;
    workerConfigured: boolean;
  };
}

interface TreasuryResponse {
  wallets: {
    id: string;
    chainId: string;
    chainName: string | null;
    address: string;
    asset: string;
    status: string;
    balances:
      | { error?: string; totalUsd?: number | null; native?: { symbol: string; uiAmount: number }; tokens?: { symbol: string | null; mint: string; uiAmount: number; valueUsd: number | null }[] }
      | undefined;
  }[];
  feeRate: { feeType: string; feeRateBps: number; enabled: boolean; effectiveFrom: string | null };
  aggregates: {
    totalFees: number;
    confirmedFees: number;
    pendingFees: number;
    totalUsd: number;
    pendingUsd: number;
    buyUsd: number;
    sellUsd: number;
    byChain: { chainId: string; count: number; usd: number; pending: number }[];
    byToken: { token: string; count: number; usd: number }[];
  };
  fees: {
    id: string;
    chainId: string;
    transactionHash: string;
    tradeType: string;
    feeRateBps: number;
    feeTokenSymbol: string | null;
    feeTokenAddress: string;
    feeAmountBaseUnits: string;
    feeUsdValue: number | null;
    treasuryAddress: string;
    status: string;
    createdAt: string;
    confirmedAt: string | null;
  }[];
  executions: {
    id: string;
    chainId: string;
    transactionHash: string;
    tradeType: string;
    executionStatus: string;
    createdAt: string;
  }[];
  transfers: {
    id: string;
    chainId: string;
    tokenAddress: string;
    amount: string;
    destinationAddress: string;
    transactionHash: string | null;
    status: string;
    createdAt: string;
  }[];
}

interface IndexerDiagnostics {
  mode: string;
  verdict: string;
  worker: {
    configured: boolean;
    fresh: boolean;
    ageMs: number | null;
    heartbeatAt: string | null;
    workerId: string | null;
    uptimeSec: number | null;
    connected: boolean;
    subscriptions: { requested: number; acknowledged: number };
    counters: Record<string, number>;
    queue: Record<string, number> | null;
    latency: Record<string, number | null> | null;
    solPriceUsd: number | null;
    lastEventAt: string | null;
    lastTradeAt: string | null;
    lastSignature: string | null;
    lastTokenMint: string | null;
    queueDrops: number;
  };
  distribution: {
    redisConfigured: boolean;
    published: number;
    publishErrors: number;
    dropped: number;
    lastEventAgeMs: number | null;
    lastTradeAgeMs: number | null;
  };
  frontend: {
    listeners: number;
    counters: { chainEvents: number; tradesEmitted: number; indexerErrors: number; lastChainEventAt: string | null; avgIngestMs: number | null };
  };
  stages: Record<string, { state: "ok" | "degraded" | "down" | "unknown"; detail: string; at: string | null }>;
}

interface ReportRow {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  detail: string | null;
  status: string;
  createdAt: string;
  reporter: { username: string; displayName: string } | null;
}

export function AdminView() {
  const { user } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("open");

  const isAdmin = user?.role === "admin";

  const overview = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => api<OverviewResponse>("/api/v1/admin/overview"),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  const reports = useQuery({
    queryKey: ["admin-reports", statusFilter],
    queryFn: () => api<{ reports: ReportRow[] }>(`/api/v1/admin/reports?status=${statusFilter}`),
    enabled: isAdmin,
  });

  const treasury = useQuery({
    queryKey: ["admin-treasury"],
    queryFn: () => api<TreasuryResponse>("/api/v1/admin/treasury"),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  const indexer = useQuery({
    queryKey: ["admin-indexer-solana"],
    queryFn: () => api<IndexerDiagnostics>("/api/v1/admin/indexer/solana"),
    enabled: isAdmin,
    refetchInterval: 15_000,
  });

  const resolve = async (id: string, status: string) => {
    setBusy(id);
    try {
      await api("/api/v1/admin/reports", { method: "PATCH", body: JSON.stringify({ id, status }) });
      toast.success(`Report marked ${status}`);
      void reports.refetch();
      void overview.refetch();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  if (!isAdmin) {
    return (
      <Panel title="Admin access required">
        <div className="flex items-start gap-2 text-[12px] text-ink-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 text-warn" />
          <div>
            <p>This area is restricted to accounts with the admin role.</p>
            <p className="mt-1 text-[11px] text-ink-3">
              Add your email to ADMIN_EMAILS and sign in again, or update the profile role in the database.
            </p>
          </div>
        </div>
      </Panel>
    );
  }

  if (overview.isLoading || !overview.data) {
    return <div className="h-72 animate-pulse rounded-lg border border-line bg-panel" />;
  }

  if (overview.error) {
    return <Panel title="Admin overview unavailable"><p className="text-[12px] text-down">{errorMessage(overview.error)}</p></Panel>;
  }

  const data = overview.data;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <ShieldCheck className="h-3.5 w-3.5 text-up" />
          <span>Store: {data.configuration.storeMode} · Auth: {data.configuration.authMode}</span>
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" onClick={() => void overview.refetch()}>
          <RefreshCw className={cn("h-3 w-3", overview.isFetching && "animate-spin")} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Profiles", value: data.counts.profiles },
          { label: "Callouts", value: data.counts.callouts },
          { label: "Trades", value: data.counts.trades },
          { label: "Fee entries", value: data.counts.fees },
          { label: "Orders", value: data.counts.orders },
          { label: "Open reports", value: data.reports.open },
        ].map((item) => (
          <div key={item.label} className="panel px-3 py-2.5">
            <div className="text-[10px] uppercase tracking-wide text-ink-3">{item.label}</div>
            <div className="num mt-0.5 text-[17px] font-medium text-ink">{item.value.toLocaleString("en-US")}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Fee ledger">
          <div className="space-y-1.5 text-[12px]">
            <Row label="Fee collected" value={`$${data.fees.feeUsd.toFixed(2)}`} />
            <Row label="Gross notional" value={`$${data.fees.grossNotionalUsd.toFixed(2)}`} />
            <Row label="Rate" value={`${data.fees.feeBps / 100}%`} />
            <Row label="Entries" value={String(data.fees.entries)} />
          </div>
          <p className="mt-2 border-t border-line pt-2 text-[10px] leading-relaxed text-ink-3">{data.fees.note}</p>
        </Panel>

        <Panel title="Infrastructure">
          <div className="space-y-1.5 text-[12px]">
            {[
              ["Redis rate limiting", data.configuration.redis],
              ["AI narrative", data.configuration.ai],
              ["Solana execution", data.configuration.solanaExecution],
              ["EVM execution", data.configuration.evmExecution],
              ["Automation worker", data.configuration.workerConfigured],
            ].map(([label, ready]) => (
              <div key={String(label)} className="flex items-center justify-between gap-2">
                <span className="text-ink-3">{String(label)}</span>
                <Badge variant="outline" className={ready ? "border-up/30 text-[10px] text-up" : "text-[10px] text-warn"}>
                  {ready ? "Ready" : "Missing"}
                </Badge>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Live market engine" dense>
          <div className="space-y-1.5 px-3 py-2 text-[12px]">
            <Row label="Tracked tokens" value={data.live.tokens.toLocaleString("en-US")} />
            <Row label="Buffered trades" value={data.live.trades.toLocaleString("en-US")} />
            <Row label="Chain events" value={data.live.counters.chainEvents.toLocaleString("en-US")} />
            <Row label="Trades emitted" value={data.live.counters.tradesEmitted.toLocaleString("en-US")} />
            <Row
              label="Indexer errors"
              value={String(data.live.counters.indexerErrors)}
            />
            <Row
              label="Avg ingest latency"
              value={data.live.counters.avgIngestMs != null ? `${data.live.counters.avgIngestMs} ms` : "—"}
            />
            <Row
              label="Last chain event"
              value={data.live.counters.lastChainEventAt ? new Date(data.live.counters.lastChainEventAt).toLocaleTimeString("en-US", { hour12: false }) : "—"}
            />
            <div className="border-t border-line pt-1.5">
              <div className="pb-1 text-[10px] uppercase tracking-wide text-ink-3">Candles by timeframe</div>
              {Object.keys(data.live.candleStats).length === 0 ? (
                <div className="py-0.5 text-[11px] text-ink-3">No candle requests recorded yet.</div>
              ) : (
                Object.entries(data.live.candleStats).map(([tf, s]) => (
                  <div key={tf} className="flex items-center justify-between gap-2 py-0.5 text-[11px]">
                    <span className="num text-ink-2">{tf}</span>
                    <span className="num text-ink-3">
                      {s.requests} req · {s.availability != null ? `${Math.round(s.availability * 100)}% ok` : "—"} · last {s.lastCount}
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="border-t border-line pt-1.5">
              {data.live.providerList.map((p) => (
                <div key={p.name} className="flex items-center justify-between gap-2 py-0.5 text-[11px]">
                  <span className="text-ink-3">
                    {p.name}
                    {!p.configured ? " (unconfigured)" : ""}
                  </span>
                  <span className={cn("num", p.status === "open" ? "text-up" : p.status === "error" ? "text-down" : "text-ink-2")}>
                    {p.status}
                    {p.detail ? ` · ${p.detail}` : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel title="Solana indexer pipeline" dense>
          {indexer.isLoading || !indexer.data ? (
            <div className="px-3 py-4 text-[11px] text-ink-3">Loading worker diagnostics…</div>
          ) : (
            <div className="space-y-1.5 px-3 py-2 text-[12px]">
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="text-[10px] uppercase tracking-wide text-ink-3">
                  {indexer.data.mode} · {indexer.data.worker.workerId ?? "no worker"}
                </span>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px]",
                    indexer.data.verdict === "healthy"
                      ? "border-up/30 text-up"
                      : indexer.data.verdict === "not_configured"
                        ? "text-ink-3"
                        : "border-warn/40 text-warn",
                  )}
                >
                  {indexer.data.verdict}
                </Badge>
              </div>
              {Object.entries(indexer.data.stages).map(([key, s]) => (
                <div key={key} className="flex items-start justify-between gap-2 py-0.5 text-[11px]">
                  <span className="text-ink-3">{key.replace(/_/g, " ")}</span>
                  <span
                    className={cn(
                      "num text-right",
                      s.state === "ok" ? "text-up" : s.state === "down" ? "text-down" : "text-warn",
                    )}
                    title={s.detail}
                  >
                    {s.state === "ok" ? "ok" : s.state}
                  </span>
                </div>
              ))}
              <div className="border-t border-line pt-1.5">
                <Row label="Subscriptions" value={`${indexer.data.worker.subscriptions.acknowledged}/${indexer.data.worker.subscriptions.requested}`} />
                <Row label="Trades decoded" value={String(indexer.data.worker.counters.fetchCompleted ?? 0)} />
                <Row label="Events published" value={String(indexer.data.distribution.published)} />
                <Row label="Queue drops" value={String(indexer.data.distribution.dropped)} />
                <Row
                  label="Publish→receive p50"
                  value={indexer.data.worker.latency?.receiveToPublishP50 != null ? `${indexer.data.worker.latency.receiveToPublishP50} ms` : "—"}
                />
                <Row
                  label="Block→publish p50"
                  value={indexer.data.worker.latency?.blockToPublishP50 != null ? `${indexer.data.worker.latency.blockToPublishP50} ms` : "—"}
                />
                <Row
                  label="Uptime"
                  value={indexer.data.worker.uptimeSec != null ? `${Math.floor(indexer.data.worker.uptimeSec / 60)}m` : "—"}
                />
                <Row
                  label="SOL price"
                  value={indexer.data.worker.solPriceUsd != null ? `$${indexer.data.worker.solPriceUsd.toFixed(2)}` : "—"}
                />
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Latest audit events" dense>
          <ul className="divide-y divide-line">
            {data.audit.slice(0, 8).map((event) => (
              <li key={event.id} className="px-3 py-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-ink-2">{event.action}</span>
                  <span className="shrink-0 text-[10px] text-ink-3">{new Date(event.createdAt).toLocaleTimeString("en-US", { hour12: false })}</span>
                </div>
                <div className="truncate text-[10px] text-ink-3">{event.targetType ?? "system"} · {event.targetId ?? "—"}</div>
              </li>
            ))}
            {data.audit.length === 0 ? <li className="px-3 py-6 text-center text-[12px] text-ink-3">No audit events yet.</li> : null}
          </ul>
        </Panel>
      </div>

      <div className="panel overflow-hidden">
        <Tabs defaultValue="reports">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-2">
            <TabsList className="h-9 bg-transparent p-0">
              <TabsTrigger value="reports" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">
                Reports · {data.reports.open} open
              </TabsTrigger>
              <TabsTrigger value="treasury" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">
                Treasury
              </TabsTrigger>
              <TabsTrigger value="audit" className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">
                Audit log
              </TabsTrigger>
            </TabsList>
            <div className="flex items-center gap-1 py-1">
              {["open", "reviewed", "actioned", "dismissed", "all"].map((status) => (
                <button
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  className={cn(
                    "focus-ring h-6 rounded border px-2 text-[10px]",
                    statusFilter === status ? "border-brand/40 bg-brand-dim text-brand-bright" : "border-line text-ink-3 hover:text-ink-2",
                  )}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <TabsContent value="reports" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[820px]">
                <thead>
                  <tr>
                    <th className="pl-3">Target</th>
                    <th>Reason</th>
                    <th>Reporter</th>
                    <th>Status</th>
                    <th>Date</th>
                    <th className="pr-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.isLoading ? <tr><td colSpan={6} className="px-3 py-6 text-center text-[12px] text-ink-3">Loading reports…</td></tr> : null}
                  {reports.error ? <tr><td colSpan={6} className="px-3 py-6 text-center text-[12px] text-down">{errorMessage(reports.error)}</td></tr> : null}
                  {!reports.isLoading && !reports.error && (reports.data?.reports.length ?? 0) === 0 ? (
                    <tr><td colSpan={6} className="px-3 py-8 text-center text-[12px] text-ink-3">No reports in this state.</td></tr>
                  ) : null}
                  {reports.data?.reports.map((report) => (
                    <tr key={report.id}>
                      <td className="pl-3">
                        <div className="text-[11px] text-ink-2">{report.targetType}</div>
                        <div className="num text-[10px] text-ink-3">{report.targetId.slice(0, 14)}</div>
                      </td>
                      <td className="max-w-[240px]">
                        <div className="text-[11px] text-ink-2">{report.reason}</div>
                        {report.detail ? <div className="truncate text-[10px] text-ink-3">{report.detail}</div> : null}
                      </td>
                      <td className="text-[11px] text-ink-3">{report.reporter ? `@${report.reporter.username}` : "unknown"}</td>
                      <td><Badge variant="outline" className="text-[10px]">{report.status}</Badge></td>
                      <td className="num text-[10px] text-ink-3">{new Date(report.createdAt).toLocaleDateString("en-US")}</td>
                      <td className="pr-3 text-right">
                        {report.status === "open" ? (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="outline" className="h-6 gap-1 px-1.5 text-[10px]" onClick={() => void resolve(report.id, "actioned")} disabled={busy === report.id}>
                              {busy === report.id ? null : <CheckCircle2 className="h-3 w-3" />} Action
                            </Button>
                            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px] text-ink-3" onClick={() => void resolve(report.id, "dismissed")} disabled={busy === report.id}>
                              Dismiss
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="treasury" className="m-0">
            {treasury.isLoading || !treasury.data ? (
              <div className="px-3 py-8 text-center text-[12px] text-ink-3">Loading treasury…</div>
            ) : treasury.error ? (
              <div className="px-3 py-8 text-center text-[12px] text-down">{errorMessage(treasury.error)}</div>
            ) : (
              <div className="space-y-3 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 text-[11px] text-ink-3">
                    <span>
                      Trade fee: <span className="num text-ink-2">{(treasury.data.feeRate.feeRateBps / 100).toFixed(2)}%</span>
                      {treasury.data.feeRate.enabled ? "" : " (disabled)"}
                    </span>
                    <span>· {treasury.data.aggregates.confirmedFees} confirmed / {treasury.data.aggregates.pendingFees} pending fee records</span>
                  </div>
                  <a
                    href="/api/v1/admin/treasury?format=csv"
                    className="focus-ring h-7 rounded-md border border-line px-2.5 text-[11px] text-ink-2 hover:bg-panel-2"
                    download
                  >
                    Export CSV
                  </a>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Fees collected (USD)", value: `$${treasury.data.aggregates.totalUsd.toFixed(2)}` },
                    { label: "Buy fees", value: `$${treasury.data.aggregates.buyUsd.toFixed(2)}` },
                    { label: "Sell fees", value: `$${treasury.data.aggregates.sellUsd.toFixed(2)}` },
                    { label: "Pending (USD)", value: `$${treasury.data.aggregates.pendingUsd.toFixed(2)}` },
                  ].map((item) => (
                    <div key={item.label} className="panel px-3 py-2.5">
                      <div className="text-[10px] uppercase tracking-wide text-ink-3">{item.label}</div>
                      <div className="num mt-0.5 text-[16px] font-medium text-ink">{item.value}</div>
                    </div>
                  ))}
                </div>

                <div className="grid gap-3 lg:grid-cols-2">
                  <Panel title="Treasury wallets" dense>
                    {treasury.data.wallets.length === 0 ? (
                      <p className="px-3 py-6 text-center text-[12px] text-ink-3">
                        No treasury wallets configured. Add one via POST /api/v1/admin/treasury or the treasury_wallets table.
                      </p>
                    ) : (
                      <ul className="divide-y divide-line">
                        {treasury.data.wallets.map((wallet) => {
                          const b = wallet.balances as { error?: string; totalUsd?: number | null; native?: { symbol: string; uiAmount: number }; tokens?: { symbol: string | null; uiAmount: number; valueUsd: number | null }[] } | undefined;
                          return (
                            <li key={wallet.id} className="px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] text-ink-2">
                                    {wallet.chainName} <span className="text-ink-3">· {wallet.asset}</span>
                                  </div>
                                  <div className="num truncate text-[10px] text-ink-3" title={wallet.address}>{wallet.address}</div>
                                </div>
                                <Badge variant="outline" className={cn("text-[10px]", wallet.status === "active" ? "border-up/30 text-up" : "text-ink-3")}>
                                  {wallet.status}
                                </Badge>
                              </div>
                              <div className="mt-1 text-[10px] text-ink-3">
                                {b && "error" in b && b.error ? (
                                  <span className="text-warn">Balance unavailable: {b.error}</span>
                                ) : b?.native ? (
                                  <span>
                                    {b.native.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 4 })} {b.native.symbol}
                                    {b.totalUsd != null ? ` · $${b.totalUsd.toFixed(2)}` : ""}
                                    {(b.tokens?.length ?? 0) > 0 ? ` · +${b.tokens!.length} token${b.tokens!.length === 1 ? "" : "s"}` : ""}
                                  </span>
                                ) : (
                                  "…"
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Panel>

                  <Panel title="Fees by chain / token" dense>
                    <div className="grid grid-cols-2 gap-3 px-3 py-2">
                      <div>
                        <div className="mb-1 text-[10px] uppercase tracking-wide text-ink-3">By chain</div>
                        <ul className="space-y-1">
                          {treasury.data.aggregates.byChain.map((row) => (
                            <li key={row.chainId} className="flex items-center justify-between text-[11px]">
                              <span className="text-ink-2">{row.chainId}</span>
                              <span className="num text-ink-3">${row.usd.toFixed(2)} · {row.count}</span>
                            </li>
                          ))}
                          {treasury.data.aggregates.byChain.length === 0 ? <li className="text-[11px] text-ink-3">No fees yet.</li> : null}
                        </ul>
                      </div>
                      <div>
                        <div className="mb-1 text-[10px] uppercase tracking-wide text-ink-3">By token</div>
                        <ul className="space-y-1">
                          {treasury.data.aggregates.byToken.map((row) => (
                            <li key={row.token} className="flex items-center justify-between text-[11px]">
                              <span className="truncate text-ink-2">{row.token}</span>
                              <span className="num text-ink-3">${row.usd.toFixed(2)}</span>
                            </li>
                          ))}
                          {treasury.data.aggregates.byToken.length === 0 ? <li className="text-[11px] text-ink-3">No fees yet.</li> : null}
                        </ul>
                      </div>
                    </div>
                  </Panel>
                </div>

                <Panel title={`Fee records · ${treasury.data.fees.length}`} dense>
                  <div className="overflow-x-auto">
                    <table className="dt min-w-[860px]">
                      <thead>
                        <tr>
                          <th className="pl-3">Date</th>
                          <th>Chain</th>
                          <th>Type</th>
                          <th>Token</th>
                          <th className="text-right">Amount</th>
                          <th className="text-right">USD</th>
                          <th>Tx</th>
                          <th className="pr-3">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {treasury.data.fees.map((fee) => (
                          <tr key={fee.id}>
                            <td className="num pl-3 text-[10px] text-ink-3">{new Date(fee.createdAt).toLocaleString("en-US", { hour12: false })}</td>
                            <td className="text-[11px] text-ink-2">{fee.chainId}</td>
                            <td className="text-[11px] text-ink-2">{fee.tradeType}</td>
                            <td className="text-[11px] text-ink-2">{fee.feeTokenSymbol ?? fee.feeTokenAddress.slice(0, 8)}</td>
                            <td className="num text-right text-[11px] text-ink-2">{fee.feeAmountBaseUnits}</td>
                            <td className="num text-right text-[11px] text-ink-2">{fee.feeUsdValue != null ? `$${fee.feeUsdValue.toFixed(2)}` : "—"}</td>
                            <td className="num text-[10px] text-ink-3" title={fee.transactionHash}>{fee.transactionHash.slice(0, 10)}…</td>
                            <td className="pr-3"><Badge variant="outline" className={cn("text-[10px]", fee.status === "confirmed" ? "border-up/30 text-up" : fee.status === "pending" ? "border-warn/40 text-warn" : "text-ink-3")}>{fee.status}</Badge></td>
                          </tr>
                        ))}
                        {treasury.data.fees.length === 0 ? <tr><td colSpan={8} className="px-3 py-8 text-center text-[12px] text-ink-3">No trading fee records yet.</td></tr> : null}
                      </tbody>
                    </table>
                  </div>
                </Panel>

                <Panel title={`Treasury transfers · ${treasury.data.transfers.length}`} dense>
                  <div className="overflow-x-auto">
                    <table className="dt min-w-[720px]">
                      <thead>
                        <tr>
                          <th className="pl-3">Date</th>
                          <th>Chain</th>
                          <th>Token</th>
                          <th className="text-right">Amount</th>
                          <th>Destination</th>
                          <th className="pr-3">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {treasury.data.transfers.map((t) => (
                          <tr key={t.id}>
                            <td className="num pl-3 text-[10px] text-ink-3">{new Date(t.createdAt).toLocaleString("en-US", { hour12: false })}</td>
                            <td className="text-[11px] text-ink-2">{t.chainId}</td>
                            <td className="num text-[10px] text-ink-3">{t.tokenAddress.slice(0, 10)}…</td>
                            <td className="num text-right text-[11px] text-ink-2">{t.amount}</td>
                            <td className="num text-[10px] text-ink-3" title={t.destinationAddress}>{t.destinationAddress.slice(0, 10)}…</td>
                            <td className="pr-3"><Badge variant="outline" className="text-[10px]">{t.status}</Badge></td>
                          </tr>
                        ))}
                        {treasury.data.transfers.length === 0 ? <tr><td colSpan={6} className="px-3 py-8 text-center text-[12px] text-ink-3">No treasury transfers recorded.</td></tr> : null}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              </div>
            )}
          </TabsContent>

          <TabsContent value="audit" className="m-0">
            <div className="overflow-x-auto">
              <table className="dt min-w-[720px]">
                <thead>
                  <tr>
                    <th className="pl-3">Action</th>
                    <th>Target</th>
                    <th>Actor</th>
                    <th className="pr-3 text-right">When</th>
                  </tr>
                </thead>
                <tbody>
                  {data.audit.map((event) => (
                    <tr key={event.id}>
                      <td className="pl-3 text-[11px] text-ink-2">{event.action}</td>
                      <td className="text-[10px] text-ink-3">{event.targetType ?? "—"} · {event.targetId?.slice(0, 14) ?? "—"}</td>
                      <td className="num text-[10px] text-ink-3">{event.actorId?.slice(0, 8) ?? "system"}</td>
                      <td className="num pr-3 text-right text-[10px] text-ink-3">{new Date(event.createdAt).toLocaleString("en-US", { hour12: false })}</td>
                    </tr>
                  ))}
                  {data.audit.length === 0 ? <tr><td colSpan={4} className="px-3 py-8 text-center text-[12px] text-ink-3">No audit events.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-ink-3">{label}</span>
      <span className="num text-ink-2">{value}</span>
    </div>
  );
}
