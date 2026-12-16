import { withApi, json, ApiError, enforceRateLimit, clientIp, readJson } from "@/lib/api";
import { joinWaitlist, waitlistSchema } from "@/lib/waitlist";

export const dynamic = "force-dynamic";

/**
 * Public waitlist signup. Validation, normalization and dedupe happen
 * server-side; the response is identical whether the email is new or
 * already registered so the endpoint cannot be used to enumerate signups.
 */
export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`waitlist:${clientIp(req)}`, 10, 600, meta);

  const body = await readJson(req, waitlistSchema);
  const result = await joinWaitlist(body);
  return json({ ok: result.ok }, meta, 200);
});
