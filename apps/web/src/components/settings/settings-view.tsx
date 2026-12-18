"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Save, Trash2 } from "lucide-react";
import { CHAINS } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { Panel } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";

interface SettingsResponse {
  profile: {
    username: string;
    displayName: string;
    bio: string | null;
    avatarUrl: string | null;
    role: string;
    authMode: string;
    publicProfile: boolean;
    publicWallets: boolean;
    publicActivity: boolean;
    settings: Record<string, unknown>;
    notificationPreferences: Record<string, unknown>;
  };
  config: {
    auth: { supabaseConfigured: boolean; localAuthAllowed: boolean };
    trading: {
      feeBps: number;
      solana: { quotes: boolean; execution: boolean; feeAccountConfigured: boolean };
      evm: { quotes: boolean; execution: boolean; zeroExConfigured: boolean; feeRecipientConfigured: boolean };
    };
    providers: { redis: boolean; ai: boolean; helius: boolean; birdeye: boolean; sentry: boolean };
  };
}

const TRADING_CHAINS = CHAINS.filter((chain) => chain.status !== "coming_soon");

export function SettingsView() {
  const router = useRouter();
  const { refresh } = useSession();
  const query = useQuery({ queryKey: ["settings"], queryFn: () => api<SettingsResponse>("/api/v1/settings") });

  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [publicProfile, setPublicProfile] = useState(true);
  const [publicWallets, setPublicWallets] = useState(false);
  const [publicActivity, setPublicActivity] = useState(true);
  const [trading, setTrading] = useState({
    defaultChain: "solana",
    defaultSlippageBps: 100,
    priorityFee: "medium",
    mevProtection: true,
    confirmations: "balanced",
    tableDensity: "compact",
    defaultTimeframe: "1h",
  });
  const [notifications, setNotifications] = useState({
    inApp: true,
    email: false,
    browser: false,
    trades: true,
    orders: true,
    copyTrading: true,
    social: true,
    priceAlerts: true,
    security: true,
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const deleteAccount = async () => {
    if (!window.confirm("Permanently delete your account? This removes your profile, wallets, trades, orders, and social data. This cannot be undone.")) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await api("/api/v1/account", { method: "DELETE", body: JSON.stringify({ confirm: "DELETE" }) });
      router.push("/");
      router.refresh();
    } catch (requestError) {
      setError(errorMessage(requestError));
      setDeleting(false);
    }
  };

  useEffect(() => {
    const profile = query.data?.profile;
    if (!profile || loaded) return;
    setDisplayName(profile.displayName);
    setUsername(profile.username);
    setBio(profile.bio ?? "");
    setAvatarUrl(profile.avatarUrl ?? "");
    setPublicProfile(profile.publicProfile);
    setPublicWallets(profile.publicWallets);
    setPublicActivity(profile.publicActivity);
    setTrading((current) => ({ ...current, ...(profile.settings as typeof trading) }));
    setNotifications((current) => ({ ...current, ...(profile.notificationPreferences as typeof notifications) }));
    setLoaded(true);
  }, [query.data, loaded]);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await api("/api/v1/settings", {
        method: "PATCH",
        body: JSON.stringify({
          username: username.trim().toLowerCase() !== query.data?.profile.username ? username.trim().toLowerCase() : undefined,
          profile: {
            displayName: displayName.trim(),
            bio: bio.trim(),
            avatarUrl: avatarUrl.trim(),
          },
          privacy: { publicProfile, publicWallets, publicActivity },
          settings: { ...trading, currency: "USD", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
          notifications,
        }),
      });
      toast.success("Settings saved");
      await refresh();
      await query.refetch();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  if (query.isLoading || !query.data) {
    return <div className="h-80 animate-pulse rounded-lg border border-line bg-panel" />;
  }

  if (query.error) {
    return <Panel title="Settings unavailable"><p className="text-[12px] text-down">{errorMessage(query.error)}</p></Panel>;
  }

  const config = query.data.config;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <Badge variant="outline" className="text-[10px]">{query.data.profile.role}</Badge>
        </div>
        <Button size="sm" className="h-7 gap-1 text-[11px]" onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save changes
        </Button>
      </div>

      {error ? <p className="rounded border border-down/30 bg-down/10 px-3 py-2 text-[11px] text-down">{error}</p> : null}

      <div className="panel overflow-hidden">
        <Tabs defaultValue="profile">
          <div className="border-b border-line px-2">
            <TabsList className="h-9 bg-transparent p-0">
              {[
                { value: "profile", label: "Profile" },
                { value: "trading", label: "Trading" },
                { value: "notifications", label: "Notifications" },
                { value: "privacy", label: "Privacy" },
                { value: "integrations", label: "Integrations" },
              ].map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value} className="h-9 rounded-none border-b-2 border-transparent px-2 text-[12px] data-[state=active]:border-brand data-[state=active]:bg-transparent">
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent value="profile" className="m-0 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="display-name">Display name</Label>
                <Input id="display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={50} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="username">Username</Label>
                <Input id="username" value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} maxLength={24} />
                <p className="text-[10px] text-ink-3">3–24 lowercase letters, numbers, or underscores. Changing it breaks old profile links.</p>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="bio">Bio</Label>
                <Textarea id="bio" value={bio} onChange={(event) => setBio(event.target.value)} rows={3} maxLength={280} />
                <div className="text-right text-[10px] text-ink-3">{bio.length}/280</div>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="avatar">Avatar URL</Label>
                <Input id="avatar" value={avatarUrl} onChange={(event) => setAvatarUrl(event.target.value)} placeholder="https://…" />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="trading" className="m-0 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>Default chain</Label>
                <Select value={trading.defaultChain} onValueChange={(value) => setTrading((c) => ({ ...c, defaultChain: value }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TRADING_CHAINS.map((chain) => <SelectItem key={chain.id} value={chain.id}>{chain.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Default slippage (bps)</Label>
                <Input
                  value={trading.defaultSlippageBps}
                  onChange={(event) => setTrading((c) => ({ ...c, defaultSlippageBps: Math.max(1, Math.min(5000, Number(event.target.value) || 100)) }))}
                  inputMode="numeric"
                  className="num"
                />
                <p className="text-[10px] text-ink-3">{(trading.defaultSlippageBps / 100).toFixed(2)}%. Applied to new quotes.</p>
              </div>
              <div className="grid gap-1.5">
                <Label>Priority fee</Label>
                <Select value={trading.priorityFee} onValueChange={(value) => setTrading((c) => ({ ...c, priorityFee: value }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="turbo">Turbo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Confirmation target</Label>
                <Select value={trading.confirmations} onValueChange={(value) => setTrading((c) => ({ ...c, confirmations: value }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fast">Fast</SelectItem>
                    <SelectItem value="balanced">Balanced</SelectItem>
                    <SelectItem value="safe">Safe</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Table density</Label>
                <Select value={trading.tableDensity} onValueChange={(value) => setTrading((c) => ({ ...c, tableDensity: value }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="compact">Compact</SelectItem>
                    <SelectItem value="comfortable">Comfortable</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Default chart timeframe</Label>
                <Select value={trading.defaultTimeframe} onValueChange={(value) => setTrading((c) => ({ ...c, defaultTimeframe: value }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["1m", "5m", "15m", "1h", "4h", "1d"].map((timeframe) => <SelectItem key={timeframe} value={timeframe}>{timeframe}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2 sm:col-span-2">
                <div>
                  <div className="text-[12px] text-ink">MEV protection</div>
                  <p className="text-[10px] text-ink-3">Requests Jito protection on Solana when Jito credentials are configured. Otherwise the preference is stored and reported as unavailable at execution.</p>
                </div>
                <Switch checked={trading.mevProtection} onCheckedChange={(value) => setTrading((c) => ({ ...c, mevProtection: value }))} />
              </div>
            </div>
            <p className="mt-3 border-t border-line pt-2 text-[10px] leading-relaxed text-ink-3">
              Platform fee is fixed at {config.trading.feeBps / 100}% of completed swap notional and cannot be changed
              from this screen.
            </p>
          </TabsContent>

          <TabsContent value="notifications" className="m-0 p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["inApp", "In-app", "Notifications inside the terminal."],
                  ["email", "Email", "Requires an email provider to be configured."],
                  ["browser", "Browser push", "Requires notification permission and a push provider."],
                  ["trades", "Trade fills", "When your swap confirms or fails."],
                  ["orders", "Order triggers", "When the worker triggers or expires an order."],
                  ["copyTrading", "Copy trading", "When a tracked wallet makes a qualifying swap."],
                  ["social", "Social", "Likes, comments, follows, and callouts."],
                  ["priceAlerts", "Price alerts", "When a watched token crosses your level."],
                  ["security", "Security", "New wallet links and account events."],
                ] as const
              ).map(([key, label, hint]) => (
                <div key={key} className="flex items-start justify-between gap-3 rounded border border-line px-3 py-2">
                  <div>
                    <div className="text-[12px] text-ink">{label}</div>
                    <p className="text-[10px] leading-relaxed text-ink-3">{hint}</p>
                  </div>
                  <Switch
                    checked={notifications[key]}
                    onCheckedChange={(value) => setNotifications((c) => ({ ...c, [key]: value }))}
                  />
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="privacy" className="m-0 p-3">
            <div className="space-y-2">
              {[
                { key: "publicProfile" as const, value: publicProfile, set: setPublicProfile, label: "Public profile", hint: "Show your profile and callout history to signed-out visitors." },
                { key: "publicWallets" as const, value: publicWallets, set: setPublicWallets, label: "Public wallets", hint: "Show linked wallet addresses on your profile. Off by default." },
                { key: "publicActivity" as const, value: publicActivity, set: setPublicActivity, label: "Public activity", hint: "Show callouts and performance on the public leaderboard." },
              ].map((item) => (
                <div key={item.key} className="flex items-start justify-between gap-3 rounded border border-line px-3 py-2">
                  <div>
                    <div className="text-[12px] text-ink">{item.label}</div>
                    <p className="text-[10px] leading-relaxed text-ink-3">{item.hint}</p>
                  </div>
                  <Switch checked={item.value} onCheckedChange={item.set} />
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="integrations" className="m-0 p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { label: "Authentication", ready: config.auth.supabaseConfigured, detail: config.auth.supabaseConfigured ? "Supabase" : "Local dev fallback" },
                { label: "Redis rate limiting", ready: config.providers.redis, detail: config.providers.redis ? "Upstash configured" : "In-memory per instance" },
                { label: "Solana execution", ready: config.trading.solana.execution, detail: config.trading.solana.execution ? "Enabled" : "SOLANA_FEE_ACCOUNT missing" },
                { label: "EVM quotes", ready: config.trading.evm.quotes, detail: config.trading.evm.quotes ? "0x configured" : "ZEROEX_API_KEY missing" },
                { label: "EVM execution", ready: config.trading.evm.execution, detail: config.trading.evm.execution ? "Enabled" : "EVM_FEE_RECIPIENT missing" },
                { label: "AI narrative", ready: config.providers.ai, detail: config.providers.ai ? "OPENAI_API_KEY set" : "Rule-based briefing only" },
                { label: "Helius RPC", ready: config.providers.helius, detail: config.providers.helius ? "Configured" : "Public RPC" },
                { label: "Sentry", ready: config.providers.sentry, detail: config.providers.sentry ? "Configured" : "Not configured" },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2">
                  <div>
                    <div className="text-[12px] text-ink">{item.label}</div>
                    <div className="text-[10px] text-ink-3">{item.detail}</div>
                  </div>
                  <Badge variant="outline" className={item.ready ? "border-up/30 text-[10px] text-up" : "text-[10px] text-ink-3"}>
                    {item.ready ? "Ready" : "Missing"}
                  </Badge>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
              Integration status reflects server environment variables. Secrets are never sent to the browser; only the
              boolean readiness is shown.
            </p>
          </TabsContent>
        </Tabs>
      </div>

      <div className="rounded-lg border border-down/30 bg-down/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-ink">Danger zone</div>
            <p className="mt-0.5 max-w-md text-[10px] leading-relaxed text-ink-3">
              Permanently deletes your account, profile, linked wallets, trade and order history, and social
              activity. On-chain transactions and treasury fee records are retained as required for financial
              integrity. This cannot be undone.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 border-down/40 text-[11px] text-down hover:bg-down/10"
            onClick={() => void deleteAccount()}
            disabled={deleting}
          >
            {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Delete account
          </Button>
        </div>
      </div>
    </div>
  );
}
