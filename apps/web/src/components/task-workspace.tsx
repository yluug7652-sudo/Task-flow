"use client";
import { useState, useRef } from "react";
import { switchContext } from "@/lib/team-client";
import {
  Plus,
  Search,
  SlidersHorizontal,
  Circle,
  CircleCheck,
  ArrowUpRight,
  MessageSquare,
  ListChecks,
  Trash2,
  Pencil,
  Tag as TagIcon,
} from "lucide-react";
import {
  taskEngineCreateSchema,
  taskEngineUpdateSchema,
} from "@taskflow/shared";
import {
  Button,
  Input,
  Textarea,
  Badge,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  Skeleton,
} from "@/components/ui/primitives";
import { FlowIllustration } from "@/components/module-page";
import {
  taskRequest,
  taskStatusLabels,
  taskPriorityLabels,
  taskDate,
  toLocalInput,
} from "@/lib/task-client";
import type {
  TaskEngineItem,
  TaskEnginePage,
  TaskEngineSubtask,
  TaskEngineComment,
} from "@/lib/task-client";
type Membership = {
  id: string;
  role: string;
  organization: { id: string; name: string };
};
const control =
  "state min-h-11 w-full border-b border-control-edge bg-raised px-3 text-sm text-foreground";
const blankPage = { data: [], pageInfo: { nextCursor: null, hasMore: false } };
function message(e: unknown) {
  return e instanceof Error ? e.message : "Не удалось выполнить действие";
}
function Options({ values }: { values: Record<string, string> }) {
  return Object.entries(values).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}
