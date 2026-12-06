"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSession } from "@/components/session-provider";
import { api } from "@/lib/client";
import { timeAgo } from "@clouds/core";
import type { NotificationRecord } from "@/lib/db/types";
import { useState } from "react";

export function NotificationsMenu() {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ notifications: NotificationRecord[]; unread: number }>("/api/v1/notifications"),
    enabled: Boolean(user) && open,
    refetchInterval: open ? 30_000 : false,
  });

  const unread = data?.unread ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label="Notifications">
          <Bell className="h-4 w-4" />
          {unread > 0 ? (
            <span className="absolute right-1 top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-brand px-0.5 text-[9px] font-semibold text-primary-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="text-xs font-medium">Notifications</span>
          {user && unread > 0 ? (
            <button
              className="flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink"
              onClick={async () => {
                await api("/api/v1/notifications/read", { method: "POST" });
                await queryClient.invalidateQueries({ queryKey: ["notifications"] });
              }}
            >
              <CheckCheck className="h-3 w-3" /> Mark all read
            </button>
          ) : null}
        </div>
        {!user ? (
          <div className="px-3 py-6 text-center text-xs text-ink-3">
            <Link href="/login" className="text-brand-bright hover:underline">
              Sign in
            </Link>{" "}
            to receive order, trade, and social notifications.
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-3">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading
          </div>
        ) : !data || data.notifications.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-ink-3">
            No notifications yet. Trade, follow traders, or set an order to see activity here.
          </div>
        ) : (
          <ul className="max-h-[360px] overflow-y-auto">
            {data.notifications.map((notification) => (
              <li key={notification.id} className="border-b border-line/70 last:border-0">
                <Link
                  href={notification.href ?? "/"}
                  onClick={() => setOpen(false)}
                  className="block px-3 py-2.5 transition-colors hover:bg-hover"
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={
                        notification.read
                          ? "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-line-strong"
                          : "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                      }
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium">{notification.title}</div>
                      <div className="line-clamp-2 text-[11px] leading-relaxed text-ink-3">{notification.body}</div>
                      <div className="mt-0.5 text-[10px] text-ink-3" suppressHydrationWarning>{timeAgo(notification.createdAt)}</div>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
