import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser, requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import type { TrackerEntityType, TrackerRecord } from "@/lib/db/types";
import { cached } from "@/lib/cache";
import { getChain, isAddressForChain } from "@clouds/core";

export const dynamic = "force-dynamic";

/* -------------------------------------------------------------------------- */
/*  Wallet activity feed (Helius)                                             */
/* -------------------------------------------------------------------------- */

interface HeliusTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  fromTokenAccount?: string;
  toTokenAccount?: string;
  mint?: string;
  tokenAmount?: number;
  rawTokenAmount?: { tokenAmount?: string; decimals?: number };
}

interface HeliusTransaction {
  signature?: string;
  timestamp?: number;
  type?: string;
  description?: string;
  fee?: number;
  source?: string;
  tokenTransfers?: HeliusTransfer[];
  nativeTransfers?: { fromUserAccount?: string; toUserAccount?: string; amount?: number }[];
}

export interface TrackedActivity {
  signature: string;
  timestamp: number | null;
  type: string | null;
  description: string | null;
  feeSol: number | null;
  swaps: { side: "buy" | "sell"; mint: string; amount: number | null }[];
  solDelta: number | null;
}

/**
 * Wallet tracker activity feed. Solana only - powered by the Helius
 * enhanced-transactions API with a 60s shared cache so N users tracking the
 * same wallet produce one upstream call. EVM returns an honest empty state;
 * per-chain explorer indexing is not implemented.
 */
async function readWalletActivity(chain: string, address: string) {
  if (chain !== "solana") {
    return {
      configured: false,
      transactions: [] as TrackedActivity[],
      note: "On-chain activity tracking is currently Solana-only. Balances are available for all supported chains.",
    };
  }
  const heliusKey = process.env.HELIUS_API_KEY?.trim();
  if (!heliusKey) {
    return {
      configured: false,
      transactions: [] as TrackedActivity[],
      note: "Activity tracking is not configured on this deployment (HELIUS_API_KEY missing).",
    };
  }
  const result = await cached(`tracker:solana:${address}`, 60, async () => {
    const response = await fetch(
      `https://api.helius.xyz/v0/addresses/${encodeURIComponent(address)}/transactions?api-key=${encodeURIComponent(heliusKey)}&limit=20`,
      { cache: "no-store" },
    );
    if (!response.ok) throw new ApiError(502, "helius_error", `Helius returned ${response.status}.`);
    const transactions = (await response.json()) as HeliusTransaction[];
    if (!Array.isArray(transactions)) return [] as TrackedActivity[];
    return transactions
      .slice(0, 20)
      .map((tx): TrackedActivity | null => {
        if (!tx.signature) return null;
        const wallet = address.toLowerCase();
        const swaps = (tx.tokenTransfers ?? [])
          .filter((t) => t.mint)
          .map((t) => {
            const received = t.toUserAccount?.toLowerCase() === wallet;
            const sent = t.fromUserAccount?.toLowerCase() === wallet;
            if (!received && !sent) return null;
            const raw = t.rawTokenAmount;
            const decimals = raw?.decimals ?? 0;
            const amount =
              raw?.tokenAmount != null ? Number(raw.tokenAmount) / 10 ** decimals : t.tokenAmount ?? null;
            return { side: (received ? "buy" : "sell") as "buy" | "sell", mint: t.mint!, amount };
          })
          .filter((s): s is NonNullable<typeof s> => s !== null)
          .slice(0, 4);
        // Helius nativeTransfers amounts are already denominated in SOL.
        const solDelta = (tx.nativeTransfers ?? [])
          .filter(
            (t) =>
              t.fromUserAccount?.toLowerCase() === wallet || t.toUserAccount?.toLowerCase() === wallet,
          )
          .reduce((sum, t) => {
            const amount = t.amount ?? 0;
            return sum + (t.fromUserAccount?.toLowerCase() === wallet ? -amount : amount);
          }, 0);
        return {
          signature: tx.signature,
          timestamp: tx.timestamp ?? null,
          type: tx.type ?? null,
          description: tx.description ?? null,
          feeSol: tx.fee != null ? tx.fee / 1e9 : null,
          swaps,
          solDelta: solDelta !== 0 ? solDelta : null,
        };
      })
      .filter((t): t is TrackedActivity => t !== null);
  });
  return { configured: true, transactions: result.value, stale: result.stale, note: undefined as string | undefined };
}

