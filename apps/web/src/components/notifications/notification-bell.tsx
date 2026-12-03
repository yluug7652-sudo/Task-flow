"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { localChangeEvent, realtimeEvent, unreadCount } from "@/lib/notification-client";

const streamTypes = ["notification.created", "notification.updated", "membership.changed"] as const;
/**
 * PHASE8 header bell: unread count of the CURRENT organization, kept live by ONE same-origin SSE
 * connection (/api/realtime). Events are content-free; the count is always re-fetched through the
 * authorized API. Other components listen to the re-broadcast window event (no second stream).
 */
export function NotificationBell({ organizationId }: { organizationId: string | null }) {
  const pathname = usePathname();
  const [count, setCount] = useState<{ unread: number; capped: boolean } | null>(null);
  const [announce, setAnnounce] = useState("");
  const refresh = useCallback(async () => {
    if (!organizationId) return;
    try {
      setCount(await unreadCount(organizationId));
    } catch {
      /* the bell stays usable as a plain link */
    }
  }, [organizationId]);
  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    unreadCount(organizationId)
      .then((c) => {
        if (active) setCount(c);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [organizationId, pathname]);
  useEffect(() => {
    const local = () => void refresh();
    window.addEventListener(localChangeEvent, local);
    return () => window.removeEventListener(localChangeEvent, local);
  }, [refresh]);
  useEffect(() => {
    if (!organizationId || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/realtime");
    const listeners = streamTypes.map((type) => {
      const listener = (e: MessageEvent<string>) => {
        let data: { organizationId?: string; notificationId?: string };
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        window.dispatchEvent(new CustomEvent(realtimeEvent, { detail: { ...data, type } }));
        if (data.organizationId !== organizationId) return;
        void refresh();
        if (type === "notification.created") setAnnounce("Новое уведомление");
      };
      source.addEventListener(type, listener as EventListener);
      return [type, listener] as const;
    });
    const ended = () => source.close();
    source.addEventListener("session.ended", ended);
    return () => {
      for (const [type, l] of listeners) source.removeEventListener(type, l as EventListener);
      source.removeEventListener("session.ended", ended);
      source.close();
    };
  }, [organizationId, refresh]);
  if (!organizationId) return null;
  const n = count?.unread ?? 0;
  const shown = count?.capped ? "99+" : String(n);
  return (
    <>
      <Link
        prefetch={false}
        href="/notifications"
        aria-label={n ? `Уведомления: ${shown} непрочитанных` : "Уведомления: нет непрочитанных"}
        aria-current={pathname === "/notifications" ? "page" : undefined}
        className="state relative inline-flex size-11 items-center justify-center rounded-sm text-muted hover:bg-surface hover:text-foreground"
        data-testid="notification-bell"
      >
        <Bell size={18} aria-hidden="true" />
        {n > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 min-w-5 rounded-full bg-primary px-1 text-center text-xs font-semibold leading-5 text-primary-foreground"
          >
            {shown}
          </span>
        )}
      </Link>
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {announce}
      </span>
    </>
  );
}
