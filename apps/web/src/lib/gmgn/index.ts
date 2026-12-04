import { randomUUID } from "node:crypto";
import { cached } from "@/lib/cache";

const GMGN_API = "https://openapi.gmgn.ai";
const CHAIN_CODES: Record<string, string> = {
  solana: "sol",
  ethereum: "eth",
  bsc: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  avalanche: "avalanche",
};
const APP_CHAINS: Record<string, string> = {
  sol: "solana",
  eth: "ethereum",
  bsc: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon",
  optimism: "optimism",
  avalanche: "avalanche",
};

type JsonRecord = Record<string, unknown>;

export interface GmgnHolder {
  address: string;
  sharePct: number | null;
  usdValue: number | null;
  label: string | null;
  suspicious: boolean;
}

export interface GmgnTokenResearch {
  configured: boolean;
  chain: string;
  tokenAddress: string;
  fetchedAt: string;
  security: {
    honeypot: string | null;
    openSource: string | null;
    ownerRenounced: string | null;
    buyTaxPct: number | null;
    sellTaxPct: number | null;
    top10SharePct: number | null;
    devSharePct: number | null;
    creatorSharePct: number | null;
    insiderSharePct: number | null;
    rugSignalPct: number | null;
    washTrading: boolean | null;
    ratTraderPct: number | null;
    bundlerPct: number | null;
    sniperCount: number | null;
  } | null;
  holders: GmgnHolder[];
}

export interface GmgnTrade {
  id: string;
  chain: string;
  tokenAddress: string;
  symbol: string;
  side: "buy" | "sell";
  amountUsd: number | null;
  priceUsd: number | null;
  wallet: string;
  walletName: string | null;
  walletHandle: string | null;
  tags: string[];
  openedOrAdded: boolean | null;
  timestamp: string | null;
  priceChange: number | null;
}

export interface GmgnWalletProfile {
  configured: boolean;
  chain: string;
  address: string;
  period: string;
  fetchedAt: string;
  stats: {
    realizedProfitUsd: number | null;
    roiPct: number | null;
    winRatePct: number | null;
    buys: number | null;
    sells: number | null;
    tokenCount: number | null;
    averageHoldSeconds: number | null;
    createdTokenCount: number | null;
  } | null;
}

function hasApiKey() {
  return Boolean(process.env.GMGN_API_KEY?.trim());
}

