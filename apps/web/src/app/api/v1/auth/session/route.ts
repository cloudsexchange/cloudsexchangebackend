import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { getPublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:session:${clientIp(req)}`, 240, 60, meta);
  const user = await getSessionUser();
  const config = getPublicConfig();
  return json(
    {
      user,
      mode: config.auth.supabaseConfigured ? "supabase" : config.auth.localAuthAllowed ? "local" : "disabled",
      privyAppId: config.wallets.privyAppId,
    },
    meta,
  );
});
