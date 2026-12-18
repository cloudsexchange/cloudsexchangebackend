import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`fees:${clientIp(req)}`, 120, 60, meta);
  const user = await requireSessionUser();
  const store = await getStore();
  const fees = await store.listFees(user.id, 200);

  const totals = fees.reduce(
    (acc, fee) => {
      acc.grossCents += BigInt(fee.grossNotionalUsdCents || "0");
      acc.feeCents += BigInt(fee.feeUsdCents || "0");
      acc.byStatus[fee.status] = (acc.byStatus[fee.status] ?? 0) + 1;
      return acc;
    },
    { grossCents: 0n, feeCents: 0n, byStatus: {} as Record<string, number> },
  );

  return json(
    {
      fees: fees.map((fee) => ({
        ...fee,
        grossNotionalUsd: Number(fee.grossNotionalUsdCents) / 100,
        feeUsd: Number(fee.feeUsdCents) / 100,
      })),
      totals: {
        entries: fees.length,
        grossNotionalUsdCents: totals.grossCents.toString(),
        feeUsdCents: totals.feeCents.toString(),
        grossNotionalUsd: Number(totals.grossCents) / 100,
        feeUsd: Number(totals.feeCents) / 100,
        byStatus: totals.byStatus,
      },
      feeBps: 75,
      basis:
        "Fees are accrued only on completed swaps at 75 bps of notional, stored as integer cents, and keyed by transaction hash for idempotency.",
    },
    meta,
  );
});
