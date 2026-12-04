import { withApi, json } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export const POST = withApi(async (_req, meta) => {
  const user = await requireSessionUser();
  const store = await getStore();
  await store.markNotificationsRead(user.id);
  return json({ ok: true }, meta);
});