function rec(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ratioPct(value: unknown): number | null {
  const ratio = finite(value);
  return ratio != null && ratio >= 0 && ratio <= 1 ? ratio * 100 : null;
}

function unwrap(value: unknown): unknown {
  const envelope = rec(value);
  return envelope.data ?? value;
}

function list(value: unknown): JsonRecord[] {
  const root = rec(unwrap(value));
  const rows = Array.isArray(unwrap(value)) ? (unwrap(value) as unknown[]) : root.list ?? root.holders;
  return Array.isArray(rows) ? rows.map(rec) : [];
}

function requireChain(chain: string): string {
  const code = CHAIN_CODES[chain];
  if (!code) throw new Error(`GMGN data is not enabled for ${chain}.`);
  return code;
}

async function gmgnGet(path: string, params: Record<string, string | number>) {
  const apiKey = process.env.GMGN_API_KEY?.trim();
  if (!apiKey) throw new Error("GMGN data is not configured. Add GMGN_API_KEY to the deployment environment.");
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, timestamp: Math.floor(Date.now() / 1000), client_id: randomUUID() })) {
    query.set(key, String(value));
  }
  const response = await fetch(`${GMGN_API}${path}?${query}`, {
    headers: { "X-APIKEY": apiKey, "Content-Type": "application/json", "User-Agent": "CloudsExchange/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw new Error("GMGN rejected the API key.");
    if (response.status === 403) throw new Error("GMGN blocked this server request. Check your API key access and allowed IPs.");
    if (response.status === 429) throw new Error("GMGN rate limit reached. Try again shortly.");
    throw new Error(`GMGN request failed (${response.status}).`);
  }
  const envelope = rec(payload);
  if (envelope.code != null && ![0, 200, "0", "200"].includes(envelope.code as number | string)) {
    throw new Error(typeof envelope.message === "string" ? envelope.message : "GMGN could not return this data.");
  }
  return unwrap(payload);
}

export function gmgnConfigured() {
  return hasApiKey();
}

export async function getGmgnTokenResearch(chain: string, address: string): Promise<GmgnTokenResearch> {
  const base = {
    configured: hasApiKey(),
    chain,
    tokenAddress: address,
    fetchedAt: new Date().toISOString(),
    security: null,
    holders: [],
  } satisfies GmgnTokenResearch;
  if (!hasApiKey()) return base;
  const gmgnChain = requireChain(chain);
  const result = await cached(`gmgn:token-research:${gmgnChain}:${address.toLowerCase()}`, 120, async () => {
    const securityRaw = await gmgnGet("/v1/token/security", { chain: gmgnChain, address });
    const holdersRaw = await gmgnGet("/v1/market/token_top_holders", { chain: gmgnChain, address, limit: 10 });
    const securityRoot = rec(unwrap(securityRaw));
    const security = rec(securityRoot.security ?? securityRoot.token_security ?? securityRoot);
    const holders = list(holdersRaw).slice(0, 10).flatMap((holder): GmgnHolder[] => {
      if (typeof holder.address !== "string") return [];
      return [{
        address: holder.address,
        sharePct: ratioPct(holder.amount_percentage),
        usdValue: finite(holder.usd_value),
        label: typeof holder.wallet_tag_v2 === "string" ? holder.wallet_tag_v2 : typeof holder.exchange === "string" ? holder.exchange : null,
        suspicious: holder.is_suspicious === true,
      }];
    });
    return {
      ...base,
      fetchedAt: new Date().toISOString(),
      security: {
        honeypot: typeof security.is_honeypot === "string" ? security.is_honeypot : null,
        openSource: typeof security.open_source === "string" ? security.open_source : null,
        ownerRenounced: typeof security.owner_renounced === "string" ? security.owner_renounced : null,
        buyTaxPct: ratioPct(security.buy_tax),
        sellTaxPct: ratioPct(security.sell_tax),
        top10SharePct: ratioPct(security.top_10_holder_rate),
        devSharePct: ratioPct(security.dev_team_hold_rate),
        creatorSharePct: ratioPct(security.creator_balance_rate),
        insiderSharePct: ratioPct(security.suspected_insider_hold_rate),
        rugSignalPct: ratioPct(security.rug_ratio),
        washTrading: typeof security.is_wash_trading === "boolean" ? security.is_wash_trading : null,
        ratTraderPct: ratioPct(security.rat_trader_amount_rate),
        bundlerPct: ratioPct(security.bundler_trader_amount_rate),
        sniperCount: finite(security.sniper_count),
      },
      holders,
    } satisfies GmgnTokenResearch;
  });
  return result.value;
}

export async function getGmgnSmartMoney(chain: string): Promise<{ configured: boolean; chain: string; trades: GmgnTrade[]; fetchedAt: string }> {
  const base = { configured: hasApiKey(), chain, trades: [], fetchedAt: new Date().toISOString() } satisfies {
    configured: boolean; chain: string; trades: GmgnTrade[]; fetchedAt: string;
  };
  if (!hasApiKey()) return base;
  const gmgnChain = requireChain(chain);
  const result = await cached(`gmgn:smartmoney:${gmgnChain}`, 45, async () => {
    const response = await gmgnGet("/v1/user/smartmoney", { chain: gmgnChain, limit: 100 });
    const trades = list(response).flatMap((row): GmgnTrade[] => {
      const makerInfo = rec(row.maker_info);
      const baseToken = rec(row.base_token);
      if (typeof row.maker !== "string" || typeof row.base_address !== "string") return [];
      const timestampSeconds = finite(row.timestamp);
      return [{
        id: typeof row.transaction_hash === "string" ? row.transaction_hash : `${gmgnChain}:${row.maker}:${row.base_address}:${row.timestamp ?? ""}`,
        chain: APP_CHAINS[gmgnChain] ?? chain,
        tokenAddress: row.base_address,
        symbol: typeof baseToken.symbol === "string" ? baseToken.symbol : "TOKEN",
        side: row.side === "sell" ? "sell" : "buy",
        amountUsd: finite(row.amount_usd),
        priceUsd: finite(row.price_usd),
        wallet: row.maker,
        walletName: typeof makerInfo.name === "string" ? makerInfo.name : null,
        walletHandle: typeof makerInfo.twitter_username === "string" ? makerInfo.twitter_username : null,
        tags: Array.isArray(makerInfo.tags) ? makerInfo.tags.filter((tag): tag is string => typeof tag === "string") : [],
        openedOrAdded: row.is_open_or_close == null ? null : Number(row.is_open_or_close) === 0,
        timestamp: timestampSeconds == null ? null : new Date(timestampSeconds * 1000).toISOString(),
        priceChange: finite(row.price_change),
      }];
    });
    return { ...base, trades, fetchedAt: new Date().toISOString() };
  });
  return result.value;
}

export async function getGmgnWalletProfile(chain: string, address: string, period = "7d"): Promise<GmgnWalletProfile> {
  const base = { configured: hasApiKey(), chain, address, period, fetchedAt: new Date().toISOString(), stats: null } satisfies GmgnWalletProfile;
  if (!hasApiKey()) return base;
  const gmgnChain = requireChain(chain);
  const result = await cached(`gmgn:wallet-profile:${gmgnChain}:${address.toLowerCase()}:${period}`, 180, async () => {
    const response = await gmgnGet("/v1/user/wallet_stats", { chain: gmgnChain, wallet_address: address, period });
    const root = rec(unwrap(response));
    const stats = Array.isArray(root.list) ? rec(root.list[0]) : rec(root.stats ?? root);
    const pnl = rec(stats.pnl_stat);
    const common = rec(stats.common);
    return {
      ...base,
      fetchedAt: new Date().toISOString(),
      stats: {
        realizedProfitUsd: finite(stats.realized_profit),
        roiPct: ratioPct(stats.realized_profit_pnl ?? stats.pnl),
        winRatePct: ratioPct(pnl.winrate ?? stats.winrate),
        buys: finite(stats.buy ?? stats.buy_count),
        sells: finite(stats.sell ?? stats.sell_count),
        tokenCount: finite(pnl.token_num),
        averageHoldSeconds: finite(pnl.avg_holding_period),
        createdTokenCount: finite(common.created_token_count),
      },
    } satisfies GmgnWalletProfile;
  });
  return result.value;
}

