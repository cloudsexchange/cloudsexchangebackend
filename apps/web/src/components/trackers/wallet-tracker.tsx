"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  ChevronDown,
  ChevronUp,
  Coins,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Radar,
  RefreshCw,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { CHAINS, isAddressForChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import type { WalletBalances } from "@/lib/balances";
import type { TrackedActivity } from "@/app/api/v1/trackers/route";

type EntityType = "wallet" | "token" | "trader";

interface Tracker {
  id: string;
  userId: string;
  entityType: EntityType;
  chain: string;
  address: string;
  label: string | null;
  conditions: Record<string, unknown>;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastValue: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface TrackerEvent {
  id: string;
  trackerId: string;
  entityType: EntityType;
  chain: string;
  address: string;
  kind: string;
  message: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface TrackersResponse {
  trackers: Tracker[];
  events: TrackerEvent[];
  requiresAuth?: boolean;
}

const MARKET_CHAINS = CHAINS.filter((chain) => chain.marketNetwork !== null && chain.family !== "tron");

const ENTITY_TABS: { id: EntityType; label: string; icon: typeof Wallet }[] = [
  { id: "wallet", label: "Wallet", icon: Wallet },
  { id: "token", label: "Token", icon: Coins },
  { id: "trader", label: "Trader", icon: UserRound },
];

interface ConditionForm {
  swapsOnly: boolean;
  minSolMovement: string;
  priceAbove: string;
  priceBelow: string;
  marketCapAbove: string;
  marketCapBelow: string;
  volumeAbove: string;
  change24hAbove: string;
  change24hBelow: string;
  newTrades: boolean;
  newCallouts: boolean;
}

const EMPTY_CONDITION_FORM: ConditionForm = {
  swapsOnly: true,
  minSolMovement: "",
  priceAbove: "",
  priceBelow: "",
  marketCapAbove: "",
  marketCapBelow: "",
  volumeAbove: "",
  change24hAbove: "",
  change24hBelow: "",
  newTrades: true,
  newCallouts: true,
};

const conditionFormFrom = (entityType: EntityType, conditions: Record<string, unknown>): ConditionForm => {
  const numText = (key: string) => {
    const value = conditions[key];
    return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  };
  if (entityType === "wallet") {
    return {
      ...EMPTY_CONDITION_FORM,
      swapsOnly: conditions.swapsOnly !== false,
      minSolMovement: numText("minSolMovement"),
    };
  }
  if (entityType === "token") {
    return {
      ...EMPTY_CONDITION_FORM,
      priceAbove: numText("priceAbove"),
      priceBelow: numText("priceBelow"),
      marketCapAbove: numText("marketCapAbove"),
      marketCapBelow: numText("marketCapBelow"),
      volumeAbove: numText("volumeAbove"),
      change24hAbove: numText("change24hAbove"),
      change24hBelow: numText("change24hBelow"),
    };
  }
  return {
    ...EMPTY_CONDITION_FORM,
    newTrades: conditions.newTrades !== false,
    newCallouts: conditions.newCallouts !== false,
  };
};

const conditionPayload = (entityType: EntityType, form: ConditionForm): Record<string, unknown> | string => {
  const numberField = (key: keyof ConditionForm, label: string): { ok: true; value?: number } | { ok: false; error: string } => {
    const raw = String(form[key] ?? "").trim();
    if (!raw) return { ok: true };
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return { ok: false, error: `${label} must be a number.` };
    if (parsed <= 0 && key !== "change24hAbove" && key !== "change24hBelow") {
      return { ok: false, error: `${label} must be greater than 0.` };
    }
    return { ok: true, value: parsed };
  };

  if (entityType === "wallet") {
    const movement = numberField("minSolMovement", "Minimum SOL movement");
    if (!movement.ok) return movement.error;
    const minSolMovement = movement.value;
    return {
      swapsOnly: form.swapsOnly,
      ...(minSolMovement != null ? { minSolMovement } : {}),
    };
  }
  if (entityType === "trader") {
    if (!form.newTrades && !form.newCallouts) return "Choose at least one activity to watch.";
    return { newTrades: form.newTrades, newCallouts: form.newCallouts };
  }

  const fields: { key: keyof ConditionForm; label: string }[] = [
    { key: "priceAbove", label: "Price above" },
    { key: "priceBelow", label: "Price below" },
    { key: "marketCapAbove", label: "Market cap above" },
    { key: "marketCapBelow", label: "Market cap below" },
    { key: "volumeAbove", label: "24h volume above" },
    { key: "change24hAbove", label: "24h change above" },
    { key: "change24hBelow", label: "24h change below" },
  ];
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const result = numberField(field.key, field.label);
    if (!result.ok) return result.error;
    if (result.value != null) out[field.key] = result.value;
  }
  if (Object.keys(out).length === 0) return "Add at least one alert condition.";
  return out;
};

const fmtUsd = (value: unknown) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${abs.toPrecision(4)}`;
};

const conditionSummary = (tracker: Tracker): string => {
  const c = tracker.conditions ?? {};
  if (tracker.entityType === "wallet") {
    const parts: string[] = [];
    parts.push(c.swapsOnly === false ? "Any new transaction" : "New swaps");
    if (typeof c.minSolMovement === "number") parts.push(`SOL movement ≥ ${c.minSolMovement}`);
    return parts.join(" · ");
  }
  if (tracker.entityType === "trader") {
    const parts: string[] = [];
    if (c.newTrades !== false) parts.push("New trades");
    if (c.newCallouts !== false) parts.push("New callouts");
    return parts.join(" · ");
  }
  const parts: string[] = [];
  if (typeof c.priceAbove === "number") parts.push(`Price ≥ ${fmtUsd(c.priceAbove)}`);
  if (typeof c.priceBelow === "number") parts.push(`Price ≤ ${fmtUsd(c.priceBelow)}`);
  if (typeof c.marketCapAbove === "number") parts.push(`MCap ≥ ${fmtUsd(c.marketCapAbove)}`);
  if (typeof c.marketCapBelow === "number") parts.push(`MCap ≤ ${fmtUsd(c.marketCapBelow)}`);
  if (typeof c.volumeAbove === "number") parts.push(`24h vol ≥ ${fmtUsd(c.volumeAbove)}`);
  if (typeof c.change24hAbove === "number") parts.push(`24h change ≥ ${c.change24hAbove}%`);
  if (typeof c.change24hBelow === "number") parts.push(`24h change ≤ ${c.change24hBelow}%`);
  return parts.join(" · ");
};

function timeAgo(iso: string | number | null): string {
  if (!iso) return "—";
  const ms = typeof iso === "number" ? iso * 1000 : new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "—";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ConditionFields({
  entityType,
  form,
  onChange,
}: {
  entityType: EntityType;
  form: ConditionForm;
  onChange: (next: ConditionForm) => void;
}) {
  const set = <K extends keyof ConditionForm>(key: K, value: ConditionForm[K]) =>
    onChange({ ...form, [key]: value });
  const numberInput = (key: keyof ConditionForm, placeholder: string, label: string) => (
    <label className="space-y-1 text-[10px] font-medium text-ink-3">
      {label}
      <Input
        value={String(form[key] ?? "")}
        onChange={(event) => set(key, event.target.value.replace(/[^0-9.eE+-]/g, "") as never)}
        inputMode="decimal"
        placeholder={placeholder}
        className="h-8 text-[11.5px]"
        aria-label={label}
      />
    </label>
  );

  if (entityType === "wallet") {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex h-8 items-center gap-1.5 text-[11px] text-ink-2">
          <input
            type="checkbox"
            checked={form.swapsOnly}
            onChange={(event) => set("swapsOnly", event.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--brand)]"
          />
          Swaps only (otherwise any new transaction)
        </label>
        <div className="w-44">{numberInput("minSolMovement", "optional", "Min SOL movement")}</div>
      </div>
    );
  }
  if (entityType === "trader") {
    return (
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-1.5 text-[11px] text-ink-2">
          <input
            type="checkbox"
            checked={form.newTrades}
            onChange={(event) => set("newTrades", event.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--brand)]"
          />
          New confirmed trades
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-2">
          <input
            type="checkbox"
            checked={form.newCallouts}
            onChange={(event) => set("newCallouts", event.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--brand)]"
          />
          New callouts
        </label>
      </div>
    );
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {numberInput("priceAbove", "e.g. 0.005", "Price above ($)")}
      {numberInput("priceBelow", "e.g. 0.001", "Price below ($)")}
      {numberInput("marketCapAbove", "e.g. 1000000", "Market cap above ($)")}
      {numberInput("marketCapBelow", "e.g. 500000", "Market cap below ($)")}
      {numberInput("volumeAbove", "e.g. 250000", "24h volume above ($)")}
      {numberInput("change24hAbove", "e.g. 25", "24h change above (%)")}
      {numberInput("change24hBelow", "e.g. -15", "24h change below (%)")}
    </div>
  );
}

function WalletActivityPanel({ chain, address }: { chain: string; address: string }) {
  const balances = useQuery({
    queryKey: ["tracker-balances", chain, address],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${chain}&address=${address}`),
    staleTime: 30_000,
    retry: false,
  });
  const activity = useQuery({
    queryKey: ["tracker-activity", chain, address],
    queryFn: () =>
      api<{ transactions: TrackedActivity[]; note?: string; configured?: boolean }>(
        `/api/v1/trackers?chain=${chain}&address=${address}`,
      ),
    staleTime: 30_000,
    retry: 1,
  });

  const native = balances.data?.native;
  const topTokens = (balances.data?.tokens ?? [])
    .filter((t) => !t.isNative && (t.valueUsd ?? 0) > 0)
    .slice(0, 3);

  return (
    <div className="border-t border-line">
      <div className="px-3 py-2">
        {balances.isLoading ? (
          <div className="h-4 w-40 animate-pulse rounded bg-elevated" />
        ) : native || topTokens.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            {native ? (
              <>
                <span className="num font-medium text-ink">
                  {native.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 4 })} {native.symbol ?? ""}
                </span>
                {native.valueUsd != null ? (
                  <span className="num text-ink-3">{fmtUsd(native.valueUsd)}</span>
                ) : null}
              </>
            ) : null}
            {topTokens.map((t) => (
              <span key={t.mint} className="num text-ink-3" title={t.name ?? t.mint}>
                {t.uiAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} {t.symbol ?? t.mint.slice(0, 4)}
              </span>
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-ink-3">Balance unavailable for this wallet right now.</div>
        )}
      </div>
      <div className="max-h-64 overflow-y-auto border-t border-line/70">
        {activity.isLoading ? (
          Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-9 animate-pulse border-b border-line/60 bg-elevated/50" />
          ))
        ) : activity.data?.note ? (
          <div className="px-3 py-3 text-[11px] text-ink-3">{activity.data.note}</div>
        ) : activity.error ? (
          <div className="px-3 py-3 text-[11px] text-down">{errorMessage(activity.error)}</div>
        ) : (activity.data?.transactions ?? []).length === 0 ? (
          <div className="px-3 py-3 text-[11px] text-ink-3">No recent on-chain activity.</div>
        ) : (
          activity.data!.transactions.slice(0, 10).map((tx) => (
            <div key={tx.signature} className="flex items-center gap-2 border-b border-line/60 px-3 py-1.5 text-[11px] last:border-b-0">
              <span
                className={cn(
                  "w-14 shrink-0 rounded px-1 text-center text-[9px] font-medium uppercase",
                  tx.type === "SWAP" ? "bg-brand-dim text-brand-bright" : "bg-elevated text-ink-3",
                )}
              >
                {tx.type ?? "tx"}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-ink-2">
                  {tx.description ??
                    (tx.swaps.length > 0
                      ? tx.swaps.map((s) => `${s.side === "buy" ? "Bought" : "Sold"} ${s.mint.slice(0, 6)}…`).join(", ")
                      : "Transaction")}
                </div>
                {tx.solDelta != null ? (
                  <div className="num text-[9px] text-ink-3">SOL delta {tx.solDelta > 0 ? "+" : ""}{tx.solDelta.toFixed(4)}</div>
                ) : null}
              </div>
              <span className="num shrink-0 text-[9px] text-ink-3">{timeAgo(tx.timestamp)}</span>
              <a
                href={`https://solscan.io/tx/${tx.signature}`}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-ink-3 hover:text-ink"
                aria-label="View on Solscan"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function TrackerTargetLink({ tracker }: { tracker: Tracker }) {
  if (tracker.entityType === "trader") {
    return (
      <Link href={`/u/${encodeURIComponent(tracker.address)}`} className="inline-flex items-center gap-1 hover:text-brand-bright">
        @{tracker.address}
        <ExternalLink className="h-2.5 w-2.5" />
      </Link>
    );
  }
  if (tracker.entityType === "token") {
    return (
      <Link
        href={`/trade/${tracker.chain}/${tracker.address}`}
        className="inline-flex items-center gap-1 hover:text-brand-bright"
      >
        {shortAddress(tracker.address, 5, 5)}
        <ExternalLink className="h-2.5 w-2.5" />
      </Link>
    );
  }
  return (
    <a
      href={
        tracker.chain === "solana"
          ? `https://solscan.io/account/${tracker.address}`
          : `https://etherscan.io/address/${tracker.address}`
      }
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 hover:text-brand-bright"
    >
      {shortAddress(tracker.address, 5, 5)}
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  );
}

export function TrackersWorkspace() {
  const { user, loading: sessionLoading } = useSession();
  const queryClient = useQueryClient();

  const [entityType, setEntityType] = useState<EntityType>("wallet");
  const [chain, setChain] = useState("solana");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [conditions, setConditions] = useState<ConditionForm>(EMPTY_CONDITION_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [editTracker, setEditTracker] = useState<Tracker | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editConditions, setEditConditions] = useState<ConditionForm>(EMPTY_CONDITION_FORM);
  const [showEvents, setShowEvents] = useState(true);

  const query = useQuery({
    queryKey: ["trackers"],
    queryFn: () => api<TrackersResponse>("/api/v1/trackers"),
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const invalidate = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ["trackers"] }),
    [queryClient],
  );

  // Reset condition fields whenever the entity type changes.
  useEffect(() => {
    setConditions(EMPTY_CONDITION_FORM);
    setFormError(null);
  }, [entityType]);

  const createTracker = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ tracker: Tracker }>("/api/v1/trackers", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      setAddress("");
      setLabel("");
      setConditions(
        entityType === "wallet"
          ? { ...EMPTY_CONDITION_FORM }
          : entityType === "trader"
            ? { ...EMPTY_CONDITION_FORM }
            : { ...EMPTY_CONDITION_FORM, swapsOnly: false },
      );
      setFormError(null);
      invalidate();
      toast.success("Tracker created");
    },
    onError: (error) => {
      setFormError(errorMessage(error));
      toast.error(errorMessage(error));
    },
  });

  const updateTracker = useMutation({
    mutationFn: (input: { id: string; label?: string | null; conditions?: Record<string, unknown>; enabled?: boolean }) =>
      api<{ tracker: Tracker }>("/api/v1/trackers", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      invalidate();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      invalidate();
    },
  });

  const deleteTracker = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean }>(`/api/v1/trackers?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.success("Tracker removed");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const trackers = query.data?.trackers ?? [];
  const events = query.data?.events ?? [];
  const trackerById = useMemo(() => new Map(trackers.map((tracker) => [tracker.id, tracker])), [trackers]);

  const submitCreate = () => {
    const value = address.trim();
    if (!value) {
      setFormError(entityType === "trader" ? "Enter a trader username." : "Enter an address.");
      return;
    }
    if (entityType !== "trader") {
      if (!MARKET_CHAINS.some((c) => c.id === chain)) {
        setFormError("Choose a supported chain.");
        return;
      }
      if (!isAddressForChain(chain, value)) {
        setFormError("That doesn't look like a valid address for this chain.");
        return;
      }
    }
    const payload = conditionPayload(entityType, conditions);
    if (typeof payload === "string") {
      setFormError(payload);
      return;
    }
    setFormError(null);
    const body: Record<string, unknown> = {
      entityType,
      address: value,
      conditions: payload,
      ...(label.trim() ? { label: label.trim() } : {}),
      ...(entityType === "trader" ? {} : { chain }),
    };
    createTracker.mutate(body);
  };

  const openEdit = (tracker: Tracker) => {
    setEditTracker(tracker);
    setEditLabel(tracker.label ?? "");
    setEditConditions(conditionFormFrom(tracker.entityType, tracker.conditions ?? {}));
  };

  const submitEdit = () => {
    if (!editTracker) return;
    const payload = conditionPayload(editTracker.entityType, editConditions);
    if (typeof payload === "string") {
      toast.error(payload);
      return;
    }
    updateTracker.mutate(
      {
        id: editTracker.id,
        label: editLabel.trim() || null,
        conditions: payload,
      },
      {
        onSuccess: () => {
          setEditTracker(null);
          toast.success("Tracker updated");
        },
      },
    );
  };

  if (sessionLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="h-16 animate-pulse rounded-lg border border-line bg-panel" />
        ))}
      </div>
    );
  }

  if (!user) {
    return (
      <div className="panel px-4 py-12 text-center">
        <span className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-line bg-elevated text-ink-3">
          <Radar className="h-4 w-4" />
        </span>
        <h2 className="mt-3 text-[15px] font-semibold text-ink">Sign in to use trackers</h2>
        <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-ink-3">
          Watch wallets, tokens, and traders with server-side alerts. Trackers sync to your account and are evaluated
          asynchronously by the background worker.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button asChild size="sm">
            <Link href={`/login?next=${encodeURIComponent("/social?tab=trackers")}`}>Sign in</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href={`/signup?next=${encodeURIComponent("/social?tab=trackers")}`}>Create account</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Create tracker */}
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <Radar className="h-3.5 w-3.5 text-brand-bright" />
          <span className="text-[12px] font-medium text-ink">New tracker</span>
          <div className="ml-auto flex items-center gap-px" role="tablist" aria-label="Tracker type">
            {ENTITY_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={entityType === tab.id}
                  onClick={() => setEntityType(tab.id)}
                  className={cn(
                    "focus-ring inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px]",
                    entityType === tab.id ? "bg-hover font-medium text-ink" : "text-ink-3 hover:text-ink-2",
                  )}
                >
                  <Icon className="h-3 w-3" /> {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5 p-3">
          <div className="flex flex-wrap items-end gap-2">
            {entityType !== "trader" ? (
              <label className="space-y-1 text-[10px] font-medium text-ink-3">
                Chain
                <select
                  value={chain}
                  onChange={(event) => setChain(event.target.value)}
                  aria-label="Tracker chain"
                  className="focus-ring block h-8 rounded-md border border-line bg-panel px-2 text-[11.5px] text-ink outline-none"
                >
                  {MARKET_CHAINS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="min-w-[240px] flex-1 space-y-1 text-[10px] font-medium text-ink-3">
              {entityType === "trader" ? "Trader username" : entityType === "wallet" ? "Wallet address" : "Token address"}
              <Input
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setFormError(null);
                }}
                onKeyDown={(event) => event.key === "Enter" && submitCreate()}
                placeholder={
                  entityType === "trader" ? "@username" : entityType === "wallet" ? "Wallet address…" : "Token mint or contract…"
                }
                className={cn("h-8 text-[12px]", entityType !== "trader" && "font-mono")}
              />
            </label>
            <label className="w-44 space-y-1 text-[10px] font-medium text-ink-3">
              Label (optional)
              <Input
                value={label}
                onChange={(event) => setLabel(event.target.value.slice(0, 60))}
                placeholder="e.g. Smart money"
                className="h-8 text-[12px]"
              />
            </label>
            <Button
              size="sm"
              className="h-8 gap-1 text-[11.5px]"
              onClick={submitCreate}
              disabled={createTracker.isPending || !address.trim()}
            >
              {createTracker.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Track
            </Button>
          </div>

          <ConditionFields entityType={entityType} form={conditions} onChange={setConditions} />
          {formError ? <p className="text-[11px] text-down">{formError}</p> : null}
          <p className="text-[10px] leading-relaxed text-ink-3">
            {entityType === "wallet"
              ? "Wallet activity is read from Helius (Solana only). EVM wallet trackers save your settings but on-chain activity detection is not available yet."
              : entityType === "token"
                ? "Token thresholds are checked by the background worker against live DexScreener prices, market cap, 24h volume, and change. Events fire when a threshold is crossed."
                : "Trader tracking records new confirmed trades and new callouts on this platform."}
          </p>
        </div>
      </div>

      {/* Trackers list */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="text-[12px] font-medium text-ink">Your trackers ({trackers.length})</span>
          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-[11px]" onClick={() => void query.refetch()}>
            <RefreshCw className={cn("h-3 w-3", query.isFetching && "animate-spin")} /> Refresh
          </Button>
        </div>
        {query.isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-lg bg-elevated" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-[12px] text-down">{errorMessage(query.error)}</p>
            <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        ) : trackers.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-ink-3">
            No trackers yet. Create one above to watch a wallet, token, or trader.
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {trackers.map((tracker) => {
              const Icon = tracker.entityType === "wallet" ? Wallet : tracker.entityType === "token" ? Coins : UserRound;
              const isOpen = Boolean(expanded[tracker.id]);
              const trackerEvents = events.filter((event) => event.trackerId === tracker.id).slice(0, 3);
              return (
                <li key={tracker.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-elevated text-ink-2">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-ink">
                          {tracker.label || (tracker.entityType === "trader" ? `@${tracker.address}` : shortAddress(tracker.address, 5, 5))}
                        </span>
                        <Badge variant="outline" className="text-[9px] uppercase">
                          {tracker.entityType}
                        </Badge>
                        {tracker.entityType !== "trader" ? (
                          <Badge variant="outline" className="text-[9px] uppercase">
                            {tracker.chain}
                          </Badge>
                        ) : null}
                        {!tracker.enabled ? (
                          <Badge variant="outline" className="border-warn/40 text-[9px] text-warn">
                            paused
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-ink-3">
                        <TrackerTargetLink tracker={tracker} />
                        <span className="truncate">{conditionSummary(tracker)}</span>
                        <span>
                          {tracker.lastCheckedAt
                            ? `checked ${timeAgo(tracker.lastCheckedAt)}`
                            : tracker.enabled
                              ? "pending first check"
                              : "paused"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <label className="flex items-center gap-1 text-[10px] text-ink-3">
                        <input
                          type="checkbox"
                          checked={tracker.enabled}
                          disabled={updateTracker.isPending}
                          onChange={(event) =>
                            updateTracker.mutate({ id: tracker.id, enabled: event.target.checked })
                          }
                          className="h-3.5 w-3.5 accent-[var(--brand)]"
                          aria-label={`Enable tracker ${tracker.label ?? tracker.address}`}
                        />
                        Enabled
                      </label>
                      {tracker.entityType === "wallet" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-[11px]"
                          onClick={() => setExpanded((prev) => ({ ...prev, [tracker.id]: !prev[tracker.id] }))}
                          aria-expanded={isOpen}
                        >
                          {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                          Activity
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openEdit(tracker)}
                        aria-label={`Edit tracker ${tracker.label ?? tracker.address}`}
                      >
                        <Pencil className="h-3.5 w-3.5 text-ink-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={deleteTracker.isPending}
                        onClick={() => {
                          if (window.confirm(`Delete tracker for ${tracker.label ?? tracker.address}?`)) {
                            deleteTracker.mutate(tracker.id);
                          }
                        }}
                        aria-label={`Delete tracker ${tracker.label ?? tracker.address}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-ink-3 hover:text-down" />
                      </Button>
                    </div>
                  </div>

                  {trackerEvents.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5 pl-10">
                      {trackerEvents.map((event) => (
                        <li key={event.id} className="flex items-baseline gap-2 text-[10.5px] text-ink-3">
                          <span className="min-w-0 flex-1 truncate">{event.message}</span>
                          <span className="num shrink-0 text-[9.5px]">{formatDateTime(event.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {tracker.entityType === "wallet" && isOpen ? (
                    <div className="mt-2 overflow-hidden rounded-lg border border-line">
                      <WalletActivityPanel chain={tracker.chain} address={tracker.address} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Event history */}
      <div className="panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowEvents((value) => !value)}
          aria-expanded={showEvents}
          className="flex w-full items-center justify-between px-3 py-2 text-left"
        >
          <span className="text-[12px] font-medium text-ink">Tracker history ({events.length})</span>
          {showEvents ? <ChevronUp className="h-3.5 w-3.5 text-ink-3" /> : <ChevronDown className="h-3.5 w-3.5 text-ink-3" />}
        </button>
        {showEvents ? (
          events.length === 0 ? (
            <div className="border-t border-line px-3 py-4 text-[11px] text-ink-3">
              No tracker events yet. The background worker evaluates enabled trackers asynchronously and records
              events plus notifications here.
            </div>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {events.slice(0, 50).map((event) => {
                const tracker = trackerById.get(event.trackerId);
                return (
                  <li key={event.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-[11px]">
                    <Badge variant="outline" className="text-[9px] uppercase">
                      {event.entityType}
                    </Badge>
                    {tracker ? (
                      <span className="font-medium text-ink">
                        {tracker.label || (tracker.entityType === "trader" ? `@${tracker.address}` : shortAddress(tracker.address, 4, 4))}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-ink-3">{event.message}</span>
                    <span className="num shrink-0 text-[10px] text-ink-3">{formatDateTime(event.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </div>

      {/* Edit dialog */}
      <Dialog
        open={editTracker !== null}
        onOpenChange={(open) => {
          if (!open) setEditTracker(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[14px]">
              <BellRing className="h-4 w-4 text-brand-bright" /> Edit tracker
            </DialogTitle>
            <DialogDescription className="text-[11.5px] leading-relaxed text-ink-3">
              {editTracker ? (
                <>
                  {editTracker.entityType} · {editTracker.chain === "all" ? "all chains" : editTracker.chain} ·{" "}
                  <span className="font-mono text-[10.5px]">{editTracker.address}</span>
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {editTracker ? (
            <div className="space-y-3">
              <label className="block space-y-1 text-[10px] font-medium text-ink-3">
                Label (optional)
                <Input
                  value={editLabel}
                  onChange={(event) => setEditLabel(event.target.value.slice(0, 60))}
                  className="h-8 text-[12px]"
                  placeholder="e.g. Smart money"
                />
              </label>
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">Conditions</div>
                <ConditionFields entityType={editTracker.entityType} form={editConditions} onChange={setEditConditions} />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setEditTracker(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={submitEdit} disabled={updateTracker.isPending}>
              {updateTracker.isPending ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Back-compat alias for any older import path.
export const WalletTracker = TrackersWorkspace;