export function TaskWorkspace({
  organizations,
  initial,
  initialError,
  initialDetail,
}: {
  organizations: Membership[];
  initial: TaskEnginePage<TaskEngineItem>;
  initialError: string;
  initialDetail?: {
    task: TaskEngineItem;
    subtasks: TaskEnginePage<TaskEngineSubtask>;
    comments: TaskEnginePage<TaskEngineComment>;
    role: string;
    archived: boolean;
  };
}) {
  const [organizationId, setOrganizationId] = useState(
    organizations[0]?.organization.id ?? "",
  );
  const member = organizations.find(
    (m) => m.organization.id === organizationId,
  );
  const [result, setResult] = useState(initial),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(initialError);
  const [notice, setNotice] = useState(""),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState(""),
    [priority, setPriority] = useState(""),
    [due, setDue] = useState(""),
    [tag, setTag] = useState(""),
    [sort, setSort] = useState("created-desc");
  const [applied, setApplied] = useState(""),
    [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(
      initialDetail?.task.id ?? null,
    ),
    [task, setTask] = useState<TaskEngineItem | null>(
      initialDetail?.task ?? null,
    );
  const writable =
    !!member &&
    member.role !== "GUEST" &&
    (!task?.projectId ||
      (initialDetail?.role !== "VIEWER" && !initialDetail?.archived));
  const [detailLoading, setDetailLoading] = useState(false),
    [detailError, setDetailError] = useState("");
  const [subtasks, setSubtasks] = useState<TaskEnginePage<TaskEngineSubtask>>(
    initialDetail?.subtasks ?? blankPage,
  );
  const [comments, setComments] = useState<TaskEnginePage<TaskEngineComment>>(
    initialDetail?.comments ?? blankPage,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dirty, setDirty] = useState(false),
    [discardPrompt, setDiscardPrompt] = useState(false);
  const detailRevision = useRef(0);
  const childDisabled = busy || dirty || !writable;
  function startEdit(value: {
    kind: "subtasks" | "comments";
    id: string;
    text: string;
  }) {
    setEditChild(value);
    requestAnimationFrame(() =>
      document.getElementById("edit-child-text")?.focus(),
    );
  }
  function closeDetail(force = false) {
    if (busy) return;
    if (dirty && !force) {
      setDiscardPrompt(true);
      return;
    }
    detailRevision.current++;
    setSelected(null);
    setTask(null);
    setDirty(false);
    setDiscardPrompt(false);
  }
  const [editChild, setEditChild] = useState<{
    kind: "subtasks" | "comments";
    id: string;
    text: string;
  } | null>(null);
  const focus = useRef<HTMLElement | null>(null),
    quickInput = useRef<HTMLInputElement>(null),
    requestVersion = useRef(0);
  async function load(org = organizationId, params = applied, append = false) {
    const revision = ++requestVersion.current;
    setLoading(true);
    setError("");
    const qs = new URLSearchParams(params);
    if (append && result.pageInfo.nextCursor)
      qs.set("cursor", result.pageInfo.nextCursor);
    try {
      const next = await taskRequest<TaskEnginePage<TaskEngineItem>>(
        org,
        "?" + qs.toString(),
      );
      if (revision === requestVersion.current)
        setResult((old) =>
          append ? { ...next, data: [...old.data, ...next.data] } : next,
        );
    } catch (e) {
      if (revision === requestVersion.current) setError(message(e));
    } finally {
      if (revision === requestVersion.current) setLoading(false);
    }
  }
  function apply(event: React.FormEvent) {
    event.preventDefault();
    const q = new URLSearchParams();
    if (query.trim()) q.set("q", query.trim());
    if (filter) q.set("status", filter);
    if (priority) q.set("priority", priority);
    if (due) q.set("due", due);
    if (tag.trim()) q.set("tag", tag.trim());
    q.set("sort", sort);
    setApplied(q.toString());
    void load(organizationId, q.toString());
  }
  async function openTask(id: string) {
    const revision = ++detailRevision.current;
    setDirty(false);
    setDiscardPrompt(false);
    focus.current = document.activeElement as HTMLElement;
    setSelected(id);
    setTask(null);
    setDetailLoading(true);
    setDetailError("");
    setConfirmDelete(false);
    setEditChild(null);
    try {
      const [detail, sub, com] = await Promise.all([
        taskRequest<TaskEngineItem>(organizationId, "/" + id),
        taskRequest<TaskEnginePage<TaskEngineSubtask>>(
          organizationId,
          "/" + id + "/subtasks",
        ),
        taskRequest<TaskEnginePage<TaskEngineComment>>(
          organizationId,
          "/" + id + "/comments",
        ),
      ]);
      if (revision === detailRevision.current) {
        setTask(detail);
        setSubtasks(sub);
        setComments(com);
      }
    } catch (e) {
      if (revision === detailRevision.current) setDetailError(message(e));
    } finally {
      if (revision === detailRevision.current) setDetailLoading(false);
    }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault();
    const input = taskEngineCreateSchema.safeParse({ title });
    if (!input.success) {
      setError("Введите название задачи: от 1 до 300 символов.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await taskRequest<TaskEngineItem>(
        organizationId,
        "",
        "POST",
        input.data,
      );
      setTitle("");
      setNotice("Задача создана.");
      await load();
      await openTask(next.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(row: TaskEngineItem) {
    const status = row.status === "DONE" ? "TODO" : "DONE";
    const previous = result;
    setResult((old) => ({
      ...old,
      data: old.data.map((x) => (x.id === row.id ? { ...x, status } : x)),
    }));
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await taskRequest(organizationId, "/" + row.id, "PATCH", {
        version: row.version,
        status,
      });
      setNotice(
        status === "DONE"
          ? "Задача выполнена."
          : "Задача возвращена к выполнению.",
      );
      await load();
    } catch (e) {
      setResult(previous);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function change(
    path: string,
    method: string,
    body: Record<string, unknown>,
  ) {
    if (!task) return;
    setBusy(true);
    setDetailError("");
    setNotice("");
    try {
      const updated = await taskRequest<TaskEngineItem>(
        organizationId,
        "/" + task.id + path,
        method,
        { ...body, version: task.version },
      );
      setTask(updated);
      setDirty(false);
      setDiscardPrompt(false);
      const [sub, com] = await Promise.all([
        taskRequest<TaskEnginePage<TaskEngineSubtask>>(
          organizationId,
          "/" + task.id + "/subtasks",
        ),
        taskRequest<TaskEnginePage<TaskEngineComment>>(
          organizationId,
          "/" + task.id + "/comments",
        ),
      ]);
      setSubtasks(sub);
      setComments(com);
      setEditChild(null);
      setNotice("Изменения сохранены.");
      await load();
      return true;
    } catch (e) {
      setDetailError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task) return;
    const f = new FormData(event.currentTarget),
      date = String(f.get("dueAt") ?? "");
    const input = taskEngineUpdateSchema.safeParse({
      version: task.version,
      title: f.get("title"),
      description: f.get("description") || null,
      status: f.get("status"),
      priority: f.get("priority"),
      dueAt: date ? new Date(date).toISOString() : null,
    });
    if (!input.success) {
      setDetailError("Проверьте название, описание и срок задачи.");
      return;
    }
    await change("", "PATCH", input.data);
  }
  async function addChild(
    event: React.FormEvent<HTMLFormElement>,
    kind: "subtasks" | "comments" | "tags",
  ) {
    event.preventDefault();
    const form = event.currentTarget,
      f = new FormData(form);
    const field =
      kind === "subtasks" ? "title" : kind === "comments" ? "body" : "name";
    if (
      await change("/" + kind, "POST", { [field]: String(f.get(field) ?? "") })
    )
      form.reset();
  }
  async function more(kind: "subtasks" | "comments") {
    if (!task) return;
    const current = kind === "subtasks" ? subtasks : comments;
    if (!current.pageInfo.nextCursor) return;
    setBusy(true);
    setDetailError("");
    try {
      if (kind === "subtasks") {
        const next = await taskRequest<TaskEnginePage<TaskEngineSubtask>>(
          organizationId,
          `/${task.id}/subtasks?cursor=${encodeURIComponent(current.pageInfo.nextCursor)}`,
        );
        setSubtasks((old) => ({ ...next, data: [...old.data, ...next.data] }));
      } else {
        const next = await taskRequest<TaskEnginePage<TaskEngineComment>>(
          organizationId,
          `/${task.id}/comments?cursor=${encodeURIComponent(current.pageInfo.nextCursor)}`,
        );
        setComments((old) => ({ ...next, data: [...old.data, ...next.data] }));
      }
    } catch (e) {
      setDetailError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!task) return;
    setBusy(true);
    setDetailError("");
    try {
      await taskRequest(organizationId, "/" + task.id, "DELETE", {
        version: task.version,
      });
      setSelected(null);
      setTask(null);
      setNotice("Задача удалена.");
      await load();
    } catch (e) {
      setDetailError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const canDelete =
    task &&
    member &&
    (task.createdById === member.id ||
      ["OWNER", "ADMIN"].includes(member.role));
  return (
    <div className="mx-auto max-w-content space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="mb-2 text-xs text-primary">
            Работа / Задачи организации
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">Задачи</h1>
          <p className="mt-2 text-sm text-muted">
            Создавайте, обсуждайте и завершайте задачи.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Badge tone="primary" className="shrink-0 whitespace-nowrap">
            PHASE 4
          </Badge>
          <label className="sr-only" htmlFor="task-org">
            Организация
          </label>
          <select
            id="task-org"
            className={control + " max-w-64"}
            value={organizationId}
            disabled={loading || busy || !organizations.length}
            onChange={(e) => {
              const org = e.target.value;
              // PHASE7: switch the global organization context (full reload, no stale cache).
              void switchContext({ organizationId: org });
              setOrganizationId(org);
              setSelected(null);
              setTask(null);
              setResult(blankPage);
              setNotice("");
              void load(org);
            }}
          >
            {organizations.map((m) => (
              <option key={m.organization.id} value={m.organization.id}>
                {m.organization.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      {!organizationId ? (
        <p role="status" className="rounded-lg bg-surface p-6">
          Нет активной организации. Обратитесь к администратору.
        </p>
      ) : (
        <>
          <form
            onSubmit={apply}
            className="space-y-4"
            aria-label="Поиск и фильтры задач"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 basis-full sm:flex-1">
                <label htmlFor="task-search" className="sr-only">
                  Поиск задач
                </label>
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    size={18}
                    className="absolute left-3 top-3 text-subtle"
                  />
                  <Input
                    id="task-search"
                    className="task-search-input"
                    placeholder="Поиск по названию и описанию"
                    value={query}
                    maxLength={100}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              </div>
              <Button
                variant="secondary"
                type="submit"
                disabled={loading || busy}
              >
                Найти
              </Button>
              <Button
                variant="ghost"
                type="button"
                aria-expanded={filtersOpen}
                aria-controls="task-filters"
                onClick={() => setFiltersOpen((v) => !v)}
              >
                <SlidersHorizontal size={16} aria-hidden="true" />
                Фильтры
              </Button>
            </div>
            {filtersOpen && (
              <div
                id="task-filters"
                className="grid gap-4 rounded-lg bg-surface p-4 sm:grid-cols-2 xl:grid-cols-3"
              >
                <label className="space-y-2 text-xs text-muted">
                  Статус
                  <select
                    className={control}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">Любой статус</option>
                    <Options values={taskStatusLabels} />
                  </select>
                </label>
                <label className="space-y-2 text-xs text-muted">
                  Приоритет
                  <select
                    className={control}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="">Любой приоритет</option>
                    <Options values={taskPriorityLabels} />
                  </select>
                </label>
                <label className="space-y-2 text-xs text-muted">
                  Срок
                  <select
                    className={control}
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  >
                    <option value="">Любой срок</option>
                    <option value="overdue">Просрочено</option>
                    <option value="upcoming">Предстоит</option>
                  </select>
                </label>
                <label className="space-y-2 text-xs text-muted">
                  Тег
                  <Input
                    value={tag}
                    maxLength={60}
                    placeholder="Точное название"
                    onChange={(e) => setTag(e.target.value)}
                  />
                </label>
                <label className="space-y-2 text-xs text-muted">
                  Порядок
                  <select
                    className={control}
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                  >
                    <option value="created-desc">Сначала новые</option>
                    <option value="created-asc">Сначала старые</option>
                    <option value="due-asc">Ближайший срок</option>
                  </select>
                </label>
                <div className="flex items-end gap-2">
                  <Button type="submit" disabled={loading || busy}>
                    Применить
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={loading || busy}
                    onClick={() => {
                      setQuery("");
                      setFilter("");
                      setPriority("");
                      setDue("");
                      setTag("");
                      setSort("created-desc");
                      setApplied("");
                      void load(organizationId, "");
                    }}
                  >
                    Сбросить
                  </Button>
                </div>
              </div>
            )}
          </form>
          {writable ? (
            <form
              onSubmit={create}
              className="flex items-center gap-3 rounded-lg bg-surface p-3"
              aria-label="Быстрое создание задачи"
            >
              <Plus
                size={20}
                className="ml-1 shrink-0 text-primary"
                aria-hidden="true"
              />
              <label className="sr-only" htmlFor="quick-task-title">
                Название новой задачи
              </label>
              <Input
                id="quick-task-title"
                ref={quickInput}
                className="min-w-0 flex-1 bg-transparent"
                value={title}
                maxLength={300}
                required
                placeholder="Что нужно сделать?"
                onChange={(e) => setTitle(e.target.value)}
              />
              <Button type="submit" disabled={busy || loading} size="sm">
                <span className="hidden sm:inline">Создать задачу</span>
                <Plus className="sm:hidden" size={18} aria-hidden="true" />
                <span className="sr-only sm:hidden">Создать задачу</span>
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted">
              У вас доступ только для чтения.
            </p>
          )}
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg bg-danger-tint p-4 text-sm text-danger"
            >
              <span>{error}</span>
              <Button
                variant="ghost"
                disabled={loading}
                onClick={() => void load()}
              >
                Повторить загрузку
              </Button>
            </div>
          )}
          {notice && (
            <p role="status" className="text-sm text-success">
              {notice}
            </p>
          )}
          <section aria-labelledby="task-list-heading" aria-busy={loading}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="task-list-heading" className="text-sm font-semibold">
                {applied ? "Результаты поиска" : "Все задачи"}
              </h2>
              <span className="text-xs text-subtle">
                Показано {result.data.length}
                {result.pageInfo.hasMore ? " · есть ещё" : ""}
              </span>
            </div>
            {loading && !result.data.length ? (
              <div role="status" className="space-y-3">
                <span className="sr-only">Загрузка задач…</span>
                {[1, 2, 3].map((n) => (
                  <Skeleton key={n} className="h-16 w-full" />
                ))}
              </div>
            ) : result.data.length ? (
              <ul className="divide-y divide-border overflow-hidden rounded-lg bg-surface">
                {result.data.map((row) => (
                  <li
                    key={row.id}
                    className="group flex items-start gap-2 px-3 py-3 sm:items-center sm:px-5"
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={!writable || busy || loading}
                      aria-label={
                        (row.status === "DONE"
                          ? "Вернуть к выполнению: "
                          : "Завершить: ") + row.title
                      }
                      onClick={() => void toggle(row)}
                      className={
                        row.status === "DONE" ? "text-success" : "text-muted"
                      }
                    >
                      {row.status === "DONE" ? (
                        <CircleCheck size={20} aria-hidden="true" />
                      ) : (
                        <Circle size={20} aria-hidden="true" />
                      )}
                    </Button>
                    <button
                      className="state min-w-0 flex-1 rounded-sm py-2 text-left"
                      onClick={() => void openTask(row.id)}
                      disabled={busy}
                    >
                      <span
                        className={
                          "block break-words text-sm font-medium " +
                          (row.status === "DONE"
                            ? "text-muted line-through"
                            : "text-foreground")
                        }
                      >
                        {row.title}
                      </span>
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
                        <span>{taskStatusLabels[row.status]}</span>
                        <span className="md:hidden">
                          {row.priority !== "NONE"
                            ? taskPriorityLabels[row.priority]
                            : ""}
                        </span>
                        {row.dueAt && (
                          <span className="sm:hidden">
                            {taskDate(row.dueAt)} UTC
                          </span>
                        )}
                        {row.tags.map((t) => (
                          <span
                            key={t.id}
                            className="rounded-sm bg-primary-tint px-2 py-1 text-primary"
                          >
                            {t.name}
                          </span>
                        ))}
                        {!!row.counts.subtasks && (
                          <span className="inline-flex items-center gap-1">
                            <ListChecks size={13} aria-hidden="true" />
                            {row.counts.subtasks}
                            <span className="sr-only">подзадач</span>
                          </span>
                        )}
                        {!!row.counts.comments && (
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare size={13} aria-hidden="true" />
                            {row.counts.comments}
                            <span className="sr-only">комментариев</span>
                          </span>
                        )}
                      </span>
                    </button>
                    <div className="hidden w-32 shrink-0 text-xs text-muted md:block">
                      {taskPriorityLabels[row.priority]}
                    </div>
                    <div className="hidden w-28 shrink-0 text-right text-xs text-muted sm:block">
                      {taskDate(row.dueAt)}
                      {row.dueAt && (
                        <span className="ml-1 text-subtle">UTC</span>
                      )}
                    </div>
                    <ArrowUpRight
                      size={16}
                      aria-hidden="true"
                      className="mt-3 shrink-0 text-subtle sm:mt-0"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              !error && (
                <div className="grid items-center gap-6 rounded-xl bg-surface p-8 sm:grid-cols-2 sm:p-10">
                  <div>
                    <span className="mb-4 inline-block text-xs text-primary">
                      Чистое пространство для работы
                    </span>
                    <h3 className="text-2xl font-medium tracking-tight">
                      {applied ? "Ничего не найдено" : "Пока ни одной задачи"}
                    </h3>
                    <p className="mt-3 max-w-md text-sm text-muted">
                      {applied
                        ? "Измените поиск или сбросьте фильтры."
                        : "Добавьте первую задачу в строке выше. Статус, срок и детали можно настроить сразу после создания."}
                    </p>
                    {writable && !applied && (
                      <Button
                        variant="ghost"
                        className="mt-5"
                        onClick={() => quickInput.current?.focus()}
                      >
                        <Plus size={16} aria-hidden="true" />
                        Начать с первой задачи
                      </Button>
                    )}
                  </div>
                  <FlowIllustration />
                </div>
              )
            )}
            {result.pageInfo.hasMore && (
              <div className="mt-5 text-center">
                <Button
                  variant="secondary"
                  disabled={loading || busy}
                  onClick={() => void load(organizationId, applied, true)}
                >
                  {loading ? "Загрузка…" : "Показать ещё"}
                </Button>
              </div>
            )}
          </section>
        </>
      )}
      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) closeDetail();
        }}
      >
        <SheetContent
          className="task-detail-sheet"
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (busy) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (focus.current?.isConnected
              ? focus.current
              : quickInput.current
            )?.focus();
          }}
        >
          <div className="mb-6 pr-10">
            <p className="mb-2 text-xs text-primary">Детали задачи</p>
            <SheetTitle className="text-xl font-semibold">
              {task?.title ?? "Задача"}
            </SheetTitle>
            <SheetDescription className="mt-2 text-sm text-muted">
              Изменения сохраняются на сервере. Срок вводится в вашем часовом
              поясе.
            </SheetDescription>
          </div>
          {detailError && (
            <div
              role="alert"
              className="mb-5 space-y-3 rounded-lg bg-danger-tint p-4 text-sm text-danger"
            >
              <p>{detailError}</p>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => selected && void openTask(selected)}
              >
                Обновить задачу
              </Button>
            </div>
          )}
          {discardPrompt && (
            <div
              role="alert"
              className="mb-5 space-y-3 rounded-lg bg-warning-tint p-4 text-sm"
            >
              <p>
                Есть несохранённые изменения. Сохраните их или закройте без
                сохранения.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => closeDetail(true)}>
                  Закрыть без сохранения
                </Button>
                <Button variant="ghost" onClick={() => setDiscardPrompt(false)}>
                  Продолжить редактирование
                </Button>
              </div>
            </div>
          )}
          {detailLoading ? (
            <div role="status" className="space-y-4">
              <span className="sr-only">Загрузка деталей…</span>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : (
            task && (
              <>
                <p className="mb-4 break-all text-xs text-subtle">
                  ID: {task.id} · Версия: {task.version}
                </p>
                {task.projectId && (
                  <a
                    href={`/projects/${task.projectId}?org=${organizationId}`}
                    className="state mb-5 inline-flex min-h-11 items-center text-sm text-primary"
                  >
                    ← Доска проекта
                  </a>
                )}
                <form
                  key={task.id + ":" + task.version}
                  onSubmit={save}
                  onChange={() => setDirty(true)}
                  className="space-y-5"
                  aria-label="Редактирование задачи"
                >
                  <fieldset disabled={!writable || busy} className="space-y-5">
                    <label className="block space-y-2 text-sm">
                      Название
                      <Input
                        name="title"
                        defaultValue={task.title}
                        maxLength={300}
                        required
                      />
                    </label>
                    <label className="block space-y-2 text-sm">
                      Описание
                      <Textarea
                        name="description"
                        defaultValue={task.description ?? ""}
                        maxLength={8000}
                        rows={4}
                        placeholder="Контекст, ссылки и ожидаемый результат"
                      />
                    </label>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="space-y-2 text-sm">
                        Статус
                        <select
                          name="status"
                          defaultValue={task.status}
                          className={control}
                        >
                          <Options values={taskStatusLabels} />
                        </select>
                      </label>
                      <label className="space-y-2 text-sm">
                        Приоритет
                        <select
                          name="priority"
                          defaultValue={task.priority}
                          className={control}
                        >
                          <Options values={taskPriorityLabels} />
                        </select>
                      </label>
                    </div>
                    <label className="block space-y-2 text-sm">
                      Срок выполнения
                      <Input
                        name="dueAt"
                        type="datetime-local"
                        defaultValue={toLocalInput(task.dueAt)}
                      />
                    </label>
                    {writable && (
                      <Button type="submit" disabled={busy}>
                        {busy ? "Сохранение…" : "Сохранить изменения"}
                      </Button>
                    )}
                  </fieldset>
                </form>
                {dirty && (
                  <p role="status" className="mt-4 text-sm text-warning">
                    Сначала сохраните изменения задачи, затем добавляйте теги,
                    шаги или комментарии.
                  </p>
                )}
                <section
                  className="mt-8 border-t border-border pt-6"
                  aria-labelledby="task-tags-heading"
                >
                  <h3
                    id="task-tags-heading"
                    className="mb-4 flex items-center gap-2 text-sm font-semibold"
                  >
                    <TagIcon size={16} aria-hidden="true" />
                    Теги
                  </h3>
                  <div className="mb-4 flex flex-wrap gap-2">
                    {task.tags.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1 rounded-sm bg-primary-tint pl-3 text-xs text-primary"
                      >
                        {t.name}
                        {writable && (
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={childDisabled}
                            aria-label={"Убрать тег " + t.name}
                            onClick={() =>
                              void change("/tags/" + t.id, "DELETE", {})
                            }
                          >
                            <span aria-hidden="true">×</span>
                          </Button>
                        )}
                      </span>
                    ))}
                  </div>
                  {writable && (
                    <form
                      onSubmit={(e) => void addChild(e, "tags")}
                      className="flex gap-2"
                    >
                      <label className="sr-only" htmlFor="new-task-tag">
                        Новый тег
                      </label>
                      <Input
                        className="min-w-0 flex-1"
                        id="new-task-tag"
                        name="name"
                        placeholder="Например, дизайн"
                        maxLength={60}
                        required
                        disabled={childDisabled}
                      />
                      <Button
                        className="shrink-0 whitespace-nowrap"
                        variant="secondary"
                        type="submit"
                        disabled={childDisabled}
                      >
                        Добавить тег
                      </Button>
                    </form>
                  )}
                  {!task.tags.length && !writable && (
                    <p className="text-sm text-muted">Тегов пока нет.</p>
                  )}
                </section>
                <section
                  className="mt-8 border-t border-border pt-6"
                  aria-labelledby="subtasks-heading"
                >
                  <h3
                    id="subtasks-heading"
                    className="mb-4 flex items-center gap-2 text-sm font-semibold"
                  >
                    <ListChecks size={16} aria-hidden="true" />
                    Подзадачи{" "}
                    <span className="text-muted">{task.counts.subtasks}</span>
                  </h3>
                  {!subtasks.data.length && (
                    <p className="mb-4 text-sm text-muted">
                      Разделите задачу на небольшие шаги.
                    </p>
                  )}
                  <ul className="mb-4 divide-y divide-border">
                    {subtasks.data.map((s) => (
                      <li key={s.id} className="flex items-center gap-2 py-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={!writable || childDisabled}
                          aria-label={
                            (s.status === "DONE"
                              ? "Вернуть подзадачу: "
                              : "Завершить подзадачу: ") + s.title
                          }
                          onClick={() =>
                            void change("/subtasks/" + s.id, "PATCH", {
                              status: s.status === "DONE" ? "TODO" : "DONE",
                            })
                          }
                        >
                          {s.status === "DONE" ? (
                            <CircleCheck
                              size={18}
                              className="text-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <Circle size={18} aria-hidden="true" />
                          )}
                        </Button>
                        <span
                          className={
                            "min-w-0 flex-1 break-words text-sm " +
                            (s.status === "DONE"
                              ? "text-muted line-through"
                              : "")
                          }
                        >
                          {s.title}
                        </span>
                        {writable && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={"Редактировать подзадачу " + s.title}
                              disabled={childDisabled}
                              onClick={() =>
                                startEdit({
                                  kind: "subtasks",
                                  id: s.id,
                                  text: s.title,
                                })
                              }
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={"Удалить подзадачу " + s.title}
                              disabled={childDisabled}
                              onClick={() =>
                                void change("/subtasks/" + s.id, "DELETE", {})
                              }
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                  {subtasks.pageInfo.hasMore && (
                    <Button
                      variant="ghost"
                      disabled={childDisabled}
                      onClick={() => void more("subtasks")}
                    >
                      Ещё подзадачи
                    </Button>
                  )}
                  {writable && (
                    <form
                      onSubmit={(e) => void addChild(e, "subtasks")}
                      className="flex gap-2"
                    >
                      <label className="sr-only" htmlFor="new-subtask">
                        Новая подзадача
                      </label>
                      <Input
                        className="min-w-0 flex-1"
                        id="new-subtask"
                        name="title"
                        placeholder="Следующий шаг"
                        required
                        maxLength={300}
                        disabled={childDisabled}
                      />
                      <Button
                        className="shrink-0 whitespace-nowrap"
                        variant="secondary"
                        type="submit"
                        disabled={childDisabled}
                      >
                        Добавить шаг
                      </Button>
                    </form>
                  )}
                </section>
                <section
                  className="mt-8 border-t border-border pt-6"
                  aria-labelledby="comments-heading"
                >
                  <h3
                    id="comments-heading"
                    className="mb-4 flex items-center gap-2 text-sm font-semibold"
                  >
                    <MessageSquare size={16} aria-hidden="true" />
                    Комментарии{" "}
                    <span className="text-muted">{task.counts.comments}</span>
                  </h3>
                  {!comments.data.length && (
                    <p className="mb-4 text-sm text-muted">
                      Обсудите детали или сохраните важный контекст.
                    </p>
                  )}
                  <ul className="space-y-4">
                    {comments.data.map((c) => (
                      <li key={c.id} className="rounded-lg bg-surface p-4">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-primary">
                            {c.author.user.displayName}
                          </span>
                          <time
                            className="text-xs text-subtle"
                            dateTime={c.createdAt}
                          >
                            {taskDate(c.createdAt)}
                            {c.editedAt ? " · изменён" : ""}
                          </time>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-sm">
                          {c.body}
                        </p>
                        {writable &&
                          member &&
                          (c.authorId === member.id ||
                            ["OWNER", "ADMIN"].includes(member.role)) && (
                            <div className="mt-2 flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={childDisabled}
                                onClick={() =>
                                  startEdit({
                                    kind: "comments",
                                    id: c.id,
                                    text: c.body,
                                  })
                                }
                              >
                                Изменить комментарий
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={childDisabled}
                                onClick={() =>
                                  void change("/comments/" + c.id, "DELETE", {})
                                }
                              >
                                Удалить комментарий
                              </Button>
                            </div>
                          )}
                      </li>
                    ))}
                  </ul>
                  {comments.pageInfo.hasMore && (
                    <Button
                      variant="ghost"
                      disabled={childDisabled}
                      onClick={() => void more("comments")}
                    >
                      Ещё комментарии
                    </Button>
                  )}
                  {writable && (
                    <form
                      onSubmit={(e) => void addChild(e, "comments")}
                      className="mt-4 space-y-3"
                    >
                      <label
                        className="block space-y-2 text-sm"
                        htmlFor="new-comment"
                      >
                        Новый комментарий
                        <Textarea
                          id="new-comment"
                          name="body"
                          placeholder="Добавьте контекст…"
                          required
                          maxLength={4000}
                          rows={3}
                          disabled={childDisabled}
                        />
                      </label>
                      <Button
                        className="shrink-0 whitespace-nowrap"
                        variant="secondary"
                        type="submit"
                        disabled={childDisabled}
                      >
                        Отправить комментарий
                      </Button>
                    </form>
                  )}
                </section>
                {editChild && (
                  <form
                    key={editChild.kind + editChild.id}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      await change(
                        "/" + editChild.kind + "/" + editChild.id,
                        "PATCH",
                        {
                          [editChild.kind === "subtasks" ? "title" : "body"]:
                            String(f.get("text")),
                        },
                      );
                    }}
                    className="mt-6 space-y-3 rounded-lg bg-raised p-4"
                    aria-label="Изменение записи"
                  >
                    <label className="block space-y-2 text-sm">
                      Новый текст
                      <Textarea
                        id="edit-child-text"
                        name="text"
                        defaultValue={editChild.text}
                        required
                        maxLength={editChild.kind === "subtasks" ? 300 : 4000}
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" disabled={childDisabled}>
                        Сохранить текст
                      </Button>
                      <Button
                        variant="ghost"
                        type="button"
                        disabled={childDisabled}
                        onClick={() => setEditChild(null)}
                      >
                        Отмена
                      </Button>
                    </div>
                  </form>
                )}
                {canDelete && (
                  <section className="mt-8 border-t border-border pt-6">
                    {confirmDelete ? (
                      <div className="space-y-3">
                        <p className="text-sm text-muted">
                          Удалить задачу? Она исчезнет из списков. Данные и
                          аудит останутся в базе.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="danger"
                            disabled={busy}
                            onClick={() => void remove()}
                          >
                            Подтвердить удаление
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setConfirmDelete(false)}
                          >
                            Отмена
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        Удалить задачу
                      </Button>
                    )}
                  </section>
                )}
              </>
            )
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
