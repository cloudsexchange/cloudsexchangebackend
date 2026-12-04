import { withApi, json } from "@/lib/api";
import { requireSessionUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = withApi(async (_req, meta) => {
  const user = await requireSessionUser();
  const store = await getStore();
  const notifications = await store.listNotifications(user.id, 30);
  return json({ notifications, unread: notifications.filter((n) => !n.read).length }, meta);
});
