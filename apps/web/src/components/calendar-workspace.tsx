"use client";
import { switchContext } from "@/lib/team-client";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  GripVertical,
  Plus,
  RefreshCw,
  Repeat2,
} from "lucide-react";
import {
  calendarEventCreateSchema,
  calendarTimeZoneSchema,
  calendarItemUpdateSchema,
  calendarLocalToUtc,
  calendarUtcToLocal,
} from "@taskflow/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  addCalendarDays,
  calendarDays,
  calendarWindow,
  calendarShift,
  calendarItemDay,
  calendarItemsOnDay,
  calendarMove,
  calendarPath,
  calendarRequest,
  type CalendarItem,
  type CalendarPage,
  type CalendarView,
  type CalendarRecurrence,
} from "@/lib/calendar-client";
import {
  type Membership,
  type WorkspaceItem,
  type ProjectItem,
  type Page,
  errorMessage,
} from "@/lib/project-client";
type Drag = { item: CalendarItem; next: CalendarItem };
const viewLabels: Record<CalendarView, string> = {
  day: "День",
  week: "Неделя",
  month: "Месяц",
  agenda: "Повестка",
};
function dateLabel(
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" },
) {
  return new Intl.DateTimeFormat("ru-RU", {
    ...options,
    timeZone: "UTC",
  }).format(new Date(day + "T12:00Z"));
}
function today(tz: string) {
  return calendarUtcToLocal(new Date().toISOString(), tz).slice(0, 10);
}
function labelTime(item: CalendarItem, tz: string) {
  return item.allDay
    ? "Весь день"
    : new Intl.DateTimeFormat("ru-RU", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(item.startsAt));
}
export function CalendarWorkspace({
  organizations,
  initialDay,
}: {
  organizations: Membership[];
  initialDay: string;
}) {
  const [org, setOrg] = useState(organizations[0]?.organization.id ?? ""),
    [tz, setTz] = useState("UTC"),
    [anchor, setAnchor] = useState(initialDay),
    [view, setView] = useState<CalendarView>("month");
  const [items, setItems] = useState<CalendarItem[]>([]),
    [pageInfo, setPageInfo] = useState<CalendarPage["pageInfo"]>({
      hasMore: false,
      nextCursor: null,
    }),
    [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]),
    [projects, setProjects] = useState<ProjectItem[]>([]),
    [project, setProject] = useState("");
  const [loading, setLoading] = useState(true),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [revision, setRevision] = useState(0),
    [feedRevision, setFeedRevision] = useState(0),
    [cursor, setCursor] = useState<string | null>(null),
    [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<CalendarItem | null | undefined>(
      undefined,
    ),
    [drag, setDrag] = useState<Drag | null>(null);
  const pointer = useRef<{
      id: number;
      startX: number;
      startY: number;
      active: boolean;
      next: CalendarItem;
      item: CalendarItem;
    } | null>(null),
    lastFocus = useRef<HTMLElement | null>(null);
  const focusAfterReload = useRef<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const days = calendarDays(anchor, view),
    { from, to } = calendarWindow(days, tz);
  const orgRole = organizations.find((o) => o.organization.id === org)?.role,
    canCreate = orgRole !== "GUEST";
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      setReady(false);
      setItems([]);
      setProject("");
      setCursor(null);
      setLoading(true);
      setError("");
    });
    if (!org) {
      queueMicrotask(() => {
        if (alive) setLoading(false);
      });
      return;
    }
    Promise.all([
      calendarRequest<{ timeZone: string }>(calendarPath(org) + "/preferences"),
      calendarRequest<Page<WorkspaceItem>>(
        `/organizations/${org}/workspaces?limit=50`,
      ),
      calendarRequest<Page<ProjectItem>>(
        `/organizations/${org}/projects?limit=50`,
      ),
    ])
      .then(([pref, w, p]) => {
        if (!alive) return;
        setTz(pref.timeZone);
        setAnchor(today(pref.timeZone));
        setWorkspaces(w.data);
        setProjects(p.data);
        setReady(true);
      })
      .catch((e) => {
        if (alive) {
          setError(errorMessage(e));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [org, revision]);
  useEffect(() => {
    if (!org || !ready) return;
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      setLoading(true);
      if (!cursor) setItems([]);
      setError("");
    });
    const q = new URLSearchParams({ from, to, timeZone: tz, limit: "100" });
    if (cursor) q.set("cursor", cursor);
    if (project) q.set("projectId", project);
    calendarRequest<CalendarPage>(calendarPath(org) + "/items?" + q)
      .then((p) => {
        if (!alive) return;
        setItems((old) => (cursor ? [...old, ...p.data] : p.data));
        setPageInfo(p.pageInfo);
        const focusId = focusAfterReload.current;
        if (focusId) {
          focusAfterReload.current = null;
          requestAnimationFrame(() =>
            (
              document.getElementById(focusId) ??
              document.querySelector<HTMLElement>("main")
            )?.focus(),
          );
        }
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [org, ready, from, to, tz, cursor, project, feedRevision]);
  function reload() {
    setCursor(null);
    setFeedRevision((n) => n + 1);
  }
  function navigate(day: string, nextView = view) {
    setCursor(null);
    setAnchor(day);
    setView(nextView);
    setDrag(null);
  }
  async function preference(value: string) {
    const old = tz;
    setPending(true);
    setError("");
    try {
      await calendarRequest(calendarPath(org) + "/preferences", "PATCH", {
        timeZone: value,
      });
      setCursor(null);
      setTz(value);
      setNotice("Часовой пояс сохранён. Время отображается в " + value);
    } catch (e) {
      setTz(old);
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  async function persistMove(d: Drag) {
    setDrag(null);
    if (d.next.startsAt === d.item.startsAt) return;
    const snapshot = items;
    setItems((v) =>
      v.map((i) => (i.occurrenceId === d.item.occurrenceId ? d.next : i)),
    );
    setPending(true);
    setError("");
    try {
      const body = {
        version: d.item.version,
        scope: d.item.recurrence ? "OCCURRENCE" : "SERIES",
        ...(d.item.recurrence
          ? { occurrenceStartAt: d.item.originalStartAt }
          : {}),
        startsAt: d.next.startsAt,
        ...(d.item.source === "EVENT" ? { endsAt: d.next.endsAt } : {}),
      };
      const parsed = calendarItemUpdateSchema.parse(body);
      await calendarRequest(
        calendarPath(org) +
          "/" +
          (d.item.source === "EVENT" ? "events" : "tasks") +
          "/" +
          d.item.id,
        "PATCH",
        parsed,
      );
      setNotice("Перемещение сохранено");
      focusAfterReload.current = "calendar-handle-" + d.item.occurrenceId;
      reload();
    } catch (e) {
      setItems(snapshot);
      setError(errorMessage(e) + " Перемещение отменено. Обновите календарь.");
    } finally {
      setPending(false);
      if (!focusAfterReload.current)
        requestAnimationFrame(() =>
          (
            document.getElementById("calendar-handle-" + d.item.occurrenceId) ??
            document.querySelector<HTMLElement>("main")
          )?.focus(),
        );
    }
  }
  function targetAt(x: number, y: number, item: CalendarItem) {
    const el = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-calendar-day]");
    if (!el?.dataset.calendarDay) return item;
    return calendarMove(
      item,
      tz,
      el.dataset.calendarDay,
      el.dataset.calendarHour === undefined
        ? undefined
        : Number(el.dataset.calendarHour),
    );
  }
  function pointerDown(
    e: ReactPointerEvent<HTMLButtonElement>,
    item: CalendarItem,
  ) {
    if (pending || loading || pageInfo.hasMore) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointer.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      next: item,
      item,
    };
  }
  function pointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) < 6 && !p.active)
      return;
    p.active = true;
    p.next = targetAt(e.clientX, e.clientY, p.item);
    setDrag({ item: p.item, next: p.next });
  }
  function pointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
    const p = pointer.current;
    pointer.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (p?.active) void persistMove({ item: p.item, next: p.next });
    else setDrag(null);
  }
  function open(item: CalendarItem | null) {
    lastFocus.current = document.activeElement as HTMLElement;
    setEditing(item);
  }
  const dragEnabled = !pending && !loading && !pageInfo.hasMore;
  function card(item: CalendarItem) {
    const moving = drag?.item.occurrenceId === item.occurrenceId;
    return (
      <article
        key={item.occurrenceId}
        className="calendar-entry"
        data-kind={item.source}
        data-moving={moving || undefined}
      >
        <button
          className="calendar-entry-open"
          onClick={() => open(item)}
          aria-label={
            "Открыть " +
            (item.source === "EVENT" ? "событие: " : "дедлайн: ") +
            item.title
          }
        >
          <span className="calendar-entry-time">
            {labelTime(item, tz)}
            {item.recurrence && (
              <Repeat2 className="size-3" aria-label="Повторяется" />
            )}
          </span>
          <span className="calendar-entry-title">{item.title}</span>
          <span className="calendar-entry-meta">
            {item.source === "TASK" ? "Задача" : "Событие"}
            {item.isException ? " · изменено" : ""}
            {item.status === "DONE" ? " · выполнено" : ""}
          </span>
        </button>
        {item.editable && (
          <button
            id={"calendar-handle-" + item.occurrenceId}
            className="calendar-drag"
            disabled={!dragEnabled}
            aria-label={"Переместить: " + item.title}
            aria-describedby="calendar-drag-help"
            aria-pressed={moving}
            onPointerDown={(e) => pointerDown(e, item)}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => {
              pointer.current = null;
              setDrag(null);
            }}
            onKeyDown={(e) => {
              if (
                [
                  " ",
                  "Enter",
                  "Escape",
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                ].includes(e.key)
              )
                e.preventDefault();
              if (e.key === "Escape") {
                setDrag(null);
                setNotice("Перемещение отменено");
                return;
              }
              if (e.key === " " || e.key === "Enter") {
                if (drag?.item.occurrenceId === item.occurrenceId)
                  void persistMove(drag);
                else {
                  setDrag({ item, next: item });
                  setNotice(
                    "Карточка выбрана. Стрелки меняют дату и час; Enter сохраняет.",
                  );
                }
                return;
              }
              if (drag?.item.occurrenceId !== item.occurrenceId) return;
              const dayDelta =
                  e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0,
                hourDelta =
                  e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
              if (!dayDelta && !hourDelta) return;
              const startsAt = calendarShift(
                  drag.next.startsAt,
                  item.allDay ? item.timeZone : tz,
                  dayDelta,
                  item.allDay ? 0 : hourDelta,
                ),
                next = {
                  ...drag.next,
                  startsAt,
                  endsAt: new Date(
                    Date.parse(startsAt) +
                      Date.parse(item.endsAt) -
                      Date.parse(item.startsAt),
                  ).toISOString(),
                };
              const normalized = item.allDay
                ? calendarMove(
                    item,
                    item.timeZone,
                    calendarUtcToLocal(startsAt, item.timeZone).slice(0, 10),
                  )
                : next;
              setDrag({ ...drag, next: normalized });
              setNotice(
                "Положение: " +
                  calendarUtcToLocal(startsAt, tz).replace("T", " "),
              );
            }}
          >
            <GripVertical className="size-4" />
          </button>
        )}
      </article>
    );
  }
  const title =
    view === "month"
      ? dateLabel(anchor, { month: "long", year: "numeric" })
      : view === "day"
        ? dateLabel(anchor, { weekday: "long", day: "numeric", month: "long" })
        : dateLabel(days[0]!) + " — " + dateLabel(days.at(-1)!);
  return (
    <div className="space-y-6 calendar-workspace">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted flex items-center gap-2">
            <CalendarDays className="size-4" />
            Время под вашим контролем
          </p>
          <h1 className="mt-2 text-3xl font-semibold">Календарь</h1>
          <p className="mt-2 text-sm text-muted">
            Встречи и реальные дедлайны. Один план, ваш часовой пояс.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={loading || pending}
            onClick={() => {
              setNotice("");
              if (ready) reload();
              else setRevision((n) => n + 1);
            }}
          >
            <RefreshCw className="size-4" />
            Обновить
          </Button>
          <Button
            disabled={!canCreate || !workspaces.length || pending}
            onClick={() => open(null)}
          >
            <Plus className="size-4" />
            Создать событие
          </Button>
        </div>
      </div>
      <Button
        variant="secondary"
        className="md:hidden"
        aria-expanded={showFilters}
        aria-controls="calendar-filter-fields"
        onClick={() => setShowFilters((v) => !v)}
      >
        Параметры календаря · {tz}
      </Button>
      <div
        id="calendar-filter-fields"
        className={showFilters ? "space-y-4" : "hidden md:block space-y-4"}
      >
        <div className="calendar-controls">
          <div>
            <Label htmlFor="calendar-org">Организация</Label>
            <select
              id="calendar-org"
              className="control text-sm w-full"
              value={org}
              disabled={pending}
              onChange={(e) => {
                // PHASE7: one organization context for the whole app; full reload drops old-org state.
                setOrg(e.target.value);
                void switchContext({ organizationId: e.target.value });
              }}
            >
              {organizations.map((o) => (
                <option key={o.organization.id} value={o.organization.id}>
                  {o.organization.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="calendar-tz">Часовой пояс</Label>
            <select
              id="calendar-tz"
              className="control text-sm w-full"
              value={tz}
              disabled={pending || !ready}
              onChange={(e) => void preference(e.target.value)}
            >
              {Array.from(
                new Set(["UTC", tz, ...Intl.supportedValuesOf("timeZone")]),
              ).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="calendar-project">Проект</Label>
            <select
              id="calendar-project"
              className="control text-sm w-full"
              value={project}
              disabled={pending}
              onChange={(e) => {
                setCursor(null);
                setProject(e.target.value);
              }}
            >
              <option value="">Все доступные</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted">
              В выборе — до 50 доступных проектов.
            </span>
          </div>
        </div>
        {!workspaces.length && !loading && !error && (
          <p className="p-4 bg-surface text-sm rounded-md">
            Для событий нужно рабочее пространство.{" "}
            <Link className="text-primary underline" href="/projects">
              Создать пространство в разделе проектов
            </Link>
            . Дедлайны отдельных задач видны без него.
          </p>
        )}
        <div className="max-w-dialog">
          <Label htmlFor="calendar-jump">Перейти к дате</Label>
          <Input
            id="calendar-jump"
            type="date"
            value={anchor}
            disabled={pending}
            onChange={(e) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value))
                navigate(e.target.value);
            }}
          />
        </div>
      </div>
      <div className="calendar-toolbar">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            aria-label="Предыдущий период"
            disabled={pending}
            onClick={() => {
              const d = new Date(anchor + "T12:00Z");
              if (view === "month") {
                d.setUTCDate(1);
                d.setUTCMonth(d.getUTCMonth() - 1);
                navigate(d.toISOString().slice(0, 10));
              } else
                navigate(
                  addCalendarDays(
                    anchor,
                    view === "week" ? -7 : view === "agenda" ? -30 : -1,
                  ),
                );
            }}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="ghost" onClick={() => navigate(today(tz))}>
            Сегодня
          </Button>
          <Button
            variant="ghost"
            aria-label="Следующий период"
            disabled={pending}
            onClick={() => {
              const d = new Date(anchor + "T12:00Z");
              if (view === "month") {
                d.setUTCDate(1);
                d.setUTCMonth(d.getUTCMonth() + 1);
                navigate(d.toISOString().slice(0, 10));
              } else
                navigate(
                  addCalendarDays(
                    anchor,
                    view === "week" ? 7 : view === "agenda" ? 30 : 1,
                  ),
                );
            }}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <h2 className="text-xl font-semibold capitalize" aria-live="polite">
          {title}
        </h2>
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Вид календаря"
        >
          {(Object.keys(viewLabels) as CalendarView[]).map((v) => (
            <Button
              key={v}
              variant={view === v ? "secondary" : "ghost"}
              aria-pressed={view === v}
              disabled={pending}
              onClick={() => navigate(anchor, v)}
            >
              {viewLabels[v]}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
        <span className="calendar-legend" data-kind="EVENT">
          События
        </span>
        <span className="calendar-legend" data-kind="TASK">
          Дедлайны задач
        </span>
        <span className="flex items-center gap-2">
          <Clock3 className="size-4" />
          {tz}
        </span>
      </div>
      <p id="calendar-drag-help" className="text-xs text-muted">
        Перемещение за ручку: мышь или touch. Клавиатура: Space → ←/→ день, ↑/↓
        час → Enter; Escape — отмена. Точное время — в карточке.
        {pageInfo.hasMore
          ? " Сначала загрузите все страницы для перетаскивания."
          : ""}
      </p>
      {error && (
        <div
          role="alert"
          className="p-4 bg-surface text-danger rounded-md space-y-2"
        >
          <p>{error}</p>
          <Button
            variant="secondary"
            onClick={() => (ready ? reload() : setRevision((n) => n + 1))}
          >
            Повторить загрузку
          </Button>
        </div>
      )}
      <p role="status" className="sr-only">
        {notice}
        {drag
          ? " Перенос: " +
            calendarUtcToLocal(drag.next.startsAt, tz).replace("T", " ")
          : ""}
      </p>
      {loading && !cursor ? (
        <div
          role="status"
          aria-label="Загрузка календаря"
          className="space-y-4"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-72 w-full" />
          <span className="sr-only">Загрузка календаря…</span>
        </div>
      ) : (
        <>
          {view === "agenda" ? (
            <section aria-label="Повестка" className="space-y-5">
              {days
                .filter((day) => calendarItemsOnDay(items, day, tz).length)
                .map((day) => (
                  <section
                    key={day}
                    className="calendar-agenda-day"
                    data-calendar-day={day}
                  >
                    <h3 className="font-semibold text-base">
                      {dateLabel(day, {
                        weekday: "short",
                        day: "numeric",
                        month: "long",
                      })}
                    </h3>
                    <div className="space-y-2">
                      {calendarItemsOnDay(items, day, tz).map(card)}
                    </div>
                  </section>
                ))}
              {!items.length && !error && (
                <div className="calendar-empty">
                  <CalendarDays className="size-10 text-primary" />
                  <h3 className="text-xl font-semibold">
                    Впереди — свободное время
                  </h3>
                  <p className="text-muted text-sm">
                    События и задачи с дедлайнами появятся здесь после создания.
                  </p>
                  <Link href="/tasks" className="text-primary underline">
                    Перейти к задачам
                  </Link>
                </div>
              )}
            </section>
          ) : view === "day" ? (
            <section
              className="calendar-scroll"
              aria-label="День по часам"
              tabIndex={0}
            >
              <div className="calendar-day-header">
                {calendarItemsOnDay(items, anchor, tz)
                  .filter((i) => i.allDay)
                  .map(card)}
              </div>
              {Array.from({ length: 24 }, (_, hour) => (
                <div
                  key={hour}
                  className="calendar-hour"
                  data-calendar-day={anchor}
                  data-calendar-hour={hour}
                >
                  <span className="calendar-hour-label">
                    {String(hour).padStart(2, "0")}:00
                  </span>
                  <div className="space-y-1">
                    {calendarItemsOnDay(items, anchor, tz)
                      .filter(
                        (i) =>
                          !i.allDay &&
                          (calendarItemDay(i, tz) !== anchor
                            ? hour === 0
                            : Number(
                                calendarUtcToLocal(i.startsAt, tz).slice(
                                  11,
                                  13,
                                ),
                              ) === hour),
                      )
                      .map(card)}
                  </div>
                </div>
              ))}
            </section>
          ) : (
            <section
              className="calendar-scroll"
              aria-label={view === "week" ? "Неделя по дням" : "Месяц по дням"}
              tabIndex={0}
            >
              <div className="calendar-grid" data-view={view}>
                {days.map((day) => {
                  const entries = calendarItemsOnDay(items, day, tz);
                  return (
                    <section
                      key={day}
                      className="calendar-cell"
                      data-calendar-day={day}
                      data-today={day === today(tz) || undefined}
                      data-outside={
                        (view === "month" &&
                          day.slice(0, 7) !== anchor.slice(0, 7)) ||
                        undefined
                      }
                      data-drop-target={
                        (drag && calendarItemDay(drag.next, tz) === day) ||
                        undefined
                      }
                    >
                      <button
                        className="calendar-day-label"
                        aria-label={"Открыть день " + day}
                        onClick={() => navigate(day, "day")}
                      >
                        <span>{dateLabel(day, { weekday: "short" })}</span>
                        <strong>{Number(day.slice(-2))}</strong>
                      </button>
                      <div className="space-y-1">
                        {view === "month" && entries.length > 0 && (
                          <button
                            className="calendar-cell-count"
                            aria-label={
                              "События и дедлайны за " +
                              day +
                              ": " +
                              entries.length
                            }
                            onClick={() => navigate(day, "day")}
                          >
                            {entries.length}
                          </button>
                        )}
                        {(view === "month" ? entries.slice(0, 3) : entries).map(
                          card,
                        )}
                        {view === "month" && entries.length > 3 && (
                          <button
                            className="calendar-more"
                            onClick={() => navigate(day, "day")}
                          >
                            Ещё {entries.length - 3}
                          </button>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            </section>
          )}
          {pageInfo.hasMore && (
            <Button
              variant="secondary"
              disabled={loading || pending}
              onClick={() => setCursor(pageInfo.nextCursor)}
            >
              {loading ? "Загрузка…" : "Загрузить следующие события"}
            </Button>
          )}
        </>
      )}
      <p className="text-xs text-muted">
        Повторяющиеся задачи — виртуальные вхождения с отдельными изменениями,
        без фонового создания копий. Доставка напоминаний появится в PHASE 8.
        Google Calendar не подключён.
      </p>
      <CalendarEditor
        key={editing?.occurrenceId ?? (editing === null ? "new" : "closed")}
        org={org}
        timeZone={tz}
        item={editing}
        workspaces={workspaces}
        projects={projects}
        onClose={() => {
          setEditing(undefined);
          requestAnimationFrame(
            () => lastFocus.current?.isConnected && lastFocus.current.focus(),
          );
        }}
        onSaved={() => {
          setNotice("Изменения сохранены");
          reload();
        }}
      />
    </div>
  );
}
function CalendarEditor({
  org,
  timeZone,
  item,
  workspaces,
  projects,
  onClose,
  onSaved,
}: {
  org: string;
  timeZone: string;
  item: CalendarItem | null | undefined;
  workspaces: WorkspaceItem[];
  projects: ProjectItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [scope, setScope] = useState<"SERIES" | "OCCURRENCE">(
      item?.recurrence ? "OCCURRENCE" : "SERIES",
    ),
    [zone, setZone] = useState(item?.timeZone ?? timeZone),
    [frequency, setFrequency] = useState(item?.recurrence?.frequency ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [workspace, setWorkspace] = useState(
      item?.workspaceId ?? workspaces[0]?.id ?? "",
    );
  const editable = item === null || !!item?.editable,
    isTask = item?.source === "TASK",
    isSeries = scope === "SERIES";
  function close() {
    if (busy) return;
    if (dirty && !window.confirm("Закрыть без сохранения изменений?")) return;
    onClose();
  }
  function rule(fd: FormData): CalendarRecurrence | null {
    if (!frequency) return null;
    const count = String(fd.get("count") ?? "").trim(),
      until = String(fd.get("until") ?? "").trim();
    if (count && until)
      throw new Error("Выберите количество ИЛИ конечную дату.");
    return {
      frequency: frequency as CalendarRecurrence["frequency"],
      interval: Number(fd.get("interval") || 1),
      ...(frequency === "WEEKLY"
        ? { byWeekday: fd.getAll("weekday").map(Number) }
        : {}),
      ...(count ? { count: Number(count) } : {}),
      ...(until ? { until: calendarLocalToUtc(until + "T23:59", zone) } : {}),
    };
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (isSeries) calendarTimeZoneSchema.parse(String(fd.get("zone")));
      const start = calendarLocalToUtc(String(fd.get("startsAt")), zone),
        end = isTask
          ? undefined
          : calendarLocalToUtc(String(fd.get("endsAt")), zone);
      if (item) {
        const body = {
          version: item.version,
          scope,
          ...(!isSeries ? { occurrenceStartAt: item.originalStartAt } : {}),
          ...(String(fd.get("startsAt")) !==
          calendarUtcToLocal(item.startsAt, zone)
            ? { startsAt: start }
            : {}),
          ...(!isTask
            ? {
                ...(String(fd.get("endsAt")) !==
                calendarUtcToLocal(item.endsAt, zone)
                  ? { endsAt: end }
                  : {}),
                title: String(fd.get("title")),
                description: String(fd.get("description") ?? ""),
              }
            : {}),
          ...(isSeries ? { timeZone: zone, recurrence: rule(fd) } : {}),
          ...(isTask ? { status: String(fd.get("status")) } : {}),
        };
        const parsed = calendarItemUpdateSchema.parse(body);
        await calendarRequest(
          calendarPath(org) +
            "/" +
            (isTask ? "tasks" : "events") +
            "/" +
            item.id,
          "PATCH",
          parsed,
        );
      } else {
        const body = {
          workspaceId: String(fd.get("workspaceId")),
          projectId: String(fd.get("projectId") || "") || null,
          title: String(fd.get("title")),
          description: String(fd.get("description") ?? ""),
          startsAt: start,
          endsAt: end,
          timeZone: zone,
          allDay: fd.get("allDay") === "on",
          recurrence: rule(fd),
        };
        const parsed = calendarEventCreateSchema.parse(body);
        await calendarRequest(calendarPath(org) + "/events", "POST", parsed);
      }
      setDirty(false);
      onSaved();
      onClose();
    } catch (e) {
      setError(
        e instanceof Error && e.name === "ZodError"
          ? "Проверьте поля: время, длительность и правило повторения."
          : errorMessage(e),
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !item ||
      !window.confirm(
        scope === "OCCURRENCE"
          ? "Пропустить только это вхождение?"
          : "Удалить событие и всю серию?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await calendarRequest(
        calendarPath(org) + "/" + (isTask ? "tasks" : "events") + "/" + item.id,
        "DELETE",
        {
          version: item.version,
          scope,
          ...(scope === "OCCURRENCE"
            ? { occurrenceStartAt: item.originalStartAt }
            : {}),
        },
      );
      setDirty(false);
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const [createdAt] = useState(() => Date.now());
  const start = item
      ? calendarUtcToLocal(item.startsAt, zone)
      : calendarUtcToLocal(new Date(createdAt + 3600000).toISOString(), zone),
    end = item
      ? calendarUtcToLocal(item.endsAt, zone)
      : calendarUtcToLocal(new Date(createdAt + 7200000).toISOString(), zone);
  return (
    <Dialog
      open={item !== undefined}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="calendar-dialog">
        <DialogTitle>
          {item ? (isTask ? "Дедлайн задачи" : "Событие") : "Новое событие"}
        </DialogTitle>
        <DialogDescription>
          {item?.recurrence
            ? "Можно изменить одно вхождение или всю серию. Исключения хранятся отдельно."
            : "Время сохраняется в UTC и отображается в выбранном часовом поясе."}
        </DialogDescription>
        {item !== undefined && (
          <form
            onSubmit={save}
            onChange={() => setDirty(true)}
            className="space-y-4"
          >
            <fieldset disabled={busy || !editable} className="space-y-4">
              {item?.recurrence && (
                <div>
                  <Label htmlFor="calendar-scope">Область изменения</Label>
                  <select
                    id="calendar-scope"
                    className="control text-sm w-full"
                    value={scope}
                    onChange={(e) => setScope(e.target.value as typeof scope)}
                  >
                    <option value="OCCURRENCE">Это вхождение</option>
                    <option value="SERIES">Вся серия</option>
                  </select>
                </div>
              )}
              {isTask ? (
                <>
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="text-sm text-muted">
                    Для повторяющейся задачи статус этого вхождения хранится
                    отдельно от исходной задачи.
                  </p>
                  <div>
                    <Label htmlFor="calendar-task-status">
                      Статус вхождения
                    </Label>
                    <select
                      id="calendar-task-status"
                      name="status"
                      className="control text-sm w-full"
                      defaultValue={
                        ["DONE", "CANCELED"].includes(item.status ?? "")
                          ? item.status
                          : "TODO"
                      }
                    >
                      <option value="TODO">К выполнению</option>
                      <option value="DONE">Выполнено</option>
                      <option value="CANCELED">Отменено</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <Label htmlFor="calendar-title">Название события</Label>
                    <Input
                      id="calendar-title"
                      name="title"
                      required
                      maxLength={300}
                      defaultValue={item?.title}
                    />
                  </div>
                  <div>
                    <Label htmlFor="calendar-description">
                      Описание события
                    </Label>
                    <Textarea
                      id="calendar-description"
                      name="description"
                      maxLength={8000}
                      defaultValue={item?.description ?? ""}
                    />
                  </div>
                </>
              )}
              {item === null && (
                <>
                  <div>
                    <Label htmlFor="calendar-workspace">
                      Рабочее пространство
                    </Label>
                    <select
                      id="calendar-workspace"
                      name="workspaceId"
                      className="control text-sm w-full"
                      required
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                    >
                      {workspaces.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="calendar-event-project">
                      Проект события
                    </Label>
                    <select
                      id="calendar-event-project"
                      name="projectId"
                      className="control text-sm w-full"
                      defaultValue=""
                    >
                      <option value="">
                        Без проекта — доступ по пространству
                      </option>
                      {projects
                        .filter(
                          (p) =>
                            p.workspaceId === workspace && p.role !== "VIEWER",
                        )
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </>
              )}
              <div>
                <Label htmlFor="calendar-series-zone">
                  Часовой пояс события
                </Label>
                <Input
                  id="calendar-series-zone"
                  name="zone"
                  defaultValue={zone}
                  disabled={!isSeries}
                  onBlur={(e) => {
                    if (
                      calendarTimeZoneSchema.safeParse(e.target.value).success
                    )
                      setZone(e.target.value);
                    else setError("Введите корректный часовой пояс IANA");
                  }}
                  list="calendar-zones"
                />
                <datalist id="calendar-zones">
                  {[
                    "UTC",
                    "Europe/Moscow",
                    "Europe/Berlin",
                    "America/New_York",
                    "Asia/Tokyo",
                  ].map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
                <p className="text-xs text-muted">
                  IANA, например Europe/Berlin. Сначала выберите пояс, затем
                  редактируйте время. Смена пояса пересчитывает локальное
                  отображение, сохраняя UTC. В DST-пробеле время сдвигается
                  вперёд, при повторе часа выбирается ранний момент.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="calendar-start">
                    {isTask ? "Срок задачи" : "Начало события"}
                  </Label>
                  <Input
                    key={"start" + zone + scope}
                    id="calendar-start"
                    name="startsAt"
                    type="datetime-local"
                    required
                    defaultValue={start}
                  />
                </div>
                {!isTask && (
                  <div>
                    <Label htmlFor="calendar-end">Конец события</Label>
                    <Input
                      key={"end" + zone + scope}
                      id="calendar-end"
                      name="endsAt"
                      type="datetime-local"
                      required
                      defaultValue={end}
                    />
                  </div>
                )}
              </div>
              {item === null && (
                <label className="flex items-center gap-3 min-h-11">
                  <input type="checkbox" name="allDay" />
                  Весь день (от полуночи до полуночи)
                </label>
              )}
              {isSeries && (
                <section className="bg-surface p-4 rounded-md space-y-3">
                  <div>
                    <Label htmlFor="calendar-frequency">Повторение</Label>
                    <select
                      id="calendar-frequency"
                      className="control text-sm w-full"
                      value={frequency}
                      onChange={(e) =>
                        setFrequency(e.target.value as typeof frequency)
                      }
                    >
                      <option value="">Не повторять</option>
                      <option value="DAILY">Каждый день</option>
                      <option value="WEEKLY">Каждую неделю</option>
                      <option value="MONTHLY">Каждый месяц</option>
                      <option value="YEARLY">Каждый год</option>
                    </select>
                  </div>
                  {frequency && (
                    <>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="calendar-interval">Интервал</Label>
                          <Input
                            id="calendar-interval"
                            name="interval"
                            type="number"
                            min={1}
                            max={52}
                            defaultValue={item?.recurrence?.interval ?? 1}
                          />
                        </div>
                        <div>
                          <Label htmlFor="calendar-count">
                            Количество вхождений
                          </Label>
                          <Input
                            id="calendar-count"
                            name="count"
                            type="number"
                            min={1}
                            max={1000}
                            defaultValue={item?.recurrence?.count ?? ""}
                            placeholder="Без ограничения"
                          />
                        </div>
                      </div>
                      <div>
                        <Label htmlFor="calendar-until">
                          Повторять до (включительно)
                        </Label>
                        <Input
                          id="calendar-until"
                          name="until"
                          type="date"
                          defaultValue={
                            item?.recurrence?.until
                              ? calendarUtcToLocal(
                                  item.recurrence.until,
                                  zone,
                                ).slice(0, 10)
                              : ""
                          }
                        />
                      </div>
                      {frequency === "WEEKLY" && (
                        <fieldset>
                          <legend className="text-sm">Дни недели</legend>
                          <div className="flex flex-wrap gap-3">
                            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(
                              (d, i) => (
                                <label
                                  key={d}
                                  className="flex items-center gap-1 min-h-11"
                                >
                                  <input
                                    type="checkbox"
                                    name="weekday"
                                    value={i + 1}
                                    defaultChecked={
                                      item?.recurrence?.byWeekday?.includes(
                                        i + 1,
                                      ) ?? false
                                    }
                                  />
                                  {d}
                                </label>
                              ),
                            )}
                          </div>
                        </fieldset>
                      )}
                      <p className="text-xs text-muted">
                        31-е число пропускает короткие месяцы; 29 февраля —
                        невисокосные годы. После изменения расписания серии
                        прежние исключения сбрасываются.
                      </p>
                    </>
                  )}
                </section>
              )}
              {error && (
                <p role="alert" className="text-danger text-sm">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit">
                  {busy ? "Сохранение…" : "Сохранить"}
                </Button>
                {item && (!isTask || scope === "OCCURRENCE") && (
                  <Button
                    type="button"
                    variant="danger"
                    onClick={() => void remove()}
                  >
                    {scope === "OCCURRENCE"
                      ? "Пропустить вхождение"
                      : "Удалить событие"}
                  </Button>
                )}
              </div>
            </fieldset>
            {!editable && (
              <p className="text-sm text-muted">
                Только чтение: недостаточно прав для изменения.
              </p>
            )}
            {isTask && (
              <Link
                className="text-primary underline text-sm"
                href={"/tasks?task=" + item.id + "&org=" + org}
              >
                Открыть полный список задач
              </Link>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
