import { withApi, json, readJson, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { tradeQuoteSchema } from "@clouds/core";
import { createQuote } from "@/lib/trading";

export const dynamic = "force-dynamic";

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`trading:quote:${clientIp(req)}`, 60, 60, meta);
  await requireSessionUser();
  const input = await readJson(req, tradeQuoteSchema);
  const quote = await createQuote({
    chain: input.chain,
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amount: input.amount,
    side: input.side,
    slippageBps: input.slippageBps,
    walletAddress: input.walletAddress ?? null,
  });
  return json({ quote }, meta);
});
