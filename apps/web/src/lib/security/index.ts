import { assessTokenRisk, type RiskAssessment, type RiskFactor } from "@clouds/core";
import { cached } from "@/lib/cache";
import { fetchJson } from "@/lib/http";

export interface HolderInfo {
  address: string;
  percentBps: number;
  tag: string | null;
  isContract: boolean | null;
  isLocked: boolean | null;
}

export interface SecurityReport {
  available: boolean;
  provider: "GoPlus" | "RugCheck" | null;
  reason: string | null;
  risk: RiskAssessment | null;
  holders: HolderInfo[];
  holderCount: number | null;
  lpLockedBps: number | null;
  creatorAddress: string | null;
  creatorPercentBps: number | null;
  mintAuthority: boolean | null;
  freezeAuthority: boolean | null;
  honeypot: boolean | null;
  buyTaxBps: number | null;
  sellTaxBps: number | null;
  openSource: boolean | null;
  proxy: boolean | null;
  blacklist: boolean | null;
  pausable: boolean | null;
  hiddenOwner: boolean | null;
  canTakeBackOwnership: boolean | null;
  slippageModifiable: boolean | null;
  antiWhale: boolean | null;
  flags: RiskFactor[];
  fetchedAt: string;
  sources: string[];
}

const GOPLUS_CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  bsc: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
  optimism: 10,
  avalanche: 43114,
  linea: 59144,
  mantle: 5000,
  scroll: 534352,
};

const unavailable = (reason: string): SecurityReport => ({
  available: false,
  provider: null,
  reason,
  risk: null,
  holders: [],
  holderCount: null,
  lpLockedBps: null,
  creatorAddress: null,
  creatorPercentBps: null,
  mintAuthority: null,
  freezeAuthority: null,
  honeypot: null,
  buyTaxBps: null,
  sellTaxBps: null,
  openSource: null,
  proxy: null,
  blacklist: null,
  pausable: null,
  hiddenOwner: null,
  canTakeBackOwnership: null,
  slippageModifiable: null,
  antiWhale: null,
  flags: [],
  fetchedAt: new Date().toISOString(),
  sources: [],
});

const boolOf = (v: unknown): boolean | null => {
  if (v === "1" || v === 1 || v === true) return true;
  if (v === "0" || v === 0 || v === false) return false;
  return null;
};

const pctToBps = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

const fractionToBps = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 10_000) : null;
};

const taxToBps = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  // GoPlus returns a fraction: "0.05" means 5%.
  return Math.round(n * 10_000);
};

interface GoPlusResult {
  code: number;
  message: string;
  result?: Record<
    string,
    {
      token_name?: string;
      token_symbol?: string;
      is_open_source?: string;
      is_proxy?: string;
      is_mintable?: string;
      is_honeypot?: string;
      buy_tax?: string;
      sell_tax?: string;
      holder_count?: string;
      holders?: Array<{ address: string; percent: string; tag?: string; is_contract?: number; is_locked?: number }>;
      lp_holders?: Array<{ address: string; percent: string; is_locked?: number; tag?: string }>;
      creator_address?: string;
      creator_percent?: string;
      is_blacklisted?: string;
      transfer_pausable?: string;
      hidden_owner?: string;
      can_take_back_ownership?: string;
      slippage_modifiable?: string;
      is_anti_whale?: string;
      cannot_sell_all?: string;
      cannot_buy?: string;
    }
  >;
}

async function goPlusReport(chain: string, address: string, liquidityUsd: number | null): Promise<SecurityReport> {
  const chainId = GOPLUS_CHAIN_IDS[chain];
  if (!chainId) return unavailable(`GoPlus does not cover ${chain} token security.`);
  const data = await fetchJson<GoPlusResult>(
    `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${address.toLowerCase()}`,
    { timeoutMs: 12_000, retries: 1 },
  );
  const result = data.result?.[address.toLowerCase()];
  if (!result) return unavailable("GoPlus returned no record for this contract.");

  const holders = (result.holders ?? []).map((h) => ({
    address: h.address,
    percentBps: fractionToBps(h.percent) ?? 0,
    tag: h.tag && h.tag.length > 0 ? h.tag : null,
    isContract: h.is_contract === 1 ? true : h.is_contract === 0 ? false : null,
    isLocked: h.is_locked === 1 ? true : h.is_locked === 0 ? false : null,
  }));

  const lpLockedBps =
    result.lp_holders && result.lp_holders.length > 0
      ? Math.round(
          result.lp_holders.reduce((s, h) => s + (h.is_locked === 1 ? (fractionToBps(h.percent) ?? 0) : 0), 0),
        )
      : null;

  const top10 = holders.slice(0, 10).reduce((s, h) => s + h.percentBps, 0);
  const risk = assessTokenRisk({
    honeypot: boolOf(result.is_honeypot),
    mintAuthority: boolOf(result.is_mintable),
    freezeAuthority: null,
    buyTaxBps: taxToBps(result.buy_tax),
    sellTaxBps: taxToBps(result.sell_tax),
    openSource: boolOf(result.is_open_source),
    proxy: boolOf(result.is_proxy),
    holderCount: result.holder_count ? Number(result.holder_count) : null,
    top10ShareBps: holders.length > 0 ? Math.min(10_000, top10) : null,
    lpLockedBps,
    liquidityUsd,
    creatorShareBps: fractionToBps(result.creator_percent),
    sources: ["GoPlus"],
  });

  const flags = risk.factors.filter((f) => f.severity !== "low");

  return {
    available: true,
    provider: "GoPlus",
    reason: null,
    risk,
    holders,
    holderCount: result.holder_count ? Number(result.holder_count) : null,
    lpLockedBps,
    creatorAddress: result.creator_address ?? null,
    creatorPercentBps: fractionToBps(result.creator_percent),
    mintAuthority: boolOf(result.is_mintable),
    freezeAuthority: null,
    honeypot: boolOf(result.is_honeypot),
    buyTaxBps: taxToBps(result.buy_tax),
    sellTaxBps: taxToBps(result.sell_tax),
    openSource: boolOf(result.is_open_source),
    proxy: boolOf(result.is_proxy),
    blacklist: boolOf(result.is_blacklisted),
    pausable: boolOf(result.transfer_pausable),
    hiddenOwner: boolOf(result.hidden_owner),
    canTakeBackOwnership: boolOf(result.can_take_back_ownership),
    slippageModifiable: boolOf(result.slippage_modifiable),
    antiWhale: boolOf(result.is_anti_whale),
    flags,
    fetchedAt: new Date().toISOString(),
    sources: ["GoPlus"],
  };
}