/* -------------------------------------------------------------------------- */
/*  Server-backed trackers                                                    */
/* -------------------------------------------------------------------------- */

const walletConditionsSchema = z
  .object({
    swapsOnly: z.boolean().optional(),
    minSolMovement: z.number().finite().positive().optional(),
  })
  .strict();

const tokenConditionsSchema = z
  .object({
    priceAbove: z.number().finite().positive().optional(),
    priceBelow: z.number().finite().positive().optional(),
    marketCapAbove: z.number().finite().positive().optional(),
    marketCapBelow: z.number().finite().positive().optional(),
    volumeAbove: z.number().finite().positive().optional(),
    change24hAbove: z.number().finite().optional(),
    change24hBelow: z.number().finite().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Add at least one alert condition.",
  });

const traderConditionsSchema = z
  .object({
    newTrades: z.boolean().optional(),
    newCallouts: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.newTrades === true || value.newCallouts === true, {
    message: "Choose at least one activity to watch.",
  });

const entityTypeSchema = z.enum(["wallet", "token", "trader"]);
const baseFields = {
  label: z.string().trim().max(60).optional(),
  enabled: z.boolean().optional(),
};

const createSchema = z.discriminatedUnion("entityType", [
  z.object({
    entityType: z.literal("wallet"),
    chain: z.string().trim().min(1).max(40),
    address: z.string().trim().min(1).max(128),
    conditions: walletConditionsSchema.optional(),
    ...baseFields,
  }),
  z.object({
    entityType: z.literal("token"),
    chain: z.string().trim().min(1).max(40),
    address: z.string().trim().min(1).max(128),
    conditions: tokenConditionsSchema,
    ...baseFields,
  }),
  z.object({
    entityType: z.literal("trader"),
    address: z.string().trim().min(1).max(60),
    conditions: traderConditionsSchema.optional(),
    ...baseFields,
  }),
]);

const patchSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().max(60).nullable().optional(),
  conditions: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

const conditionsSchemaFor = (entityType: TrackerEntityType) =>
  entityType === "wallet"
    ? walletConditionsSchema
    : entityType === "token"
      ? tokenConditionsSchema
      : traderConditionsSchema;

const MAX_TRACKERS_PER_USER = 40;

async function validateTarget(
  store: Awaited<ReturnType<typeof getStore>>,
  entityType: TrackerEntityType,
  chain: string,
  address: string,
): Promise<{ chain: string; address: string; label?: string }> {
  if (entityType === "trader") {
    const username = address.replace(/^@/, "").toLowerCase();
    const profile = await store.getProfileByUsername(username);
    if (!profile) throw new ApiError(404, "trader_not_found", "No trader exists with that username.");
    return { chain: "all", address: profile.username };
  }
  const chainDef = getChain(chain);
  if (!chainDef) throw new ApiError(422, "unsupported_chain", "Unsupported chain.");
  if (chainDef.family === "tron") {
    throw new ApiError(422, "unsupported_chain", "Trackers are not supported on Tron.");
  }
  if (!isAddressForChain(chain, address)) {
    throw new ApiError(422, "invalid_address", "Enter a valid address for this chain.");
  }
  return { chain, address };
}

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`trackers:${clientIp(req)}`, 90, 60, meta);
  const url = req.nextUrl;
  const chain = url.searchParams.get("chain");
  const address = url.searchParams.get("address");

  // Back-compat: activity feed lookup by chain+address.
  if (chain || address) {
    const chainValue = chain ?? "solana";
    const addressValue = address ?? "";
    if (!isAddressForChain(chainValue, addressValue)) {
      throw new ApiError(422, "invalid_address", "Enter a valid address for this chain.");
    }
    const activity = await readWalletActivity(chainValue, addressValue);
    return json({ chain: chainValue, address: addressValue, ...activity }, meta);
  }

  const user = await getSessionUser();
  if (!user) return json({ trackers: [] as TrackerRecord[], events: [], requiresAuth: true }, meta);
  const store = await getStore();
  const [trackers, events] = await Promise.all([
    store.listTrackers(user.id),
    store.listTrackerEvents(user.id, 100),
  ]);
  return json({ trackers, events }, meta);
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`trackers:${clientIp(req)}`, 40, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, createSchema);
  const store = await getStore();
  const target = await validateTarget(
    store,
    input.entityType,
    input.entityType === "trader" ? "all" : input.chain,
    input.address,
  );

  const existing = await store.listTrackers(user.id);
  if (existing.length >= MAX_TRACKERS_PER_USER) {
    throw new ApiError(422, "tracker_limit", `You can keep up to ${MAX_TRACKERS_PER_USER} trackers.`);
  }
  const duplicate = existing.find(
    (tracker) =>
      tracker.entityType === input.entityType &&
      tracker.chain === target.chain &&
      tracker.address.toLowerCase() === target.address.toLowerCase(),
  );
  if (duplicate) {
    throw new ApiError(409, "duplicate_tracker", "You are already tracking that target.");
  }

  const conditions =
    input.entityType === "wallet"
      ? { swapsOnly: true, ...(input.conditions ?? {}) }
      : input.entityType === "trader"
        ? { newTrades: true, newCallouts: true, ...(input.conditions ?? {}) }
        : input.conditions;

  const tracker = await store.createTracker({
    userId: user.id,
    entityType: input.entityType,
    chain: target.chain,
    address: target.address,
    label: input.label?.trim() || null,
    conditions,
    enabled: input.enabled ?? true,
  });
  await store.appendAudit({
    actorId: user.id,
    action: "tracker.created",
    targetType: "tracker",
    targetId: tracker.id,
    metadata: { entityType: tracker.entityType, chain: tracker.chain, address: tracker.address },
  });
  return json({ tracker }, meta, 201);
});

