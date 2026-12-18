import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { listPools, type MarketPool } from "@/lib/market";
import { getPublicConfig } from "@/lib/env";
import { getChain } from "@clouds/core";

export const dynamic = "force-dynamic";

const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum"];
const CHAIN_NAMES: Record<string, string> = {
  solana: "Solana",
  ethereum: "Ethereum",
  base: "Base",
  bsc: "BNB Chain",
  arbitrum: "Arbitrum",
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function summarize(pools: MarketPool[]) {
  const priced = pools.filter((pool) => pool.priceUsd != null);
  const changes = priced.map((pool) => pool.change.h24).filter((v): v is number => v != null && Number.isFinite(v));
  const gainers = changes.filter((value) => value > 0).length;
  const losers = changes.filter((value) => value < 0).length;
  const volume = pools.reduce((sum, pool) => sum + (pool.volume.h24 ?? 0), 0);
  const liquidity = pools.reduce((sum, pool) => sum + (pool.liquidityUsd ?? 0), 0);
  const newPools = pools.filter((pool) => {
    if (!pool.createdAt) return false;
    return Date.now() - new Date(pool.createdAt).getTime() < 24 * 60 * 60 * 1000;
  }).length;
  const medianChange = median(changes);
  const breadth = changes.length > 0 ? gainers / changes.length : null;

  let regime: "risk_on" | "neutral" | "risk_off" | "insufficient_data" = "insufficient_data";
  if (medianChange != null && breadth != null) {
    if (medianChange > 2 && breadth >= 0.6) regime = "risk_on";
    else if (medianChange < -2 && breadth <= 0.4) regime = "risk_off";
    else regime = "neutral";
  }

  return {
    pools: pools.length,
    volume24hUsd: volume,
    liquidityUsd: liquidity,
    gainers,
    losers,
    medianChange24h: medianChange,
    breadth,
    newPools24h: newPools,
    regime,
    turnover: liquidity > 0 ? volume / liquidity : null,
  };
}

function briefing(summary: ReturnType<typeof summarize>, pools: MarketPool[]): string[] {
  const lines: string[] = [];
  if (summary.pools === 0) {
    return ["No live pools were returned by the market providers, so there is nothing to summarize."];
  }
  const breadthPct = summary.breadth == null ? null : Math.round(summary.breadth * 100);
  lines.push(
    `${summary.pools} live pools across ${CHAINS.length} chains. 24h volume is $${Math.round(summary.volume24hUsd).toLocaleString("en-US")} against $${Math.round(summary.liquidityUsd).toLocaleString("en-US")} of tracked liquidity.`,
  );
  if (summary.medianChange24h != null && breadthPct != null) {
    lines.push(
      `Median 24h change is ${summary.medianChange24h.toFixed(2)}% with ${breadthPct}% of priced pools positive (${summary.gainers} up / ${summary.losers} down).`,
    );
  }
  if (summary.regime !== "insufficient_data") {
    const wording = {
      risk_on: "Broad participation and positive median returns indicate a risk-on tape.",
      neutral: "Participation is mixed and median returns are close to flat, which reads as a neutral tape.",
      risk_off: "Weak breadth and negative median returns indicate a risk-off tape.",
      insufficient_data: "",
    }[summary.regime];
    lines.push(wording);
  }

  const turnover = pools
    .filter((pool) => (pool.liquidityUsd ?? 0) >= 50_000)
    .map((pool) => ({ pool, ratio: (pool.volume.h24 ?? 0) / Math.max(1, pool.liquidityUsd ?? 1) }))
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 3);
  if (turnover.length > 0) {
    lines.push(
      `Highest turnover relative to liquidity: ${turnover
        .map((item) => `${item.pool.baseToken.symbol} on ${CHAIN_NAMES[item.pool.chain] ?? item.pool.chain} (${item.ratio.toFixed(1)}×)`)
        .join(", ")}. High turnover with thin liquidity can also mean unstable price discovery.`,
    );
  }
  if (summary.newPools24h > 0) {
    lines.push(`${summary.newPools24h} of these pools were created in the last 24 hours. New pools carry elevated honeypot and rug risk; check the security panel first.`);
  }
  return lines;
}

