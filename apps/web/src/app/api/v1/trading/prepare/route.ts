import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { getStoredQuote, prepareSwap } from "@/lib/trading";
import { isAddressForChain } from "@clouds/core";

export const dynamic = "force-dynamic";

const schema = z.object({
  quoteId: z.string().min(1).max(200),
  walletAddress: z.string().trim().min(20).max(100),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`trading:prepare:${clientIp(req)}`, 20, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, schema);
  const stored = await getStoredQuote(input.quoteId);
  if (!stored) throw new ApiError(410, "quote_expired", "This quote expired. Request a fresh quote.");
  if (!isAddressForChain(stored.view.chain, input.walletAddress)) {
    throw new ApiError(422, "invalid_wallet", "Wallet address does not match the quote chain.");
  }

  const prepared = await prepareSwap(input.quoteId, input.walletAddress);

  // The execution wallet must be attributable to the signed-in user. Linking is
  // unverified by design (the user still signs every transaction), but it keeps
  // portfolio and fee records scoped to the account.
  const store = await getStore();
  await store.upsertWallet({
    userId: user.id,
    chain: stored.view.chain,
    address: input.walletAddress,
    label: "Connected wallet",
    provider: "external",
    isPrimary: false,
  });

  return json({ prepared }, meta);
});