export const PATCH = withApi(async (req, meta) => {
  await enforceRateLimit(`trackers:${clientIp(req)}`, 60, 60, meta);
  const user = await requireSessionUser();
  const input = await readJson(req, patchSchema);
  const store = await getStore();
  const trackers = await store.listTrackers(user.id);
  const existing = trackers.find((tracker) => tracker.id === input.id);
  if (!existing) throw new ApiError(404, "not_found", "Tracker not found.");

  let conditions: Record<string, unknown> | undefined;
  if (input.conditions !== undefined) {
    const parsed = conditionsSchemaFor(existing.entityType).safeParse(input.conditions);
    if (!parsed.success) {
      throw new ApiError(422, "invalid_conditions", parsed.error.issues[0]?.message ?? "Invalid conditions.");
    }
    conditions =
      existing.entityType === "wallet"
        ? { swapsOnly: true, ...parsed.data }
        : existing.entityType === "trader"
          ? { newTrades: true, newCallouts: true, ...parsed.data }
          : parsed.data;
  }

  const updated = await store.updateTracker(user.id, input.id, {
    ...(input.label !== undefined ? { label: input.label?.trim() || null } : {}),
    ...(conditions !== undefined ? { conditions } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    // Re-arm crossing detection when conditions change.
    ...(conditions !== undefined ? { lastValue: {} } : {}),
  });
  if (!updated) throw new ApiError(404, "not_found", "Tracker not found.");
  return json({ tracker: updated }, meta);
});

export const DELETE = withApi(async (req, meta) => {
  await enforceRateLimit(`trackers:${clientIp(req)}`, 40, 60, meta);
  const user = await requireSessionUser();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) throw new ApiError(422, "missing_id", "Tracker id is required.");
  const store = await getStore();
  const existing = (await store.listTrackers(user.id)).find((tracker) => tracker.id === id);
  if (!existing) throw new ApiError(404, "not_found", "Tracker not found.");
  await store.deleteTracker(user.id, id);
  await store.appendAudit({
    actorId: user.id,
    action: "tracker.deleted",
    targetType: "tracker",
    targetId: id,
    metadata: { entityType: existing.entityType },
  });
  return json({ ok: true }, meta);
});
