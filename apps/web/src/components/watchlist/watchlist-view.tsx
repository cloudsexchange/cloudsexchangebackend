"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BellRing,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { getChain, riskLevelLabel, shortAddress, type RiskLevel } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { Change, Price, TokenAvatar } from "@/components/common/format";
import { Sparkline } from "@/components/common/sparkline";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface WatchItem {
  id: string;
  chain: string;
  tokenAddress: string;
  symbol: string | null;
  name: string | null;
  note: string | null;
  addedPriceUsd: number | null;
  listId: string | null;
  position: number;
  createdAt: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24h: number | null;
  txns24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  holders: number | null;
  riskScore: number | null;
  riskLevel: string | null;
  sparkline: number[];
  imageUrl: string | null;
  chainName: string;
}

interface WatchList {
  id: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

type AlertKind = "price_above" | "price_below" | "market_cap_above" | "volume_above";

interface WatchAlert {
  id: string;
  watchId: string;
  kind: AlertKind;
  threshold: number;
  enabled: boolean;
  lastTriggeredAt: string | null;
  lastObservedValue: number | null;
  createdAt: string;
  updatedAt: string;
}

interface WatchAlertEvent {
  id: string;
  alertId: string;
  watchId: string;
  kind: AlertKind;
  threshold: number;
  observedValue: number;
  message: string;
  createdAt: string;
}

interface WatchlistResponse {
  watches: WatchItem[];
  lists: WatchList[];
  alerts: WatchAlert[];
  events: WatchAlertEvent[];
  notes: string[];
}

const ALERT_KINDS: { id: AlertKind; label: string }[] = [
  { id: "price_above", label: "Price above" },
  { id: "price_below", label: "Price below" },
  { id: "market_cap_above", label: "Market cap above" },
  { id: "volume_above", label: "24h volume above" },
];

const DEFAULT_LIST = "default";
const ALL_LIST = "all";

const compactUsd = (value: number | null) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const trim = (formatted: string, suffix: "K" | "M" | "B") =>
    formatted.replace(/\.0(K|M|B)$/, suffix);
  if (abs >= 1_000_000_000) return `${sign}${trim(`$${(abs / 1_000_000_000).toFixed(1)}B`, "B")}`;
  if (abs >= 1_000_000) return `${sign}${trim(`$${(abs / 1_000_000).toFixed(1)}M`, "M")}`;
  if (abs >= 1_000) return `${sign}${trim(`$${(abs / 1_000).toFixed(1)}K`, "K")}`;
  return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
};

const compactCount = (value: number | null) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
};

