import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`api:check-username:${clientIp(req)}`, 30, 60, meta);
  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username");
  if (!username || username.length < 3) {
    throw new ApiError(400, "invalid_username", "Username must be at least 3 characters.");
  }
  const store = await getStore();
  const existing = await store.getProfileByUsername(username.trim().toLowerCase());
  return json({ exists: !!existing }, meta);
});