interface RugCheckReport {
  score?: number;
  score_normalised?: number;
  rugged?: boolean;
  totalHolders?: number;
  totalMarketLiquidity?: number;
  creator?: string;
  creatorBalance?: number;
  lpLockedPct?: number | null;
  token?: {
    mintAuthority?: string | null;
    freezeAuthority?: string | null;
    supply?: number;
    decimals?: number;
  };
  topHolders?: Array<{
    address: string;
    owner?: string;
    pct: number;
    insider?: boolean;
  }>;
  markets?: Array<{
    lp?: { lpLockedPct?: number | null; baseUSD?: number; quoteUSD?: number };
    pubkey?: string;
  }>;
  risks?: Array<{ name: string; description: string; score: number; level: string }>;
}

async function rugCheckReport(chain: string, address: string, liquidityUsd: number | null): Promise<SecurityReport> {
  if (chain !== "solana") return unavailable("RugCheck only covers Solana.");
  const report = await fetchJson<RugCheckReport>(`https://api.rugcheck.xyz/v1/tokens/${address}/report`, {
    timeoutMs: 15_000,
    retries: 0,
  });

  const holders = (report.topHolders ?? []).map((h) => ({
    address: h.owner ?? h.address,
    percentBps: Math.round((h.pct ?? 0) * 100),
    tag: h.insider ? "insider" : null,
    isContract: null,
    isLocked: null,
  }));
  const top10 = holders.slice(0, 10).reduce((s, h) => s + h.percentBps, 0);
  const lpLockedPct = report.lpLockedPct ?? report.markets?.find((m) => m.lp?.lpLockedPct != null)?.lp?.lpLockedPct ?? null;
  const mintAuthority = report.token?.mintAuthority ? true : report.token?.mintAuthority === null ? false : null;
  const freezeAuthority = report.token?.freezeAuthority ? true : report.token?.freezeAuthority === null ? false : null;
  const creatorShareBps =
    report.creatorBalance != null && report.token?.supply
      ? Math.round((report.creatorBalance / report.token.supply) * 10_000)
      : null;

  const risk = assessTokenRisk({
    honeypot: null,
    mintAuthority,
    freezeAuthority,
    buyTaxBps: null,
    sellTaxBps: null,
    openSource: true,
    proxy: null,
    holderCount: report.totalHolders ?? null,
    top10ShareBps: holders.length > 0 ? Math.min(10_000, top10) : null,
    lpLockedBps: lpLockedPct != null ? Math.round(lpLockedPct * 100) : null,
    liquidityUsd: liquidityUsd ?? report.totalMarketLiquidity ?? null,
    creatorShareBps,
    sources: ["RugCheck"],
  });

  const providerFlags: RiskFactor[] = (report.risks ?? []).map((r) => ({
    id: `rugcheck_${r.name.toLowerCase().replace(/\s+/g, "_")}`,
    label: r.name,
    severity: r.level === "danger" ? "high" : r.level === "warn" ? "medium" : "info",
    detail: r.description,
    source: "RugCheck",
    points: 0,
  }));

  return {
    available: true,
    provider: "RugCheck",
    reason: null,
    risk,
    holders,
    holderCount: report.totalHolders ?? null,
    lpLockedBps: lpLockedPct != null ? Math.round(lpLockedPct * 100) : null,
    creatorAddress: report.creator ?? null,
    creatorPercentBps: creatorShareBps,
    mintAuthority,
    freezeAuthority,
    honeypot: null,
    buyTaxBps: null,
    sellTaxBps: null,
    openSource: true,
    proxy: null,
    blacklist: null,
    pausable: null,
    hiddenOwner: null,
    canTakeBackOwnership: null,
    slippageModifiable: null,
    antiWhale: null,
    flags: [...providerFlags, ...risk.factors.filter((f) => f.severity === "high" || f.severity === "critical")],
    fetchedAt: new Date().toISOString(),
    sources: ["RugCheck"],
  };
}

export async function getSecurityReport(chain: string, address: string, liquidityUsd: number | null): Promise<SecurityReport> {
  const key = `security:${chain}:${address}:${Math.round((liquidityUsd ?? 0) / 1000)}`;
  try {
    const result = await cached(
      key,
      300,
      () => (chain === "solana" ? rugCheckReport(chain, address, liquidityUsd) : goPlusReport(chain, address, liquidityUsd)),
      900,
    );
    return result.value;
  } catch (error) {
    return unavailable(
      error instanceof Error
        ? `Security provider unavailable: ${error.message.slice(0, 120)}`
        : "Security provider unavailable.",
    );
  }
}
