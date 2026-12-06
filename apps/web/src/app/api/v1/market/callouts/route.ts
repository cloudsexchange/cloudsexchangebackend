import { NextRequest } from "next/server";
import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { listCallouts } from "@/lib/market/callouts";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: NextRequest, meta) => {
  await enforceRateLimit(`market:callouts:${clientIp(req)}`, 40, 60, meta);
  const limit = Math.max(1, Math.min(200, Number(req.nextUrl.searchParams.get("limit") ?? "100") || 100));
  const chain = req.nextUrl.searchParams.get("chain")?.trim() || null;
  const type = req.nextUrl.searchParams.get("type")?.trim() || null;
  const source = req.nextUrl.searchParams.get("source")?.trim() || null;

  let callouts = await listCallouts(200);
  if (chain) callouts = callouts.filter((c) => c.chain === chain);
  if (type) callouts = callouts.filter((c) => c.type === type);
  if (source) callouts = callouts.filter((c) => c.source === source);

  return json({ callouts: callouts.slice(0, limit), fetchedAt: new Date().toISOString() }, meta);
});
