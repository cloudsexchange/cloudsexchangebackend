import { withApi, json, readJson, ApiError, enforceRateLimit, clientIp } from "@/lib/api";
import { getSessionUser } from "@/lib/auth/session";
import { sendEmail, isResendConfigured, verificationEmail } from "@/lib/email";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  to: z.string().email(),
  type: z.enum(["verification", "password_reset"]),
});

export const POST = withApi(async (req, meta) => {
  await enforceRateLimit(`email:send:${clientIp(req)}`, 5, 300, meta);
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "not_authenticated", "You must be signed in.");

  if (!isResendConfigured()) {
    throw new ApiError(503, "email_not_configured", "Email sending is not configured.");
  }

  const input = await readJson(req, schema);
  const { subject, html, text } = verificationEmail({ code: "APP-EMAIL", email: input.to });

  const result = await sendEmail({
    to: input.to,
    subject,
    html,
    text,
  });

  if (!result.success) {
    throw new ApiError(500, "email_send_failed", result.error ?? "Failed to send email.");
  }

  return json({ ok: true }, meta);
});
