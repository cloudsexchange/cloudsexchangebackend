import { z } from "zod";
import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().email(),
  password: z.string(),
  username: z.string().optional(),
  displayName: z.string().optional(),
  birthDate: z.string().optional(),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`auth:signup:${clientIp(req)}`, 10, 600, meta);
  await readJson(req, schema);
  throw new ApiError(
    403,
    "auth_method_disabled",
    "Email/password signup is disabled. All accounts are created through Privy — sign in with Google, X, email magic link, or an external wallet instead.",
  );
});
