import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { walletLinkSchema } from "@clouds/core";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`wallets:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const wallets = await store.listWallets(user.id);
  return json({ wallets }, meta);
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`wallets:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, walletLinkSchema);
  const store = await getStore();
  const wallet = await store.upsertWallet({
    userId: user.id,
    chain: input.chain,
    address: input.address,
    label: input.label ?? null,
    provider: input.provider,
    isPrimary: input.makePrimary,
  });
  await store.appendAudit({
    actorId: user.id,
    action: "wallet.linked",
    targetType: "wallet",
    targetId: wallet.id,
    metadata: { chain: wallet.chain, address: wallet.address, provider: wallet.provider, verification: "unverified" },
  });
  return json({ wallet }, meta, 201);
});

export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`wallets:${clientIp(req)}`, 30, 60, meta);
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Wallet id is required.");
  const store = await getStore();
  await store.removeWallet(user.id, id);
  return json({ ok: true }, meta);
});
