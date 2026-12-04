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
