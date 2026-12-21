import { withApiContext, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { isAddressForChain, getChain } from "@clouds/core";
import { getTrades, getTokenDetail, type MarketTrade } from "@/lib/market";
import { birdeyeConfigured, birdeyeTrades } from "@/lib/birdeye";
import { recentTrades } from "@/lib/market/live";
import { readWorkerTradesForToken, noteTokenFocus } from "@/lib/market/remote-solana";
import { readEvmTrades } from "@/lib/market/live-bus";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ chain: string; address: string }>;
}

const birdeyeToMarket = (t: { txHash: string | null; side: "buy" | "sell" | null; volumeUsd: number | null; priceUsd: number | null; wallet: string | null; timestamp: string | null }, index: number): MarketTrade => ({
  // Some providers omit the signature — synthesize a stable dedupe key so the
  // trade still renders instead of being dropped.
  txHash: t.txHash ?? `birdeye-${index}-${t.timestamp ?? ""}`,
  side: t.side ?? "buy",
  volumeUsd: t.volumeUsd,
  priceUsd: t.priceUsd,
  baseAmount: null,
  quoteAmount: null,
  wallet: t.wallet,
  timestamp: t.timestamp ?? new Date().toISOString(),
  block: null,
});

export const GET = withApiContext<Context>(async (req, context, meta) => {
  const { chain, address } = await context.params;
  if (!getChain(chain)?.marketNetwork) throw new ApiError(404, "unknown_chain", "Chain has no live market feed.");
  if (!isAddressForChain(chain, address)) throw new ApiError(422, "invalid_address", "Invalid token address.");

  // Token pages poll trades every 1s (60/min) — 40/min guaranteed 429s.
  await enforceRateLimit(`market:trades:${clientIp(req)}`, 120, 60, meta);

  // Chain-indexer prints buffered in-process are fresher than any provider
  // poll — merge them ahead of provider history, deduped by tx hash. The
  // Redis lists back this up so every serverless instance sees the same swaps.
  // Keep the worker writing per-mint swaps while this page is open. Fire and
  // forget: the write is coalesced for 60s and never blocks the response.
  if (chain === "solana") void noteTokenFocus(address);

  const [workerTrades, evmTrades, bufferedLocal] = await Promise.all([
    chain === "solana" ? readWorkerTradesForToken(address, 100).catch(() => []) : Promise.resolve([]),
    chain === "solana" ? Promise.resolve([]) : readEvmTrades(chain, address, 100).catch(() => []),
    Promise.resolve(recentTrades(chain, address, 60)),
  ]);
  const buffered = [...workerTrades, ...evmTrades, ...bufferedLocal].map((t): MarketTrade => ({
    txHash: t.txHash,
    side: t.side,
    volumeUsd: t.volumeUsd,
    priceUsd: t.priceUsd,
    baseAmount: t.baseAmount,
    quoteAmount: t.quoteAmount,
    wallet: t.wallet,
    timestamp: t.timestamp,
    block: null,
  }));

  const merge = (provider: MarketTrade[]) => {
    const seen = new Set<string>();
    return [...buffered, ...provider].filter((t) => {
      const key = `${t.txHash}:${t.timestamp}:${t.side}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 100);
  };

  // Birdeye swap feed is the freshest provider source when configured;
  // GeckoTerminal pool trades are the always-available fallback.
  if (birdeyeConfigured()) {
    const birdeye = (await birdeyeTrades(chain, address, 60)).map(birdeyeToMarket);
    if (birdeye.length > 0) {
      return json({ trades: merge(birdeye), pool: null, source: "Birdeye trades + chain index" }, meta);
    }
  }

  let pool = req.nextUrl.searchParams.get("pool");
  if (!pool) {
    const detail = await getTokenDetail(chain, address);
    pool = detail?.primaryPool?.poolAddress ?? null;
  }
  if (!pool) {
    return json({ trades: merge([]), pool: null, source: buffered.length ? "chain index" : undefined }, meta);
  }

  const trades = await getTrades(chain, pool);
  return json({ trades: merge(trades), pool, source: "GeckoTerminal trades + chain index" }, meta);
});
