"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Ban, RefreshCw } from "lucide-react";
import { getChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Panel } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Order {
  id: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string | null;
  side: "buy" | "sell";
  type: string;
  triggerPriceUsd: number;
  amount: string;
  amountKind: string;
  status: string;
  slippageBps: number;
  walletAddress: string;
  expiresAt: string | null;
  failureReason: string | null;
  txHash: string | null;
  createdAt: string;
}

const STATUS_TONE: Record<string, string> = {
  active: "border-up/30 text-up",
  triggered: "border-warn/30 text-warn",
  executing: "border-warn/30 text-warn",
  filled: "border-up/30 text-up",
  cancelled: "border-line text-ink-3",
  expired: "border-line text-ink-3",
  failed: "border-down/30 text-down",
};

export function OrdersPanel({ compact = false }: { compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["orders"],
    queryFn: () => api<{ orders: Order[]; note: string }>("/api/v1/orders"),
    refetchInterval: 60_000,
  });

  const cancel = async (id: string) => {
    setBusy(id);
    try {
      await api(`/api/v1/orders?id=${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "cancel" }),
      });
      toast.success("Order cancelled");
      void query.refetch();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const orders = query.data?.orders ?? [];
  const visible = compact ? orders.slice(0, 6) : orders;

  return (
    <Panel
      title="Advanced orders"
      action={
        <Button variant="ghost" size="icon-sm" onClick={() => void query.refetch()} aria-label="Refresh orders">
          <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
        </Button>
      }
      dense
    >
      {query.error ? (
        <p className="px-3 py-2 text-[12px] text-down">{errorMessage(query.error)}</p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="dt min-w-[760px]">
          <thead>
            <tr>
              <th className="pl-3">Type</th>
              <th>Token</th>
              <th className="text-right">Trigger</th>
              <th className="text-right">Amount</th>
              <th>Status</th>
              <th>Wallet</th>
              <th className="pr-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {query.isLoading ? (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-[12px] text-ink-3">Loading orders…</td></tr>
            ) : null}
            {!query.isLoading && visible.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-[12px] text-ink-3">
                  No orders. Create one from a token&apos;s trade panel. Stored orders do not hold funds.
                </td>
              </tr>
            ) : null}
            {visible.map((order) => (
              <tr key={order.id}>
                <td className="pl-3">
                  <span className={cn("text-[11px] font-medium uppercase", order.side === "buy" ? "text-up" : "text-down")}>{order.side}</span>
                  <span className="ml-1.5 text-[11px] text-ink-2">{order.type.replace(/_/g, " ")}</span>
                </td>
                <td className="text-[11px]">
                  <Link href={`/trade/${order.chain}/${order.tokenAddress}`} className="hover:text-brand-bright">
                    {order.tokenSymbol ?? shortAddress(order.tokenAddress, 5, 4)}
                  </Link>
                  <span className="ml-1.5 text-[10px] uppercase text-ink-3">{getChain(order.chain)?.shortName ?? order.chain}</span>
                </td>
                <td className="num text-right text-[11px] text-ink-2">${order.triggerPriceUsd}</td>
                <td className="num text-right text-[11px] text-ink-2">{order.amount} {order.amountKind}</td>
                <td>
                  <Badge variant="outline" className={cn("text-[10px]", STATUS_TONE[order.status] ?? "text-ink-3")}>{order.status}</Badge>
                  {order.failureReason ? <div className="max-w-[160px] truncate text-[10px] text-down">{order.failureReason}</div> : null}
                </td>
                <td className="num text-[10px] text-ink-3">{shortAddress(order.walletAddress, 4, 4)}</td>
                <td className="pr-3 text-right">
                  {order.status === "active" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 gap-1 px-1.5 text-[10px] text-ink-3 hover:text-down"
                      onClick={() => void cancel(order.id)}
                      disabled={busy === order.id}
                    >
                      <Ban className="h-3 w-3" /> Cancel
                    </Button>
                  ) : (
                    <span className="text-[10px] text-ink-3">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">
        {query.data?.note ?? "Orders require the automation worker to trigger. Nothing executes from this browser after you close it."}
      </p>
    </Panel>
  );
}
