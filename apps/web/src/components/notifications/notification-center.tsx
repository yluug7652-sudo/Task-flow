"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  BellOff,
  CheckCheck,
  Circle,
  MailPlus,
  MessageSquare,
  RefreshCw,
  Settings2,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { Button, EmptyState } from "@/components/ui/primitives";
import { ErrorNotice } from "@/components/team/common";
import { errorText } from "@/lib/team-client";
import {
  filterLabels,
  kindLabels,
  announceLocalChange,
  listNotifications,
  markNotification,
  readAll,
  realtimeEvent,
  relativeTime,
  type NotificationFilter,
  type NotificationItem,
  type NotificationPage,
  type RealtimeDetail,
} from "@/lib/notification-client";
import { cn } from "@/lib/utils";

const icons = {
  ASSIGNMENT: UserCheck,
  COMMENT: MessageSquare,
  REMINDER: AlarmClock,
  INVITATION: MailPlus,
  SYSTEM: ShieldCheck,
} as const;
const emptyText: Record<NotificationFilter, [string, string]> = {
  all: ["Уведомлений нет", "Здесь появятся комментарии к вашим задачам, напоминания о дедлайнах и событиях, новости команды."],
  unread: ["Всё прочитано", "Новых уведомлений нет. Можно спокойно работать."],
  archived: ["Архив пуст", "Уведомления, убранные в архив, хранятся здесь."],
};

