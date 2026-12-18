import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { loadPortfolioSnapshot } from "@/lib/portfolio-service";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  const user = await requireSessionUser();
  await enforceRateLimit(`portfolio:${user.id}:${clientIp(req)}`, 20, 60, meta);
  const store = await getStore();
  const snapshot = await loadPortfolioSnapshot(store, user.id);
  // `decimalsMap` is an internal helper for the server ledger; do not ship it
  // to clients.
  const { decimalsMap: _internalDecimals, ...clientSnapshot } = snapshot;
  void _internalDecimals;
  return json(clientSnapshot, meta);
});
