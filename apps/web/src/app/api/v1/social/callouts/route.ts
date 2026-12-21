import crypto from "node:crypto";
import bs58 from "bs58";
import { verifyMessage, type Address } from "viem";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { calloutSchema, getChain, isAddressForChain } from "@clouds/core";
import { getEvmBalances, getSolanaBalances } from "@/lib/balances";
import { getTokenDetail } from "@/lib/market";
import { viewCallouts } from "@/lib/social-service";
import { z } from "zod";

const MIN_CALLOUT_HOLDING_USD = 5;
const SIGNATURE_MAX_AGE_MS = 10 * 60_000;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const createCalloutBodySchema = calloutSchema.extend({
  signature: z.string().min(10).max(512),
  signedMessage: z.string().min(10).max(1000),
});

async function verifyWalletSignature(
  family: "solana" | "evm",
  walletAddress: string,
  message: string,
  signature: string,
): Promise<boolean> {
  try {
    if (family === "evm") {
      return await verifyMessage({
        address: walletAddress as Address,
        message,
        signature: signature as `0x${string}`,
      });
    }
    const pubBytes = bs58.decode(walletAddress);
    if (pubBytes.length !== 32) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, pubBytes]),
      format: "der",
      type: "spki",
    });
    const sigBytes = signature.startsWith("0x")
      ? Buffer.from(signature.slice(2), "hex")
      : bs58.decode(signature);
    return crypto.verify(null, Buffer.from(message, "utf8"), key, sigBytes);
  } catch {
    return false;
  }
}

export const dynamic = "force-dynamic";

