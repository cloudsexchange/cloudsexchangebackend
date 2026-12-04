"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Copy, Loader2, Plus, Trash2, TriangleAlert, Wallet } from "lucide-react";
import { CHAINS, getChain, isAddressForChain, shortAddress } from "@clouds/core";
import { api, errorMessage } from "@/lib/client";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Panel } from "@/components/common/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface LinkedWallet {
  id: string;
  chain: string;
  address: string;
  label: string | null;
  provider: string;
  isPrimary: boolean;
  createdAt: string;
}

const LINK_CHAINS = CHAINS.filter((chain) => chain.family === "solana" || chain.family === "evm");

export function WalletsView() {
  const wallet = useWallet();
  const [chain, setChain] = useState("solana");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["wallets"],
    queryFn: () => api<{ wallets: LinkedWallet[] }>("/api/v1/wallets"),
  });

  const connectedAddress = chain === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;

  const connect = async () => {
    await (chain === "solana" ? wallet.connectSolana() : wallet.connectEvm());
  };

  const link = async () => {
    setError(null);
    const value = address.trim();
    if (!isAddressForChain(chain, value)) {
      setError(`That address is not valid for ${getChain(chain)?.name ?? chain}.`);
      return;
    }
    setSaving(true);
    try {
      await api("/api/v1/wallets", {
        method: "POST",
        body: JSON.stringify({ chain, address: value, label: label.trim() || undefined, makePrimary: true }),
      });
      toast.success("Wallet linked", { description: "Address is stored as unverified until you sign a challenge." });
      setAddress("");
      setLabel("");
      void query.refetch();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(id);
    try {
      await api(`/api/v1/wallets?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      toast.success("Wallet removed");
      void query.refetch();
    } catch (requestError) {
      toast.error(errorMessage(requestError));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Address copied");
    } catch {
      toast.error("Could not copy the address.");
    }
  };

  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-3">
        <Panel title={`Linked wallets · ${query.data?.wallets.length ?? 0}`} dense>
          {query.error ? <p className="px-3 py-2 text-[12px] text-down">{errorMessage(query.error)}</p> : null}
          {query.isLoading ? (
            <div className="space-y-2 p-3">{Array.from({ length: 3 }).map((_, index) => <div key={index} className="h-12 animate-pulse rounded bg-elevated" />)}</div>
          ) : null}
          {!query.isLoading && (query.data?.wallets.length ?? 0) === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-ink-3">
              No wallet linked. Link one on the right to read balances and create orders.
            </div>
          ) : null}
          <ul className="divide-y divide-line">
            {query.data?.wallets.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-full border border-line bg-elevated">
                  <Wallet className="h-3.5 w-3.5 text-ink-3" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium text-ink">{item.label ?? getChain(item.chain)?.name ?? item.chain}</span>
                    <Badge variant="outline" className="text-[9px] uppercase">{getChain(item.chain)?.shortName ?? item.chain}</Badge>
                    {item.isPrimary ? <Badge variant="outline" className="border-brand/40 text-[9px] text-brand-bright">primary</Badge> : null}
                  </div>
                  <button onClick={() => void copy(item.address)} className="num mt-0.5 inline-flex items-center gap-1 text-[10px] text-ink-3 hover:text-ink-2">
                    {shortAddress(item.address, 8, 8)} <Copy className="h-2.5 w-2.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] text-warn"><TriangleAlert className="h-3 w-3" /> unverified</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void remove(item.id)}
                    disabled={busy === item.id}
                    aria-label="Remove wallet"
                  >
                    {busy === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-ink-3 hover:text-down" />}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-3">
            Linked addresses are public keys only. Clouds never asks for a seed phrase or private key. Address ownership is
            labelled unverified until a signature challenge is implemented and passed.
          </div>
        </Panel>

        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm"><Link href="/portfolio">Open portfolio</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href="/trade">Find a token</Link></Button>
        </div>
      </div>

      <Panel title="Link a wallet">
        <div className="space-y-3">
          <div className="grid gap-1.5">
            <Label htmlFor="wallet-chain">Chain</Label>
            <Select value={chain} onValueChange={setChain}>
              <SelectTrigger id="wallet-chain"><SelectValue /></SelectTrigger>
              <SelectContent>
                {LINK_CHAINS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="rounded border border-line bg-surface p-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-3">Browser wallet</span>
              <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => void connect()}>
                {connectedAddress ? "Reconnect" : `Connect ${chain === "solana" ? "Phantom" : "EVM"}`}
              </Button>
            </div>
            {connectedAddress ? (
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="num truncate text-ink-2">{shortAddress(connectedAddress, 8, 6)}</span>
                <button
                  onClick={() => setAddress(connectedAddress)}
                  className="shrink-0 text-[10px] text-brand-bright hover:underline"
                >
                  Use this address
                </button>
              </div>
            ) : (
              <p className="mt-1 text-[10px] text-ink-3">Connect a wallet to fill its public address, or paste an address below.</p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="wallet-address">Public address</Label>
            <Input
              id="wallet-address"
              value={address}
              onChange={(event) => setAddress(event.target.value.trim())}
              placeholder={chain === "solana" ? "Solana address" : "0x…"}
              className="num"
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="wallet-label">Label <span className="text-ink-3">(optional)</span></Label>
            <Input id="wallet-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Main trading wallet" maxLength={40} />
          </div>

          {error ? <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{error}</p> : null}

          <Button className="w-full" onClick={() => void link()} disabled={saving || !address.trim()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Link wallet
          </Button>

          <p className={cn("text-[10px] leading-relaxed text-ink-3")}>
            Avoid linking an address you do not control. Orders and calls target this address, and it becomes visible on
            your public callouts when you choose to disclose it.
          </p>
        </div>
      </Panel>
    </div>
  );
}