const priceLabel = (value: number | null) => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value >= 1000 ? 2 : 4 })}`;
  const digits = Math.min(10, Math.max(4, Math.floor(-Math.log10(Math.max(value, 1e-12))) + 3));
  return `$${value.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "")}`;
};

const riskTone = (level: string | null) => {
  switch ((level ?? "").toLowerCase()) {
    case "low":
      return "border-up/30 bg-up/10 text-up";
    case "moderate":
      return "border-warn/30 bg-warn/10 text-warn";
    case "elevated":
      return "border-warn/40 bg-warn/15 text-warn";
    case "high":
    case "critical":
      return "border-down/30 bg-down/10 text-down";
    default:
      return "border-line bg-elevated text-ink-3";
  }
};

export function WatchlistView() {
  const queryClient = useQueryClient();
  const [activeList, setActiveList] = useState<string>(ALL_LIST);
  const [alertWatch, setAlertWatch] = useState<WatchItem | null>(null);
  const [alertKind, setAlertKind] = useState<AlertKind>("price_above");
  const [alertThreshold, setAlertThreshold] = useState("");
  const [listDialog, setListDialog] = useState<{ mode: "create" } | { mode: "rename"; list: WatchList } | null>(null);
  const [listName, setListName] = useState("");
  const [showEvents, setShowEvents] = useState(false);

  const query = useQuery({
    queryKey: ["watchlist"],
    queryFn: () => api<WatchlistResponse>("/api/v1/watchlist"),
    refetchInterval: 30_000,
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["watchlist"] });

  const remove = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean }>(`/api/v1/watchlist?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.success("Removed from watchlist");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const reorder = useMutation({
    mutationFn: (order: { id: string; listId: string | null; position: number }[]) =>
      api<{ ok: boolean }>("/api/v1/watchlist", {
        method: "PATCH",
        body: JSON.stringify({ order }),
      }),
    onSuccess: invalidate,
    onError: (error) => {
      toast.error(errorMessage(error));
      invalidate();
    },
  });

  const saveList = useMutation({
    mutationFn: async (input: { mode: "create" | "rename"; id?: string; name: string }) => {
      if (input.mode === "create") {
        return api<{ list: WatchList }>("/api/v1/watchlist/lists", {
          method: "POST",
          body: JSON.stringify({ name: input.name }),
        });
      }
      return api<{ list: WatchList }>("/api/v1/watchlist/lists", {
        method: "PATCH",
        body: JSON.stringify({ id: input.id, name: input.name }),
      });
    },
    onSuccess: (result) => {
      invalidate();
      setListDialog(null);
      setListName("");
      if (result.list?.id) setActiveList(result.list.id);
      toast.success("Watchlist saved");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const deleteList = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean }>(`/api/v1/watchlist/lists?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: (_data, id) => {
      if (activeList === id) setActiveList(DEFAULT_LIST);
      invalidate();
      toast.success("Watchlist deleted; its tokens moved to Default");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const createAlert = useMutation({
    mutationFn: (input: { watchId: string; kind: AlertKind; threshold: number }) =>
      api<{ alert: WatchAlert }>("/api/v1/watchlist/alerts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      setAlertThreshold("");
      invalidate();
      toast.success("Alert created");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const updateAlert = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) =>
      api<{ alert: WatchAlert }>("/api/v1/watchlist/alerts", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    onSuccess: invalidate,
    onError: (error) => {
      toast.error(errorMessage(error));
      invalidate();
    },
  });

  const deleteAlert = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean }>(`/api/v1/watchlist/alerts?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.success("Alert removed");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const watches = query.data?.watches ?? [];
  const lists = query.data?.lists ?? [];
  const alerts = query.data?.alerts ?? [];
  const events = query.data?.events ?? [];

  const listKeyOf = (watch: WatchItem) => watch.listId ?? DEFAULT_LIST;

  const visible = useMemo(() => {
    const filtered = watches.filter((watch) => {
      if (activeList === ALL_LIST) return true;
      return listKeyOf(watch) === activeList;
    });
    return [...filtered].sort(
      (a, b) =>
        (a.position ?? 0) - (b.position ?? 0) ||
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [watches, activeList]);

  const watchById = useMemo(() => new Map(watches.map((watch) => [watch.id, watch])), [watches]);
  const alertsByWatch = useMemo(() => {
    const map = new Map<string, WatchAlert[]>();
    for (const alert of alerts) {
      const list = map.get(alert.watchId) ?? [];
      list.push(alert);
      map.set(alert.watchId, list);
    }
    return map;
  }, [alerts]);

  // Drop a stale list selection if the list was deleted elsewhere.
  const activeIsValid =
    activeList === ALL_LIST || activeList === DEFAULT_LIST || lists.some((list) => list.id === activeList);
  const effectiveList = activeIsValid ? activeList : ALL_LIST;

  const moveWatch = (watch: WatchItem, direction: -1 | 1) => {
    const index = visible.findIndex((item) => item.id === watch.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= visible.length) return;
    const next = [...visible];
    [next[index], next[target]] = [next[target], next[index]];
    reorder.mutate(
      next.map((item, position) => ({ id: item.id, listId: item.listId, position })),
    );
  };

  const changeList = (watch: WatchItem, value: string) => {
    const targetListId = value === DEFAULT_LIST ? null : value;
    if ((watch.listId ?? null) === targetListId) return;
    const targetItems = watches
      .filter((item) => (item.listId ?? null) === targetListId && item.id !== watch.id)
      .sort(
        (a, b) =>
          (a.position ?? 0) - (b.position ?? 0) ||
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    reorder.mutate(
      [...targetItems, watch].map((item, position) => ({
        id: item.id,
        listId: targetListId,
        position,
      })),
    );
  };

  const openAlerts = (watch: WatchItem) => {
    setAlertWatch(watch);
    setAlertKind("price_above");
    setAlertThreshold(watch.priceUsd != null ? String(watch.priceUsd) : "");
  };

  const submitList = () => {
    const name = listName.trim();
    if (!name) {
      toast.error("Enter a watchlist name.");
      return;
    }
    if (!listDialog) return;
    saveList.mutate({
      mode: listDialog.mode,
      name,
      id: listDialog.mode === "rename" ? listDialog.list.id : undefined,
    });
  };

  const submitAlert = () => {
    if (!alertWatch) return;
    const threshold = Number(alertThreshold);
    if (!Number.isFinite(threshold) || threshold <= 0) {
      toast.error("Enter a threshold greater than 0.");
      return;
    }
    const unit = alertKind === "market_cap_above" || alertKind === "volume_above" ? "USD" : "USD price";
    if (!window.confirm(`Create alert when ${alertKind === "price_above" ? "price rises above" : alertKind === "price_below" ? "price falls below" : alertKind === "market_cap_above" ? "market cap is above" : "24h volume is above"} $${threshold.toLocaleString("en-US")} ${unit} for ${alertWatch.symbol ?? "this token"}?`)) {
      return;
    }
    createAlert.mutate({ watchId: alertWatch.id, kind: alertKind, threshold });
  };

  const activeWatchAlerts = alertWatch ? alertsByWatch.get(alertWatch.id) ?? [] : [];
  const orderedLists = [...lists].sort((a, b) => a.position - b.position);
  const defaultCount = watches.filter((watch) => !watch.listId).length;

  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveList(ALL_LIST)}
              aria-pressed={effectiveList === ALL_LIST}
              className={cn(
                "focus-ring rounded-lg px-2 py-1 text-[11.5px]",
                effectiveList === ALL_LIST ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
              )}
            >
              All ({watches.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveList(DEFAULT_LIST)}
              aria-pressed={effectiveList === DEFAULT_LIST}
              className={cn(
                "focus-ring rounded-lg px-2 py-1 text-[11.5px]",
                effectiveList === DEFAULT_LIST ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
              )}
            >
              Default ({defaultCount})
            </button>
            {orderedLists.map((list) => (
              <button
                key={list.id}
                type="button"
                onClick={() => setActiveList(list.id)}
                aria-pressed={effectiveList === list.id}
                className={cn(
                  "focus-ring rounded-lg px-2 py-1 text-[11.5px]",
                  effectiveList === list.id ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
                )}
              >
                {list.name} ({watches.filter((watch) => watch.listId === list.id).length})
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {effectiveList !== ALL_LIST && effectiveList !== DEFAULT_LIST ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-[11px]"
                  onClick={() => {
                    const list = orderedLists.find((item) => item.id === effectiveList);
                    if (!list) return;
                    setListName(list.name);
                    setListDialog({ mode: "rename", list });
                  }}
                >
                  <Pencil className="h-3 w-3" /> Rename
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-[11px] text-down hover:text-down"
                  onClick={() => {
                    const list = orderedLists.find((item) => item.id === effectiveList);
                    if (!list) return;
                    if (window.confirm(`Delete "${list.name}"? Its tokens move to Default.`)) deleteList.mutate(list.id);
                  }}
                >
                  <Trash2 className="h-3 w-3" /> Delete
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => {
                setListName("");
                setListDialog({ mode: "create" });
              }}
            >
              <FolderPlus className="h-3 w-3" /> New list
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => void query.refetch()}
            >
              <RefreshCw className={cn("h-3 w-3", query.isFetching && "animate-spin")} /> Refresh
            </Button>
          </div>
        </div>

        {query.isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-11 animate-pulse rounded-lg bg-elevated" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="px-4 py-10 text-center">
            <p className="text-[12px] text-down">{errorMessage(query.error)}</p>
            <Button size="sm" variant="outline" className="mt-2 h-7 text-[11px]" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-[13px] font-medium text-ink-2">
              {watches.length === 0
                ? "No watched tokens yet"
                : effectiveList === ALL_LIST
                  ? "No watched tokens yet"
                  : "This watchlist is empty"}
            </p>
            <p className="mt-1 text-[12px] text-ink-3">
              {watches.length === 0
                ? "Star any token in Trade to track it here. Lists and alerts sync to your account across devices."
                : "Move a token into this list from the list selector on any row."}
            </p>
            {watches.length === 0 ? (
              <Button asChild size="sm" className="mt-4">
                <Link href="/trade">Open Trade</Link>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="dt min-w-[1560px]">
              <thead>
                <tr>
                  <th className="pl-3">Token</th>
                  <th>Chain</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Mkt cap</th>
                  <th className="text-right">24h</th>
                  <th className="text-right">Volume 24h</th>
                  <th className="text-right">Liquidity</th>
                  <th className="text-right">Txns 24h</th>
                  <th className="text-right">Buys</th>
                  <th className="text-right">Sells</th>
                  <th className="text-right">Holders</th>
                  <th className="text-right">Risk</th>
                  <th className="text-center">Trend</th>
                  <th>List</th>
                  <th className="pr-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((watch, index) => {
                  const chain = getChain(watch.chain);
                  const watchAlerts = alertsByWatch.get(watch.id) ?? [];
                  const canReorder = effectiveList !== ALL_LIST;
                  return (
                    <tr key={watch.id}>
                      <td className="pl-3">
                        <div className="flex items-center gap-2">
                          <TokenAvatar
                            symbol={watch.symbol}
                            imageUrl={watch.imageUrl}
                            address={watch.tokenAddress}
                            chain={watch.chain}
                            size={24}
                          />
                          <div className="min-w-0">
                            <Link
                              href={`/trade/${watch.chain}/${watch.tokenAddress}`}
                              className="flex items-center gap-1 text-[12px] font-medium text-ink hover:text-brand-bright"
                            >
                              <span className="truncate">{watch.symbol ?? shortAddress(watch.tokenAddress, 4, 4)}</span>
                              <ExternalLink className="h-2.5 w-2.5 shrink-0 text-ink-3" />
                            </Link>
                            <div className="max-w-[150px] truncate text-[10px] text-ink-3" title={watch.name ?? watch.tokenAddress}>
                              {watch.name ?? shortAddress(watch.tokenAddress, 4, 4)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-[11px] text-ink-2">{watch.chainName}</td>
                      <td className="num text-right text-[11.5px] text-ink" title={watch.priceUsd != null ? `$${watch.priceUsd}` : undefined}>
                        {watch.priceUsd != null ? <Price value={watch.priceUsd} /> : <span className="text-ink-3">—</span>}
                        {watch.addedPriceUsd != null && watch.priceUsd != null && watch.addedPriceUsd > 0 ? (
                          <div
                            className={cn(
                              "text-[9.5px]",
                              watch.priceUsd >= watch.addedPriceUsd ? "text-up" : "text-down",
                            )}
                            title={`Added at ${priceLabel(watch.addedPriceUsd)}`}
                          >
                            {watch.priceUsd >= watch.addedPriceUsd ? "+" : ""}
                            {(((watch.priceUsd - watch.addedPriceUsd) / watch.addedPriceUsd) * 100).toFixed(2)}% since add
                          </div>
                        ) : null}
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">{compactUsd(watch.marketCapUsd)}</td>
                      <td className="num text-right text-[11px]">
                        <Change value={watch.change24h} />
                      </td>
                      <td className="num text-right text-[11px] text-ink-2">{compactUsd(watch.volume24hUsd)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{compactUsd(watch.liquidityUsd)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{compactCount(watch.txns24h)}</td>
                      <td className="num text-right text-[11px] text-up">{compactCount(watch.buys24h)}</td>
                      <td className="num text-right text-[11px] text-down">{compactCount(watch.sells24h)}</td>
                      <td className="num text-right text-[11px] text-ink-2">{compactCount(watch.holders)}</td>
                      <td className="text-right">
                        {watch.riskScore != null ? (
                          <span
                            className={cn(
                              "num inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
                              riskTone(watch.riskLevel),
                            )}
                            title={`Risk score ${watch.riskScore}/100 (0 no observed risk, 100 severe observed risk)${watch.riskLevel ? ` · ${riskLevelLabel(watch.riskLevel as RiskLevel)}` : ""}`}
                          >
                            {watch.riskScore}
                            {watch.riskLevel ? ` ${riskLevelLabel(watch.riskLevel as RiskLevel)}` : ""}
                          </span>
                        ) : (
                          <span className="text-[10px] text-ink-3" title="No security report available yet">—</span>
                        )}
                      </td>
                      <td className="text-center">
                        <div className="inline-flex justify-center">
                          <Sparkline points={watch.sparkline} positive={watch.change24h == null ? null : watch.change24h >= 0} className="h-6 w-16" />
                        </div>
                      </td>
                      <td>
                        <select
                          value={watch.listId ?? DEFAULT_LIST}
                          onChange={(event) => changeList(watch, event.target.value)}
                          aria-label={`List for ${watch.symbol ?? "token"}`}
                          className="focus-ring h-7 max-w-[110px] rounded-md border border-line bg-panel px-1.5 text-[10.5px] text-ink-2 outline-none"
                        >
                          <option value={DEFAULT_LIST}>Default</option>
                          {orderedLists.map((list) => (
                            <option key={list.id} value={list.id}>{list.name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="pr-3">
                        <div className="flex items-center justify-end gap-0.5">
                          {canReorder ? (
                            <>
                              <button
                                type="button"
                                onClick={() => moveWatch(watch, -1)}
                                disabled={index === 0 || reorder.isPending}
                                aria-label={`Move ${watch.symbol ?? "token"} up`}
                                className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveWatch(watch, 1)}
                                disabled={index === visible.length - 1 || reorder.isPending}
                                aria-label={`Move ${watch.symbol ?? "token"} down`}
                                className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => openAlerts(watch)}
                            aria-label={`Manage alerts for ${watch.symbol ?? "token"}`}
                            className={cn(
                              "relative rounded p-1 hover:bg-hover",
                              watchAlerts.some((alert) => alert.enabled) ? "text-brand-bright" : "text-ink-3 hover:text-ink",
                            )}
                          >
                            {watchAlerts.length > 0 ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                            {watchAlerts.length > 0 ? (
                              <span className="absolute -right-0.5 -top-0.5 grid h-3 min-w-3 place-items-center rounded-full bg-brand px-0.5 text-[8px] font-semibold text-white">
                                {watchAlerts.length}
                              </span>
                            ) : null}
                          </button>
                          <Link
                            href={`/trade/${watch.chain}/${watch.tokenAddress}`}
                            className="rounded p-1 text-ink-3 hover:bg-hover hover:text-brand-bright"
                            aria-label={`Open ${watch.symbol ?? "token"} in Trade`}
                            title="Open in Trade"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${watch.symbol ?? "token"} from watchlist`}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(watch.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-ink-3 hover:text-down" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-ink-3">
        <span>
          {chainNote(query.data?.notes)}
        </span>
        <span className="num">{watches.length} tokens · {alerts.length} alerts</span>
      </div>

      <div className="panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowEvents((value) => !value)}
          className="flex w-full items-center justify-between px-3 py-2 text-left"
          aria-expanded={showEvents}
        >
          <span className="text-[11.5px] font-medium text-ink">Alert history ({events.length})</span>
          {showEvents ? <ChevronUp className="h-3.5 w-3.5 text-ink-3" /> : <ChevronDown className="h-3.5 w-3.5 text-ink-3" />}
        </button>
        {showEvents ? (
          events.length === 0 ? (
            <div className="border-t border-line px-3 py-4 text-[11px] text-ink-3">
              No alerts have triggered yet. Alerts are evaluated by the background worker and create events plus notifications.
            </div>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {events.slice(0, 30).map((event) => {
                const watch = watchById.get(event.watchId);
                return (
                  <li key={event.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-[11px]">
                    <Badge variant="outline" className="text-[9px]">{ALERT_KINDS.find((kind) => kind.id === event.kind)?.label ?? event.kind}</Badge>
                    <Link
                      href={watch ? `/trade/${watch.chain}/${watch.tokenAddress}` : "/watchlist"}
                      className="font-medium text-ink hover:text-brand-bright"
                    >
                      {watch?.symbol ?? shortAddress(watch?.tokenAddress ?? event.watchId, 4, 4)}
                    </Link>
                    <span className="min-w-0 flex-1 truncate text-ink-3">{event.message}</span>
                    <span className="num text-[10px] text-ink-3" suppressHydrationWarning>
                      {new Date(event.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </div>

      {/* New / rename list dialog */}
      <Dialog open={listDialog !== null} onOpenChange={(open) => { if (!open) { setListDialog(null); setListName(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[14px]">
              {listDialog?.mode === "rename" ? "Rename watchlist" : "New watchlist"}
            </DialogTitle>
            <DialogDescription className="text-[11.5px] text-ink-3">
              Custom lists sync to your account and are stored server-side.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="watchlist-name" className="text-[10px] uppercase tracking-wide text-ink-3">Name</Label>
            <Input
              id="watchlist-name"
              value={listName}
              onChange={(event) => setListName(event.target.value.slice(0, 60))}
              onKeyDown={(event) => { if (event.key === "Enter") submitList(); }}
              placeholder="e.g. Solana memes, Long-term"
              autoFocus
              className="h-8 text-[12px]"
            />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => { setListDialog(null); setListName(""); }}>Cancel</Button>
            <Button size="sm" onClick={submitList} disabled={saveList.isPending || !listName.trim()}>
              {saveList.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {listDialog?.mode === "rename" ? "Rename" : "Create list"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Alert manager dialog */}
      <Dialog open={alertWatch !== null} onOpenChange={(open) => { if (!open) setAlertWatch(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[14px]">
              <BellRing className="h-4 w-4 text-brand-bright" />
              Alerts for {alertWatch?.symbol ?? "token"}
            </DialogTitle>
            <DialogDescription className="text-[11.5px] leading-relaxed text-ink-3">
              Conditions are checked by the background worker using live prices, market cap, and 24h volume. Triggered
              alerts create a notification and appear in alert history. Current price: {priceLabel(alertWatch?.priceUsd ?? null)} · mcap {compactUsd(alertWatch?.marketCapUsd ?? null)} · 24h vol {compactUsd(alertWatch?.volume24hUsd ?? null)}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="rounded-lg border border-line bg-surface/60 p-2.5">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-ink-3">Add alert</div>
              <div className="grid grid-cols-[minmax(0,1fr)_110px_auto] items-end gap-2">
                <label className="space-y-1 text-[10px] font-medium text-ink-3">
                  Condition
                  <Select value={alertKind} onValueChange={(value) => setAlertKind(value as AlertKind)}>
                    <SelectTrigger className="h-8 text-[11.5px]" aria-label="Alert condition"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {ALERT_KINDS.map((kind) => (
                        <SelectItem key={kind.id} value={kind.id}>{kind.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="space-y-1 text-[10px] font-medium text-ink-3">
                  Threshold (USD)
                  <Input
                    value={alertThreshold}
                    onChange={(event) => setAlertThreshold(event.target.value.replace(/[^0-9.eE+-]/g, ""))}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-8 text-[11.5px]"
                    aria-label="Alert threshold in USD"
                  />
                </label>
                <Button
                  size="sm"
                  className="h-8 text-[11.5px]"
                  onClick={submitAlert}
                  disabled={createAlert.isPending || !alertThreshold.trim() || alertWatch == null}
                >
                  {createAlert.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Add
                </Button>
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
                Thresholds use USD for every condition (market cap and 24h volume in dollars, price in USD per token).
              </p>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
                Existing alerts ({activeWatchAlerts.length})
              </div>
              {activeWatchAlerts.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-2.5 py-3 text-[11px] text-ink-3">
                  No alerts for this token yet.
                </p>
              ) : (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {activeWatchAlerts.map((alert) => (
                    <li key={alert.id} className="flex items-center gap-2 px-2.5 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] text-ink">
                          {ALERT_KINDS.find((kind) => kind.id === alert.kind)?.label ?? alert.kind}{" "}
                          <span className="num">${alert.threshold.toLocaleString("en-US", { maximumFractionDigits: 8 })}</span>
                        </div>
                        <div className="text-[10px] text-ink-3">
                          {alert.lastTriggeredAt
                            ? `Last triggered ${new Date(alert.lastTriggeredAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                            : "Not triggered yet"}
                          {alert.lastObservedValue != null
                            ? ` · last observed $${alert.lastObservedValue.toLocaleString("en-US", { maximumFractionDigits: 8 })}`
                            : ""}
                        </div>
                      </div>
                      <label className="flex items-center gap-1.5 text-[10px] text-ink-3">
                        <input
                          type="checkbox"
                          checked={alert.enabled}
                          disabled={updateAlert.isPending}
                          onChange={(event) => updateAlert.mutate({ id: alert.id, enabled: event.target.checked })}
                          className="h-3.5 w-3.5 accent-[var(--brand)]"
                          aria-label={`Enable alert ${alert.kind} $${alert.threshold}`}
                        />
                        Enabled
                      </label>
                      <button
                        type="button"
                        onClick={() => deleteAlert.mutate(alert.id)}
                        className="rounded p-1 text-ink-3 hover:bg-hover hover:text-down"
                        aria-label={`Delete alert ${alert.kind} $${alert.threshold}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setAlertWatch(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function chainNote(notes: string[] | undefined): string {
  return notes?.[0] ?? "Market metrics come from live providers; unavailable values show a dash.";
}