export function NotificationCenter({
  organizationId,
  organizationName,
  initial,
  initialError,
}: {
  organizationId: string;
  organizationName: string;
  initial: NotificationPage;
  initialError: string;
}) {
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [page, setPage] = useState(initial);
  const [error, setError] = useState(initialError);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  const loadedAt = useRef(new Date().toISOString());
  const load = useCallback(
    async (next: NotificationFilter, append = false, cursor?: string | null) => {
      const version = ++generation.current;
      setLoading(true);
      setError("");
      try {
        const result = await listNotifications(organizationId, next, append ? cursor : null);
        if (version !== generation.current) return;
        if (!append) loadedAt.current = new Date().toISOString();
        setPage((old) => (append ? { ...result, data: [...old.data, ...result.data] } : result));
        setFresh(false);
      } catch (e) {
        if (version === generation.current) setError(errorText(e));
      } finally {
        if (version === generation.current) setLoading(false);
      }
    },
    [organizationId],
  );
  useEffect(() => {
    const handler = (e: Event) => {
      const d = (e as CustomEvent<RealtimeDetail>).detail;
      if (d.organizationId === organizationId && d.type === "notification.created") setFresh(true);
    };
    window.addEventListener(realtimeEvent, handler);
    return () => window.removeEventListener(realtimeEvent, handler);
  }, [organizationId]);
  async function act(n: NotificationItem, op: "read" | "unread" | "archive" | "restore") {
    setBusy(n.id + op);
    setError("");
    try {
      const r = await markNotification(organizationId, n.id, op);
      setPage((old) => ({
        ...old,
        unread: r.unread,
        capped: r.capped,
        data:
          (op === "archive" && filter !== "archived") || (op === "restore" && filter === "archived") || (op === "read" && filter === "unread")
            ? old.data.filter((x) => x.id !== n.id)
            : old.data.map((x) => (x.id === n.id ? r.notification : x)),
      }));
      announceLocalChange();
      setMessage(
        op === "read" ? "Отмечено как прочитанное" : op === "unread" ? "Отмечено как непрочитанное" : op === "archive" ? "Перемещено в архив" : "Возвращено из архива",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  async function markAll() {
    setBusy("all");
    setError("");
    try {
      const r = await readAll(organizationId, loadedAt.current);
      announceLocalChange();
      setMessage(r.updated ? `Прочитано: ${r.updated}` : "Непрочитанных нет");
      await load(filter);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  const empty = emptyText[filter];
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 text-xs text-primary">Уведомления / {organizationName}</p>
          <h1 className="text-3xl font-semibold tracking-tight">Уведомления</h1>
          <p className="mt-3 max-w-2xl text-sm text-muted">
            Комментарии к вашим задачам, напоминания о дедлайнах и событиях, изменения доступа в команде. Новые
            уведомления приходят без перезагрузки страницы.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" disabled={busy === "all" || page.unread === 0} onClick={() => void markAll()}>
            <CheckCheck size={16} aria-hidden="true" />
            Прочитать все
          </Button>
          <Link
            prefetch={false}
            href="/settings/notifications"
            className="state inline-flex min-h-11 items-center gap-2 rounded-sm px-4 text-sm text-muted hover:bg-surface hover:text-foreground"
          >
            <Settings2 size={16} aria-hidden="true" />
            Настройки
          </Link>
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Фильтр уведомлений" className="flex gap-1 rounded-md bg-surface p-1">
          {(Object.keys(filterLabels) as NotificationFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                void load(f);
              }}
              className={cn(
                "state min-h-11 rounded-sm px-4 text-sm",
                filter === f ? "bg-primary-tint text-primary" : "text-muted hover:text-foreground",
              )}
            >
              {filterLabels[f]}
              {f === "unread" && page.unread > 0 && (
                <span className="ml-2 text-xs">{page.capped ? "99+" : page.unread}</span>
              )}
            </button>
          ))}
        </div>
        <p role="status" className="text-sm text-muted">
          {message}
        </p>
      </div>
      {fresh && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-primary-tint p-4 text-sm text-primary">
          <span className="flex-1">Есть новые уведомления</span>
          <Button variant="secondary" onClick={() => void load(filter)}>
            <RefreshCw size={16} aria-hidden="true" />
            Обновить список
          </Button>
        </div>
      )}
      {error && <ErrorNotice message={error} retry={() => void load(filter)} />}
      {!page.data.length && !error ? (
        loading ? (
          <p className="text-sm text-muted" aria-busy="true">
            Загружаем…
          </p>
        ) : (
          <EmptyState icon={BellOff} title={empty[0]} description={empty[1]} />
        )
      ) : (
        <ul className="divide-y divide-border rounded-xl bg-surface" aria-label={"Уведомления: " + filterLabels[filter]} aria-busy={loading}>
          {page.data.map((n) => {
            const Icon = icons[n.kind] ?? Circle;
            const unread = !n.readAt && !n.archivedAt;
            return (
              <li key={n.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-sm bg-raised text-primary">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className={cn("break-words text-sm", unread ? "font-semibold" : "text-muted")}>
                      {unread && <span className="mr-2 inline-block size-2 rounded-full bg-primary align-middle" aria-hidden="true" />}
                      {unread && <span className="sr-only">Не прочитано: </span>}
                      {n.link ? (
                        <Link prefetch={false} href={n.link} className="underline decoration-border underline-offset-4 hover:decoration-current" onClick={() => {
                            if (unread) void markNotification(organizationId, n.id, "read").then(announceLocalChange, () => undefined);
                          }}>
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="mt-1 text-xs text-subtle">
                      {kindLabels[n.kind] ?? "Уведомление"} ·{" "}
                      <time dateTime={n.createdAt} title={new Date(n.createdAt).toLocaleString("ru-RU")}>
                        {relativeTime(n.createdAt)}
                      </time>
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2 sm:justify-end">
                  {!n.archivedAt &&
                    (n.readAt ? (
                      <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void act(n, "unread")} aria-label={"Отметить непрочитанным: " + n.title}>
                        <Circle size={14} aria-hidden="true" />
                        Не прочитано
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void act(n, "read")} aria-label={"Отметить прочитанным: " + n.title}>
                        <CheckCheck size={14} aria-hidden="true" />
                        Прочитано
                      </Button>
                    ))}
                  {n.archivedAt ? (
                    <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void act(n, "restore")} aria-label={"Вернуть из архива: " + n.title}>
                      <ArchiveRestore size={14} aria-hidden="true" />
                      Вернуть
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void act(n, "archive")} aria-label={"В архив: " + n.title}>
                      <Archive size={14} aria-hidden="true" />
                      В архив
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {page.pageInfo.hasMore && (
        <Button variant="secondary" disabled={loading} onClick={() => void load(filter, true, page.pageInfo.nextCursor)}>
          Показать ещё
        </Button>
      )}
    </div>
  );
}
