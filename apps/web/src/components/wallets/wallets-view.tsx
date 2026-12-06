"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Copy, Loader2, Plus, Trash2, TriangleAlert, Wallet } from "lucide-react";
import { CHAINS, formatUnits, getChain, isAddressForChain, parseUnits, shortAddress } from "@clouds/core";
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
import { useSession } from "@/components/session-provider";
import { Connection, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { encodeFunctionData, erc20Abi } from "viem";
import type { WalletBalances, TokenBalance } from "@/lib/balances";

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
const SEND_CHAINS = CHAINS.filter((chain) => chain.status !== "coming_soon" && chain.capabilities.includes("native_balance"));
const ASSOCIATED_TOKEN_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const SYSTEM_PROGRAM = new PublicKey("11111111111111111111111111111111");
const SOLANA_RPC = "https://api.mainnet-beta.solana.com";
const WALLET_LIST_CACHE_PREFIX = "clouds.wallet-list.v1:";

function walletListCacheKey(userId: string) {
  return `${WALLET_LIST_CACHE_PREFIX}${userId}`;
}

function readWalletListCache(userId: string): { data: { wallets: LinkedWallet[] }; updatedAt: number } | undefined {
  try {
    const raw = window.localStorage.getItem(walletListCacheKey(userId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { data?: { wallets: LinkedWallet[] }; updatedAt?: number };
    if (!parsed.data || typeof parsed.updatedAt !== "number") return undefined;
    return { data: parsed.data, updatedAt: parsed.updatedAt };
  } catch {
    return undefined;
  }
}

function writeWalletListCache(userId: string, data: { wallets: LinkedWallet[] }, updatedAt: number) {
  try {
    window.localStorage.setItem(walletListCacheKey(userId), JSON.stringify({ data, updatedAt }));
  } catch { /* storage is optional */ }
}

export function WalletsView() {
  const wallet = useWallet();
  const { user } = useSession();
  const [chain, setChain] = useState("solana");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sendChain, setSendChain] = useState("solana");
  const [sendAssetMint, setSendAssetMint] = useState("native");
  const [sendAmount, setSendAmount] = useState("");
  const [sendDestination, setSendDestination] = useState("");
  const [sendReview, setSendReview] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["wallets", user?.id],
    queryFn: () => api<{ wallets: LinkedWallet[] }>("/api/v1/wallets"),
    initialData: () => {
      if (typeof window === "undefined" || !user?.id) return undefined;
      return readWalletListCache(user.id)?.data;
    },
    initialDataUpdatedAt: () => {
      if (typeof window === "undefined" || !user?.id) return undefined;
      return readWalletListCache(user.id)?.updatedAt;
    },
  });
  useEffect(() => {
    if (!user?.id || !query.data) return;
    writeWalletListCache(user.id, query.data, query.dataUpdatedAt || Date.now());
  }, [user?.id, query.data, query.dataUpdatedAt]);

  const connectedAddress = chain === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
  const sendAddress = sendChain === "solana" ? wallet.wallet.solanaAddress : wallet.wallet.evmAddress;
  const sendBalances = useQuery({
    queryKey: ["wallet-send-balances", sendChain, sendAddress],
    queryFn: () => api<WalletBalances>(`/api/v1/balances?chain=${sendChain}&address=${sendAddress}`),
    enabled: Boolean(sendAddress),
    refetchInterval: 20_000,
    retry: false,
  });
  const sendAssets = useMemo(
    () => [...(sendBalances.data?.native ? [sendBalances.data.native] : []), ...(sendBalances.data?.tokens ?? [])],
    [sendBalances.data],
  );
  const selectedSendAsset = sendAssets.find((asset) => asset.isNative ? sendAssetMint === "native" : asset.mint === sendAssetMint) ?? sendAssets[0] ?? null;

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

  const reviewSend = () => {
    setSendError(null);
    if (!sendAddress) return setSendError("Connect your Clouds wallet first.");
    if (!selectedSendAsset) return setSendError("No funded asset is available on this network.");
    if (!isAddressForChain(sendChain, sendDestination.trim())) return setSendError("Enter a valid destination address for this network.");
    let atomicAmount: bigint;
    try { atomicAmount = parseUnits(sendAmount, selectedSendAsset.decimals); }
    catch { return setSendError("Enter a valid amount."); }
    if (atomicAmount <= 0n) return setSendError("Amount must be greater than zero.");
    if (atomicAmount > BigInt(selectedSendAsset.amount)) return setSendError("Amount exceeds the available balance.");
    setSendReview(true);
  };

  const sendAsset = async () => {
    if (!sendAddress || !selectedSendAsset) return;
    setSendError(null);
    setSendBusy(true);
    try {
      const amount = parseUnits(sendAmount, selectedSendAsset.decimals);
      let txId: string;
      if (sendChain === "solana") {
        const connection = new Connection(SOLANA_RPC, "confirmed");
        const payer = new PublicKey(sendAddress);
        const destination = new PublicKey(sendDestination.trim());
        const latest = await connection.getLatestBlockhash("confirmed");
        let instructions: TransactionInstruction[];
        if (selectedSendAsset.isNative) {
          if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("That SOL amount is too large to send in one transfer.");
          instructions = [SystemProgram.transfer({ fromPubkey: payer, toPubkey: destination, lamports: Number(amount) })];
        } else {
          const mint = new PublicKey(selectedSendAsset.mint);
          const mintInfo = await connection.getAccountInfo(mint, "confirmed");
          const tokenProgram = mintInfo?.owner.equals(TOKEN_2022_PROGRAM) ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM;
          if (!mintInfo || (!mintInfo.owner.equals(TOKEN_PROGRAM) && !mintInfo.owner.equals(TOKEN_2022_PROGRAM))) {
            throw new Error("This token mint is not supported for direct transfer.");
          }
          const [sourceAta] = await PublicKey.findProgramAddress(
            [payer.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ASSOCIATED_TOKEN_PROGRAM,
          );
          const [destinationAta] = await PublicKey.findProgramAddress(
            [destination.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ASSOCIATED_TOKEN_PROGRAM,
          );
          const createAta = new TransactionInstruction({
            programId: ASSOCIATED_TOKEN_PROGRAM,
            keys: [
              { pubkey: payer, isSigner: true, isWritable: true },
              { pubkey: destinationAta, isSigner: false, isWritable: true },
              { pubkey: destination, isSigner: false, isWritable: false },
              { pubkey: mint, isSigner: false, isWritable: false },
              { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
              { pubkey: tokenProgram, isSigner: false, isWritable: false },
            ],
            data: Buffer.from([1]),
          });
          const transferData = Buffer.alloc(10);
          transferData.writeUInt8(12, 0);
          transferData.writeBigUInt64LE(amount, 1);
          transferData.writeUInt8(selectedSendAsset.decimals, 9);
          const transfer = new TransactionInstruction({
            programId: tokenProgram,
            keys: [
              { pubkey: sourceAta, isSigner: false, isWritable: true },
              { pubkey: mint, isSigner: false, isWritable: false },
              { pubkey: destinationAta, isSigner: false, isWritable: true },
              { pubkey: payer, isSigner: true, isWritable: false },
            ],
            data: transferData,
          });
          instructions = [createAta, transfer];
        }
        const transaction = new VersionedTransaction(new TransactionMessage({
          payerKey: payer,
          recentBlockhash: latest.blockhash,
          instructions,
        }).compileToV0Message());
        txId = await wallet.signAndSendSolana(Buffer.from(transaction.serialize()).toString("base64"));
        const confirmation = await connection.confirmTransaction({ signature: txId, ...latest }, "confirmed");
        if (confirmation.value.err) throw new Error("The Solana transfer failed on-chain.");
      } else {
        const network = getChain(sendChain);
        if (!network?.evmChainId) throw new Error("This EVM network is not available for transfers.");
        const switched = await wallet.switchEvmChain(network.evmChainId);
        if (!switched) throw new Error("Approve the network switch in your wallet and retry.");
        txId = await wallet.sendEvmTransaction({
          to: selectedSendAsset.isNative ? sendDestination.trim() : selectedSendAsset.mint,
          data: selectedSendAsset.isNative ? "0x" : encodeFunctionData({
            abi: erc20Abi,
            functionName: "transfer",
            args: [sendDestination.trim() as `0x${string}`, amount],
          }),
          value: selectedSendAsset.isNative ? amount.toString() : "0",
          chainId: network.evmChainId,
        });
      }
      toast.success("Transfer sent", { description: `${shortAddress(txId, 8, 8)} · ${getChain(sendChain)?.name ?? sendChain}` });
      setSendAmount("");
      setSendDestination("");
      setSendReview(false);
      void sendBalances.refetch();
    } catch (requestError) {
      setSendError(errorMessage(requestError));
    } finally {
      setSendBusy(false);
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

        <Panel title="Clouds wallet · Send & receive" dense>
          <div className="space-y-3 p-3">
            <div className="rounded-md border border-line bg-surface p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-ink-3">Receive · {getChain(sendChain)?.name ?? sendChain}</div>
                  {sendAddress ? (
                    <div className="num mt-1 break-all font-mono text-[11px] text-ink">{sendAddress}</div>
                  ) : wallet.connecting === "embedded" ? (
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-3">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Preparing your wallet automatically…
                    </div>
                  ) : (
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-3">
                      <span>Wallet setup needs a retry.</span>
                      <Button size="xs" variant="outline" onClick={() => void wallet.connectEmbedded()}>
                        <Wallet className="h-3 w-3" /> Retry
                      </Button>
                    </div>
                  )}
                </div>
                {sendAddress ? (
                  <Button size="xs" variant="outline" onClick={() => void copy(sendAddress)}><Copy className="h-3 w-3" /> Copy</Button>
                ) : null}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="send-chain">Network</Label>
                <Select value={sendChain} onValueChange={(value) => { setSendChain(value); setSendAssetMint("native"); setSendReview(false); setSendError(null); }}>
                  <SelectTrigger id="send-chain"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SEND_CHAINS.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="send-asset">Asset</Label>
                <Select value={selectedSendAsset ? (selectedSendAsset.isNative ? "native" : selectedSendAsset.mint) : "native"} onValueChange={(value) => { setSendAssetMint(value); setSendReview(false); }}>
                  <SelectTrigger id="send-asset"><SelectValue placeholder="Select asset" /></SelectTrigger>
                  <SelectContent>
                    {sendAssets.map((asset) => (
                      <SelectItem key={asset.mint} value={asset.isNative ? "native" : asset.mint}>
                        {asset.symbol ?? (asset.isNative ? getChain(sendChain)?.native.symbol : shortAddress(asset.mint, 5, 5))} · {asset.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="send-destination">Destination address</Label>
              <Input id="send-destination" className="num font-mono" value={sendDestination} onChange={(event) => { setSendDestination(event.target.value.trim()); setSendReview(false); }} placeholder={sendChain === "solana" ? "Solana address" : "0x…"} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="send-amount">Amount</Label>
              <div className="flex gap-2">
                <Input id="send-amount" inputMode="decimal" value={sendAmount} onChange={(event) => { setSendAmount(event.target.value); setSendReview(false); }} placeholder="0.00" />
                <Button type="button" size="sm" variant="outline" disabled={!selectedSendAsset} onClick={() => selectedSendAsset && setSendAmount(formatUnits(BigInt(selectedSendAsset.amount), selectedSendAsset.decimals))}>Max</Button>
              </div>
              {selectedSendAsset ? <p className="text-[10px] text-ink-3">Available {selectedSendAsset.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 8 })} {selectedSendAsset.symbol ?? "tokens"}</p> : null}
            </div>

            {sendBalances.isLoading ? <p className="text-[10px] text-ink-3">Loading on-chain balances…</p> : null}
            {sendBalances.isError ? <p className="text-[10px] text-warn">Balance lookup failed. Check your RPC configuration and retry.</p> : null}
            {sendError ? <p className="rounded border border-down/30 bg-down/10 px-2 py-1.5 text-[11px] text-down">{sendError}</p> : null}

            {sendReview && selectedSendAsset ? (
              <div className="space-y-2 rounded-md border border-warn/30 bg-warn/5 p-2.5 text-[11px]">
                <div className="font-medium text-warn">Review this transfer</div>
                <p className="break-all text-ink-2">Send {sendAmount} {selectedSendAsset.symbol ?? "tokens"} on {getChain(sendChain)?.name ?? sendChain} to {sendDestination.trim()}?</p>
                <p className="text-ink-3">On-chain transfers can’t be reversed. Network fees are paid separately in the network’s native coin.</p>
                <div className="flex gap-2">
                  <Button size="sm" className="h-7" onClick={() => void sendAsset()} disabled={sendBusy}>
                    {sendBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Confirm and send
                  </Button>
                  <Button size="sm" variant="outline" className="h-7" onClick={() => setSendReview(false)} disabled={sendBusy}>Edit</Button>
                </div>
              </div>
            ) : (
              <Button className="w-full" onClick={reviewSend} disabled={!sendAddress || !selectedSendAsset || sendBalances.isLoading || sendBusy}>
                Review transfer
              </Button>
            )}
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