async function aiNarrative(summary: ReturnType<typeof summarize>, pools: MarketPool[]): Promise<{ text: string | null; error: string | null }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { text: null, error: null };
  const top = [...pools]
    .sort((a, b) => (b.volume.h24 ?? 0) - (a.volume.h24 ?? 0))
    .slice(0, 10)
    .map((pool) => `${pool.baseToken.symbol} ${pool.chain} vol24h=$${Math.round(pool.volume.h24 ?? 0)} chg24h=${(pool.change.h24 ?? 0).toFixed(2)}% liq=$${Math.round(pool.liquidityUsd ?? 0)}`)
    .join("; ");
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
        temperature: 0.2,
        max_tokens: 260,
        messages: [
          {
            role: "system",
            content:
              "You are a crypto market analyst writing a short factual briefing. Use only the supplied numbers. Never invent prices, flows, holders, or news. Two short paragraphs maximum. State uncertainty explicitly.",
          },
          {
            role: "user",
            content: `Summary: ${JSON.stringify(summary)}\nTop pools: ${top}`,
          },
        ],
      }),
    });
    clearTimeout(timer);
    if (!response.ok) {
      return { text: null, error: `AI provider returned HTTP ${response.status}.` };
    }
    const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const text = payload.choices?.[0]?.message?.content?.trim() ?? null;
    return { text, error: text ? null : "AI provider returned an empty response." };
  } catch (error) {
    return { text: null, error: error instanceof Error ? error.message : "AI request failed." };
  }
}

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`intelligence:${clientIp(req)}`, 20, 60, meta);
  const config = getPublicConfig();
  let pools: MarketPool[] = [];
  let failures: string[] = [];
  try {
    const result = await listPools({ chains: CHAINS, feed: "volume", limit: 200 });
    pools = result.pools;
    failures = result.failures;
  } catch {
    failures = CHAINS;
  }

  const summary = summarize(pools);
  const lines = briefing(summary, pools);
  const ai = config.providers.ai ? await aiNarrative(summary, pools) : { text: null, error: null };

  const movers = {
    gainers: [...pools]
      .filter((pool) => pool.change.h24 != null)
      .sort((a, b) => (b.change.h24 ?? 0) - (a.change.h24 ?? 0))
      .slice(0, 8)
      .map((pool) => ({
        chain: pool.chain,
        chainName: getChain(pool.chain)?.name ?? pool.chain,
        symbol: pool.baseToken.symbol,
        name: pool.baseToken.name,
        address: pool.baseToken.address,
        priceUsd: pool.priceUsd,
        change24h: pool.change.h24,
        volume24hUsd: pool.volume.h24,
        liquidityUsd: pool.liquidityUsd,
      })),
    losers: [...pools]
      .filter((pool) => pool.change.h24 != null)
      .sort((a, b) => (a.change.h24 ?? 0) - (b.change.h24 ?? 0))
      .slice(0, 8)
      .map((pool) => ({
        chain: pool.chain,
        chainName: getChain(pool.chain)?.name ?? pool.chain,
        symbol: pool.baseToken.symbol,
        name: pool.baseToken.name,
        address: pool.baseToken.address,
        priceUsd: pool.priceUsd,
        change24h: pool.change.h24,
        volume24hUsd: pool.volume.h24,
        liquidityUsd: pool.liquidityUsd,
      })),
  };

  return json(
    {
      summary,
      briefing: lines,
      movers,
      ai: {
        configured: config.providers.ai,
        narrative: ai.text,
        error: ai.error,
        model: config.providers.ai ? process.env.OPENAI_MODEL ?? "gpt-4o-mini" : null,
        note: config.providers.ai
          ? "AI narrative is generated from the numbers in this response only."
          : "OPENAI_API_KEY is not configured. The rule-based briefing below is computed from live provider data.",
      },
      failures,
      partial: failures.length > 0,
      chains: CHAINS.map((chain) => ({ id: chain, name: CHAIN_NAMES[chain] ?? chain })),
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
