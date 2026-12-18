import { withApi, json, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { createPrivyAuthToken } from "@/lib/auth/privy-jwt";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:privy-token:${clientIp(req)}`, 60, 60, meta);
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "unauthorized", "Sign in to CloudsExchange first.");
  if (user.authMode !== "supabase") {
    throw new ApiError(403, "unsupported_auth_mode", "Privy account sync requires a Supabase-authenticated CloudsExchange account.");
  }
  if (!process.env.PRIVY_JWT_PRIVATE_KEY) {
    throw new ApiError(503, "privy_jwt_not_configured", "Clouds to Privy account sync is not configured yet.");
  }
  return json({ token: createPrivyAuthToken(user.id) }, meta);
});