const querySchema = z.object({
  tab: z.enum(["latest", "following", "trending", "tokens"]).default("latest"),
  chain: z.string().max(40).optional(),
  direction: z.enum(["bullish", "bearish", "informational"]).optional(),
  username: z.string().max(30).optional(),
  tokenAddress: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export const GET = withApi(async (req, meta) => {
  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    throw new ApiError(422, "invalid_query", "Invalid feed parameters.", parsed.error.issues);
  }
  const params = parsed.data;
  const viewer = await getSessionUser();
  if (params.tab === "following" && !viewer) {
    return json({ callouts: [], requiresAuth: true, tab: params.tab }, meta);
  }

  const store = await getStore();
  const base = await store.listCallouts({
    followingOf: params.tab === "following" ? viewer?.id : undefined,
    chain: params.chain,
    direction: params.direction,
    username: params.username,
    tokenAddress: params.tokenAddress,
    limit: params.tab === "trending" ? 100 : params.limit,
    offset: params.tab === "trending" ? 0 : params.offset,
  });

  let views = await viewCallouts(store, base, viewer?.id ?? null);
  if (params.tab === "trending") {
    views = [...views]
      .sort(
        (a, b) =>
          b.likes * 3 + b.comments * 2 + (b.performance.returnBps ?? 0) / 1000 -
          (a.likes * 3 + a.comments * 2 + (a.performance.returnBps ?? 0) / 1000),
      )
      .slice(params.offset, params.offset + params.limit);
  }
  if (params.tab === "tokens") {
    const seen = new Set<string>();
    views = views.filter((view) => {
      const key = `${view.chain}:${view.tokenAddress}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  return json({ callouts: views, tab: params.tab, count: views.length }, meta);
});

export const POST = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`callout:create:${user.id}`, 6, 600, meta);
  const input = await readJson(req, createCalloutBodySchema);

  const walletAddress = input.walletAddress?.trim();
  if (!walletAddress || !isAddressForChain(input.chain, walletAddress)) {
    throw new ApiError(
      422,
      "wallet_required",
      "A valid connected wallet address for this chain is required to publish a callout.",
    );
  }

  const detail = await getTokenDetail(input.chain, input.tokenAddress);
  if (!detail) {
    throw new ApiError(
      422,
      "token_not_found",
      "A live pool is required before publishing a callout. Check the contract address and chain.",
    );
  }

  const msg = input.signedMessage;
  const tsMatch = /Timestamp:\s*(\d+)/.exec(msg);
  const ts = tsMatch ? Number(tsMatch[1]) : NaN;
  const now = Date.now();
  if (
    !msg.includes(user.id) ||
    !msg.toLowerCase().includes(detail.token.address.toLowerCase()) ||
    !msg.toLowerCase().includes(input.chain.toLowerCase()) ||
    !Number.isFinite(ts) ||
    Math.abs(now - ts) > SIGNATURE_MAX_AGE_MS
  ) {
    throw new ApiError(
      422,
      "invalid_signed_message",
      "Signed verification message is invalid or expired. Please sign again.",
    );
  }

  const chainDef = getChain(input.chain);
  if (!chainDef) {
    throw new ApiError(422, "unsupported_chain", "This chain is not supported.");
  }
  if (chainDef.family === "tron") {
    throw new ApiError(422, "unsupported_chain", "Callout verification is not available on this chain.");
  }

  const sigValid = await verifyWalletSignature(
    chainDef.family,
    walletAddress,
    msg,
    input.signature,
  );
  if (!sigValid) {
    throw new ApiError(
      403,
      "invalid_signature",
      "Wallet ownership signature verification failed.",
    );
  }

  const livePrice = detail.token.priceUsd;
  if (livePrice == null || !Number.isFinite(livePrice) || livePrice <= 0) {
    throw new ApiError(
      422,
      "price_unavailable",
      "Cannot verify $5 minimum holding without a live USD price for this token.",
    );
  }

  const balances =
    chainDef.family === "solana"
      ? await getSolanaBalances(walletAddress)
      : await getEvmBalances(input.chain, walletAddress, [detail.token.address]);

  const targetAddr = detail.token.address.toLowerCase();
  const isNative = targetAddr === chainDef.native.address.toLowerCase();
  const matchedBalance = isNative
    ? balances.native
    : balances.tokens.find((t) => t.mint.toLowerCase() === targetAddr) ?? null;

  const uiAmount = matchedBalance?.uiAmount ?? 0;
  const holdingUsd = uiAmount * livePrice;

  if (!Number.isFinite(holdingUsd) || holdingUsd < MIN_CALLOUT_HOLDING_USD) {
    throw new ApiError(
      403,
      "insufficient_holding",
      `You must hold at least $${MIN_CALLOUT_HOLDING_USD.toFixed(2)} of ${detail.token.symbol} in your verified wallet to publish a callout (verified balance: $${holdingUsd.toFixed(2)}).`,
    );
  }

  // Never label FDV as market cap at callout creation: store a market cap
  // only when the provider reported circulating supply.
  const liveMarketCap = detail.token.marketCapUsd ?? null;
  const store = await getStore();

  const callout = await store.createCallout({
    userId: user.id,
    chain: input.chain,
    tokenAddress: detail.token.address,
    tokenSymbol: detail.token.symbol,
    tokenName: detail.token.name,
    direction: input.direction,
    entryPriceUsd: input.entryPrice ? Number(input.entryPrice) : livePrice,
    marketCapUsdAtCallout: input.marketCapUsd ? Number(input.marketCapUsd) : liveMarketCap,
    targetPriceUsd: input.targetPrice ? Number(input.targetPrice) : null,
    stopPriceUsd: input.stopPrice ? Number(input.stopPrice) : null,
    horizon: input.horizon ?? null,
    thesis: input.thesis,
    tags: input.tags ?? [],
    txHash: input.txHash ?? null,
    walletAddress,
    verification: "verified",
    visibility: input.visibility,
    closedAt: null,
    closedPriceUsd: null,
  });

  await store.appendAudit({
    actorId: user.id,
    action: "callout.holding_verified",
    targetType: "callout",
    targetId: callout.id,
    metadata: {
      chain: callout.chain,
      walletAddress,
      uiAmount,
      holdingUsd: Number(holdingUsd.toFixed(2)),
    },
  });

  const followers = await store.listFollowers(user.id);
  await Promise.all(
    followers.slice(0, 100).map((followerId) =>
      store.createNotification({
        userId: followerId,
        type: "social",
        title: `${user.displayName} posted a ${input.direction} callout on ${detail.token.symbol}`,
        body: input.thesis.slice(0, 140),
        href: `/social/${callout.id}`,
      }),
    ),
  );

  const [view] = await viewCallouts(store, [callout], user.id);
  return json({ callout: view }, meta, 201);
});
