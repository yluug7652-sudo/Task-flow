"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Layers3,
  UsersRound,
  Settings2,
  Activity as ActivityIcon,
  LockKeyhole,
  ArrowUp,
  ArrowDown,
  Trash2,
} from "lucide-react";
import {
  Button,
  Input,
  Textarea,
  Label,
  Badge,
  Card,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  EmptyState,
  Skeleton,
} from "@/components/ui/primitives";
import { KanbanBoard } from "@/components/kanban-board";
import {
  projectRequest,
  projectPath,
  projectRoles,
  errorMessage,
  emptyPage,
  previewMove,
  type Board,
  type BoardTask,
  type Page,
  type ProjectMember,
  type Activity,
  type Dependency,
} from "@/lib/project-client";
import {
  taskRequest,
  taskDate,
  taskPriorityLabels,
  taskStatusLabels,
  toLocalInput,
} from "@/lib/task-client";
export function ProjectHub({
  organizationId,
  projectId,
  initial,
  initialError = "",
  organizationRole,
}: {
  organizationId: string;
  projectId: string;
  initial: Board | null;
  initialError?: string;
  organizationRole: string;
}) {
  const [board, setBoard] = useState(initial),
    [error, setError] = useState(initialError),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("board"),
    [query, setQuery] = useState(""),
    [priority, setPriority] = useState(""),
    [applied, setApplied] = useState(""),
    [sort, setSort] = useState("manual");
  const [modal, setModal] = useState<
      "task" | "member" | "column" | "attach" | "delete" | null
    >(null),
    [modalError, setModalError] = useState("");
  const [members, setMembers] = useState<Page<ProjectMember>>(emptyPage()),
    [activity, setActivity] = useState<Page<Activity>>(emptyPage()),
    [panelLoading, setPanelLoading] = useState(false);
  const [selected, setSelected] = useState<BoardTask | null>(null),
    [dependencies, setDependencies] = useState<Dependency[]>([]),
    [dependencyLoading, setDependencyLoading] = useState(false),
    [detailError, setDetailError] = useState(""),
    [dirty, setDirty] = useState(false),
    [discard, setDiscard] = useState(false);
  const focus = useRef<HTMLElement | null>(null),
    revision = useRef(0),
    detailRevision = useRef(0),
    lock = useRef(false);
  const path = projectPath(organizationId, projectId),
    project = board?.project;
  const manager = organizationRole !== "GUEST" && project?.role === "MANAGER";
  const writable =
    organizationRole !== "GUEST" &&
    project?.role !== "VIEWER" &&
    !project?.archivedAt;
  const canManage = manager && !project?.archivedAt;
  async function fetchBoard(params = applied, append = false) {
    const seq = ++revision.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams(params);
      qs.set("limit", "50");
      if (append && board?.pageInfo.nextCursor)
        qs.set("cursor", board.pageInfo.nextCursor);
      const next = await projectRequest<Board>(path + "/board?" + qs);
      if (seq === revision.current)
        setBoard((old) =>
          append && old
            ? { ...next, tasks: [...old.tasks, ...next.tasks] }
            : next,
        );
      return next;
    } finally {
      if (seq === revision.current) setLoading(false);
    }
  }
  async function refresh() {
    setError("");
    try {
      await fetchBoard();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function panel(next: string, append = false) {
    setTab(next);
    if (next !== "members" && next !== "activity") return;
    setPanelLoading(true);
    setError("");
    try {
      const current = next === "members" ? members : activity,
        qs = new URLSearchParams({ limit: "25" });
      if (append && current.pageInfo.nextCursor)
        qs.set("cursor", current.pageInfo.nextCursor);
      if (next === "members") {
        const data = await projectRequest<Page<ProjectMember>>(
          path + "/members?" + qs,
        );
        setMembers((old) =>
          append ? { ...data, data: [...old.data, ...data.data] } : data,
        );
      } else {
        const data = await projectRequest<Page<Activity>>(
          path + "/activity?" + qs,
        );
        setActivity((old) =>
          append ? { ...data, data: [...old.data, ...data.data] } : data,
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPanelLoading(false);
    }
  }
  async function mutate(
    suffix: string,
    method: string,
    body: Record<string, unknown>,
    reload = true,
  ) {
    if (lock.current || !project) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setModalError("");
    try {
      await projectRequest(path + suffix, method, {
        version: project.version,
        ...body,
      });
      if (reload) await fetchBoard();
      return true;
    } catch (e) {
      const msg = errorMessage(e);
      setError(msg);
      setModalError(msg);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function move(
    taskId: string,
    columnId: string,
    beforeTaskId: string | null,
  ) {
    if (lock.current || !board) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const snapshot = board,
      status = board.columns.find((c) => c.id === columnId)!.status;
    setBoard({
      ...board,
      tasks: previewMove(board.tasks, taskId, columnId, beforeTaskId, status),
    });
    try {
      await projectRequest(path + "/board/move", "PATCH", {
        version: board.project.version,
        taskId,
        columnId,
        beforeTaskId,
      });
      await fetchBoard();
    } catch (e) {
      setBoard(snapshot);
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function open(
    value: NonNullable<typeof modal>,
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    focus.current = event.currentTarget;
    setModalError("");
    setModal(value);
  }
  async function submitModal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    let ok = false;
    if (modal === "task") {
      const due = String(f.get("dueAt") ?? "");
      ok = await mutate("/tasks", "POST", {
        title: String(f.get("title")).trim(),
        priority: f.get("priority"),
        columnId: f.get("columnId"),
        ...(due ? { dueAt: new Date(due).toISOString() } : {}),
      });
    }
    if (modal === "member") {
      ok = await mutate("/members", "POST", {
        email: String(f.get("email")).trim(),
        role: f.get("role"),
      });
      if (ok) void panel("members");
    }
    if (modal === "column")
      ok = await mutate("/columns", "POST", {
        name: String(f.get("name")).trim(),
        status: f.get("status"),
      });
    if (modal === "attach")
      ok = await mutate(
        `/tasks/${encodeURIComponent(String(f.get("taskId")).trim())}/attach`,
        "POST",
        {
          taskVersion: Number(f.get("taskVersion")),
          columnId: f.get("columnId"),
        },
      );
    if (ok) setModal(null);
  }
  async function openTask(task: BoardTask) {
    focus.current = document.activeElement as HTMLElement;
    setSelected(task);
    setDependencies([]);
    setDirty(false);
    setDiscard(false);
    setDetailError("");
    setDependencyLoading(true);
    const seq = ++detailRevision.current;
    try {
      const d = await projectRequest<{ data: Dependency[] }>(
        path + `/tasks/${task.id}/dependencies`,
      );
      if (seq === detailRevision.current) setDependencies(d.data);
    } catch (e) {
      if (seq === detailRevision.current) setDetailError(errorMessage(e));
    } finally {
      if (seq === detailRevision.current) setDependencyLoading(false);
    }
  }
  function closeTask(force = false) {
    if (busy) return;
    if (dirty && !force) {
      setDiscard(true);
      return;
    }
    detailRevision.current++;
    setSelected(null);
    setDiscard(false);
    setDirty(false);
  }
  async function dependency(method: string, id: string) {
    if (!selected || !project || lock.current) return;
    lock.current = true;
    setBusy(true);
    setDetailError("");
    try {
      await projectRequest(
        path +
          `/tasks/${selected.id}/dependencies${method === "DELETE" ? "/" + encodeURIComponent(id) : ""}`,
        method,
        {
          version: project.version,
          ...(method === "POST" ? { dependsOnTaskId: id } : {}),
        },
      );
      const [fresh, d] = await Promise.all([
        fetchBoard(),
        projectRequest<{ data: Dependency[] }>(
          path + `/tasks/${selected.id}/dependencies`,
        ),
      ]);
      setDependencies(d.data);
      const task = fresh.tasks.find((t) => t.id === selected.id);
      if (task) setSelected(task);
    } catch (e) {
      setDetailError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function saveTask(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected || lock.current) return;
    const f = new FormData(e.currentTarget),
      due = String(f.get("dueAt") ?? "");
    lock.current = true;
    setBusy(true);
    setDetailError("");
    try {
      const task = await taskRequest<BoardTask>(
        organizationId,
        "/" + selected.id,
        "PATCH",
        {
          version: selected.version,
          title: String(f.get("title")).trim(),
          description: String(f.get("description") ?? ""),
          priority: f.get("priority"),
          dueAt: due ? new Date(due).toISOString() : null,
        },
      );
      setSelected(task);
      setDirty(false);
      await fetchBoard();
    } catch (e) {
      setDetailError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function settings(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      due = String(f.get("dueAt") ?? "");
    await mutate("", "PATCH", {
      name: String(f.get("name")).trim(),
      description: String(f.get("description") ?? ""),
      visibility: f.get("visibility"),
      dueAt: due ? new Date(due).toISOString() : null,
    });
  }
  if (!board || !project)
    return (
      <div className="space-y-6">
        <Link
          href="/projects"
          className="state inline-flex min-h-11 items-center gap-2 text-sm text-primary"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Все проекты
        </Link>
        <h1 className="text-3xl font-semibold">Проект недоступен</h1>
        <p role="alert" className="text-sm text-danger">
          {error || "Проект не найден или у вас нет доступа."}
        </p>
        <Button onClick={() => void refresh()} disabled={loading}>
          {loading ? "Загрузка…" : "Повторить загрузку"}
        </Button>
      </div>
    );
  const displayedTasks = [...board.tasks].sort((a, b) =>
    sort === "title"
      ? a.title.localeCompare(b.title, "ru")
      : sort === "due"
        ? (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999")
        : sort === "priority"
          ? Object.keys(taskPriorityLabels).indexOf(b.priority) -
            Object.keys(taskPriorityLabels).indexOf(a.priority)
          : 0,
  );
  const modals = {
    task: "Новая задача",
    member: "Добавить участника",
    column: "Новая колонка",
    attach: "Перенести общую задачу",
    delete: "Удалить проект?",
  };
  return (
    <div className="space-y-7">
      <header>
        <Link
          href="/projects"
          className="state mb-5 inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-foreground"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Все проекты
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0 max-w-3xl">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone="primary">ПРОЕКТ</Badge>
              <Badge>{projectRoles[project.role]}</Badge>
              <Badge>
                {project.visibility === "PRIVATE" ? (
                  <>
                    <LockKeyhole size={12} aria-hidden="true" />
                    Приватный
                  </>
                ) : (
                  "Организация"
                )}
              </Badge>
              {project.archivedAt && (
                <Badge tone="warning">В архиве · только чтение</Badge>
              )}
            </div>
            <h1 className="break-words text-3xl font-semibold tracking-tight">
              {project.name}
            </h1>
            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
              {project.description || "Добавьте описание проекта в настройках."}
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => void refresh()}
            disabled={busy || loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {loading ? "Обновление…" : "Обновить"}
          </Button>
        </div>
      </header>
      <section
        aria-label="Показатели проекта"
        className="grid gap-4 sm:grid-cols-3"
      >
        <Card className="p-5">
          <p className="text-xs text-muted">Общий прогресс</p>
          <div className="my-3 flex items-end justify-between gap-3">
            <strong className="text-2xl font-semibold text-primary">
              {project.progress.percent}%
            </strong>
            <span className="text-xs text-subtle">
              {project.progress.done} / {project.progress.total} задач
            </span>
          </div>
          <progress
            className="project-progress"
            aria-label="Общий прогресс"
            value={project.progress.percent}
            max={100}
          />
        </Card>
        <Card className="p-5">
          <p className="text-xs text-muted">Срок проекта</p>
          <p className="mt-4 text-xl font-medium">{taskDate(project.dueAt)}</p>
          <p className="mt-2 text-xs text-subtle">
            {project.dueAt
              ? "Время указано в UTC"
              : "Срок можно задать в настройках"}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs text-muted">Рабочий поток</p>
          <p className="mt-4 text-xl font-medium">
            {board.columns.length} колонки
          </p>
          <p className="mt-2 text-xs text-subtle">
            Одна доска · обновление по запросу
          </p>
        </Card>
      </section>
      <nav
        aria-label="Разделы проекта"
        className="flex flex-wrap gap-2 border-b border-divider pb-3"
      >
        {[
          { id: "board", name: "Доска", icon: Layers3 },
          { id: "members", name: "Участники", icon: UsersRound },
          { id: "activity", name: "Активность", icon: ActivityIcon },
          ...(manager
            ? [{ id: "settings", name: "Настройки проекта", icon: Settings2 }]
            : []),
        ].map((t) => (
          <Button
            key={t.id}
            variant={tab === t.id ? "secondary" : "ghost"}
            aria-current={tab === t.id ? "page" : undefined}
            disabled={busy}
            onClick={() => void panel(t.id)}
          >
            <t.icon size={16} aria-hidden="true" />
            {t.name}
          </Button>
        ))}
      </nav>
      {error && (
        <div
          role="alert"
          className="rounded-md bg-danger-tint p-4 text-sm text-danger"
        >
          {error}
          <p className="mt-2 text-xs">
            При конфликте обновите данные. Несохранённое перемещение отменено.
          </p>
        </div>
      )}
      {tab === "board" && (
        <section aria-label="Рабочая доска" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold">Поток задач</h2>
              <p className="mt-1 text-xs text-subtle">
                Состояние карточки соответствует колонке. Изменения видны после
                обновления.
              </p>
            </div>
            {writable && (
              <Button
                onClick={(e) => open("task", e)}
                disabled={busy || loading}
              >
                <Plus size={16} aria-hidden="true" />
                Добавить задачу
              </Button>
            )}
          </div>
          <form
            aria-label="Фильтры доски"
            onSubmit={(e) => {
              e.preventDefault();
              const p = new URLSearchParams();
              if (query.trim()) p.set("q", query.trim());
              if (priority) p.set("priority", priority);
              setApplied(p.toString());
              setError("");
              void fetchBoard(p.toString()).catch((e) =>
                setError(errorMessage(e)),
              );
            }}
            className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <div className="min-w-0 flex-1">
              <Label htmlFor="board-search">Поиск на доске</Label>
              <Input
                id="board-search"
                placeholder="Название задачи"
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="board-priority">Приоритет</Label>
              <select
                id="board-priority"
                className="control state text-sm"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                <option value="">Любой</option>
                {Object.entries(taskPriorityLabels).map(([v, l]) => (
                  <option value={v} key={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="board-sort">Порядок загруженных задач</Label>
              <select
                id="board-sort"
                className="control state text-sm"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="manual">Ручной порядок</option>
                <option value="priority">По приоритету</option>
                <option value="due">По сроку</option>
                <option value="title">По названию</option>
              </select>
            </div>
            <Button
              type="submit"
              variant="secondary"
              disabled={loading || busy}
            >
              Применить
            </Button>
          </form>
          {(!!applied || board.pageInfo.hasMore || sort !== "manual") && (
            <p className="rounded-md bg-warning-tint p-3 text-xs text-warning">
              Перетаскивание недоступно, пока включён фильтр, выбран не ручной
              порядок или загружены не все задачи. Для точного переноса откройте
              карточку.
            </p>
          )}
          <KanbanBoard
            columns={board.columns}
            tasks={displayedTasks}
            disabled={
              !writable ||
              !!applied ||
              board.pageInfo.hasMore ||
              sort !== "manual"
            }
            busy={busy || loading}
            onMove={move}
            onOpen={(task) => void openTask(task)}
          />
          {loading && (
            <div role="status">
              <span className="sr-only">Загрузка доски…</span>
              <Skeleton className="h-20 w-full" />
            </div>
          )}
          {!board.tasks.length && !loading && (
            <EmptyState
              icon={Layers3}
              title={
                applied
                  ? "Нет подходящих задач"
                  : "Доска готова к первой задаче"
              }
              description={
                applied
                  ? "Измените поиск или приоритет."
                  : "Добавьте настоящую задачу. Прогресс проекта рассчитывается автоматически."
              }
            />
          )}
          {board.pageInfo.hasMore && (
            <Button
              disabled={loading || busy}
              variant="secondary"
              onClick={() =>
                void fetchBoard(applied, true).catch((e) =>
                  setError(errorMessage(e)),
                )
              }
            >
              Загрузить ещё задачи
            </Button>
          )}
          {board.tasks.some((t) => !t.columnId) && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Без колонки</h3>
              {board.tasks
                .filter((t) => !t.columnId)
                .map((t) => (
                  <Button
                    key={t.id}
                    variant="ghost"
                    onClick={() => void openTask(t)}
                  >
                    {t.title}
                  </Button>
                ))}
            </div>
          )}
          {writable && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={(e) => open("attach", e)}
            >
              Перенести общую задачу в проект
            </Button>
          )}
        </section>
      )}
      {tab === "members" && (
        <section className="space-y-5" aria-label="Участники проекта">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Люди и доступ</h2>
            {canManage && (
              <Button
                disabled={busy || panelLoading}
                onClick={(e) => open("member", e)}
              >
                <Plus size={16} aria-hidden="true" />
                Добавить участника
              </Button>
            )}
          </div>
          <p className="text-sm text-muted">
            Руководитель управляет проектом, участник — задачами, наблюдатель —
            только читает. Приглашения новых пользователей появятся в PHASE 7.
          </p>
          {panelLoading && (
            <p role="status" className="text-sm text-muted">
              Загрузка участников…
            </p>
          )}
          <ul className="space-y-3">
            {members.data.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-surface p-4"
              >
                <div className="min-w-0">
                  <p className="break-words font-medium">{m.displayName}</p>
                  <p className="mt-1 break-all text-xs text-muted">{m.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManage ? (
                    <>
                      <Label className="sr-only" htmlFor={"role-" + m.memberId}>
                        Роль {m.email}
                      </Label>
                      <select
                        id={"role-" + m.memberId}
                        className="control state text-sm"
                        disabled={busy}
                        value={m.role}
                        onChange={async (e) => {
                          if (
                            await mutate(`/members/${m.memberId}`, "PATCH", {
                              role: e.target.value,
                            })
                          )
                            void panel("members");
                        }}
                      >
                        {Object.entries(projectRoles).map(([v, l]) => (
                          <option value={v} key={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        aria-label={`Удалить участника ${m.email}`}
                        onClick={async () => {
                          if (
                            await mutate(`/members/${m.memberId}`, "DELETE", {})
                          )
                            void panel("members");
                        }}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </Button>
                    </>
                  ) : (
                    <Badge>{projectRoles[m.role]}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {members.pageInfo.hasMore && (
            <Button
              variant="secondary"
              disabled={panelLoading}
              onClick={() => void panel("members", true)}
            >
              Ещё участники
            </Button>
          )}
        </section>
      )}
      {tab === "activity" && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">История проекта</h2>
          <p className="text-sm text-muted">
            Реальные события аудита, без содержимого задач и комментариев.
            WebSocket и доставка уведомлений — PHASE 8.
          </p>
          {panelLoading && (
            <p role="status" className="text-sm text-muted">
              Загрузка событий…
            </p>
          )}
          <ul className="space-y-2">
            {activity.data.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap justify-between gap-3 rounded-md bg-surface p-4 text-sm"
              >
                <span className="break-all">{a.action}</span>
                <time className="text-xs text-subtle" dateTime={a.createdAt}>
                  {new Date(a.createdAt).toLocaleString("ru-RU", {
                    timeZone: "UTC",
                  })}{" "}
                  UTC
                </time>
              </li>
            ))}
          </ul>
          {!activity.data.length && !panelLoading && (
            <p className="text-sm text-subtle">Пока нет доступных событий.</p>
          )}
          {activity.pageInfo.hasMore && (
            <Button
              variant="secondary"
              onClick={() => void panel("activity", true)}
              disabled={panelLoading}
            >
              Ещё события
            </Button>
          )}
        </section>
      )}
      {tab === "settings" && manager && (
        <section className="space-y-8">
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <Card className="p-5 sm:p-6">
              <h2 className="mb-5 text-lg font-semibold">О проекте</h2>
              <form
                key={project.version}
                onSubmit={settings}
                className="space-y-4"
              >
                <fieldset
                  disabled={busy || !!project.archivedAt}
                  className="space-y-4"
                >
                  <div>
                    <Label htmlFor="settings-name">Название проекта</Label>
                    <Input
                      id="settings-name"
                      name="name"
                      defaultValue={project.name}
                      maxLength={160}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="settings-description">
                      Описание проекта
                    </Label>
                    <Textarea
                      id="settings-description"
                      name="description"
                      defaultValue={project.description ?? ""}
                      maxLength={8000}
                    />
                  </div>
                  <div>
                    <Label htmlFor="settings-due">Срок проекта</Label>
                    <Input
                      id="settings-due"
                      name="dueAt"
                      type="datetime-local"
                      defaultValue={toLocalInput(project.dueAt)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="settings-visibility">
                      Доступ к проекту
                    </Label>
                    <select
                      id="settings-visibility"
                      name="visibility"
                      defaultValue={project.visibility}
                      className="control state text-sm"
                    >
                      <option value="PRIVATE">
                        Приватный — только участники
                      </option>
                      <option value="ORGANIZATION">
                        Организация — остальным чтение
                      </option>
                    </select>
                    <p className="mt-2 text-xs text-warning">
                      Доступ организации открывает чтение всех связанных задач
                      участникам пространства.
                    </p>
                  </div>
                  <Button type="submit">Сохранить проект</Button>
                </fieldset>
              </form>
            </Card>
            <Card className="p-5 sm:p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Колонки и статусы</h2>
                {canManage && (
                  <Button
                    variant="secondary"
                    disabled={busy || board.columns.length >= 20}
                    onClick={(e) => open("column", e)}
                  >
                    <Plus size={16} aria-hidden="true" />
                    Добавить колонку
                  </Button>
                )}
              </div>
              <p className="mb-5 text-xs leading-relaxed text-muted">
                Статус колонки определяет статус задачи при переносе. Непустую
                колонку нельзя удалить. Порядок сохраняется с проверкой версии.
              </p>
              <ol className="space-y-4">
                {board.columns.map((c, i) => (
                  <li key={c.id} className="rounded-md bg-raised p-3">
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void mutate(`/columns/${c.id}`, "PATCH", {
                          name: String(f.get("name")).trim(),
                          status: f.get("status"),
                        });
                      }}
                    >
                      <fieldset
                        disabled={busy || !canManage}
                        className="space-y-3"
                      >
                        <Label htmlFor={"column-name-" + c.id}>
                          Колонка {i + 1}
                        </Label>
                        <Input
                          id={"column-name-" + c.id}
                          name="name"
                          defaultValue={c.name}
                          maxLength={80}
                          required
                        />
                        <Label htmlFor={"column-status-" + c.id}>
                          Статус {c.name}
                        </Label>
                        <select
                          id={"column-status-" + c.id}
                          name="status"
                          defaultValue={c.status}
                          className="control state text-sm"
                        >
                          {Object.entries(taskStatusLabels).map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="submit" variant="secondary" size="sm">
                            Сохранить колонку
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Выше ${c.name}`}
                            disabled={i === 0}
                            onClick={() => {
                              const ids = board.columns.map((v) => v.id);
                              [ids[i - 1], ids[i]] = [ids[i]!, ids[i - 1]!];
                              void mutate("/columns/order", "PATCH", {
                                columnIds: ids,
                              });
                            }}
                          >
                            <ArrowUp size={16} aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Ниже ${c.name}`}
                            disabled={i === board.columns.length - 1}
                            onClick={() => {
                              const ids = board.columns.map((v) => v.id);
                              [ids[i + 1], ids[i]] = [ids[i]!, ids[i + 1]!];
                              void mutate("/columns/order", "PATCH", {
                                columnIds: ids,
                              });
                            }}
                          >
                            <ArrowDown size={16} aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Удалить колонку ${c.name}`}
                            onClick={() =>
                              void mutate(`/columns/${c.id}`, "DELETE", {})
                            }
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </Button>
                        </div>
                      </fieldset>
                    </form>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <p className="text-sm text-muted">
              Архив сохраняет данные и переводит проект в режим чтения.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void mutate("", "PATCH", { archived: !project.archivedAt })
                }
              >
                {project.archivedAt
                  ? "Вернуть из архива"
                  : "Архивировать проект"}
              </Button>
              <Button
                variant="danger"
                disabled={busy || !!project.archivedAt}
                onClick={(e) => open("delete", e)}
              >
                Удалить проект
              </Button>
            </div>
          </Card>
        </section>
      )}
      <Dialog
        open={modal !== null}
        onOpenChange={(v) => {
          if (!busy && !v) setModal(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focus.current?.focus();
          }}
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">
              {modal ? modals[modal] : ""}
            </DialogTitle>
            <DialogDescription className="text-sm text-muted">
              {modal === "member"
                ? "Введите точный email существующего участника организации. Новые внешние приглашения пока не подключены."
                : modal === "attach"
                  ? "Это изменение доступа: общая задача со всеми подзадачами и комментариями станет доступна по ролям проекта. Обратного переноса пока нет. ID и версию можно найти в полной карточке общей задачи."
                  : modal === "delete"
                    ? "Проект будет мягко удалён и станет недоступен участникам. Это действие нельзя отменить из интерфейса."
                    : "Данные сохраняются в вашей организации. Пустые поля не создают демонстрационные записи."}
            </DialogDescription>
          </DialogHeader>
          {modalError && (
            <p role="alert" className="mb-4 text-sm text-danger">
              {modalError}
            </p>
          )}
          {modal === "delete" ? (
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                if (await mutate("", "DELETE", {}, false))
                  window.location.assign("/projects");
              }}
            >
              Подтвердить удаление проекта
            </Button>
          ) : (
            <form onSubmit={submitModal} className="space-y-4">
              <fieldset className="space-y-4" disabled={busy}>
                {modal === "task" && (
                  <>
                    <div>
                      <Label htmlFor="new-board-task">Название задачи</Label>
                      <Input
                        id="new-board-task"
                        name="title"
                        required
                        maxLength={240}
                        autoFocus
                      />
                    </div>
                    <div>
                      <Label htmlFor="new-board-priority">
                        Приоритет задачи
                      </Label>
                      <select
                        id="new-board-priority"
                        name="priority"
                        defaultValue="NONE"
                        className="control state text-sm"
                      >
                        {Object.entries(taskPriorityLabels).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="new-board-due">Срок задачи</Label>
                      <Input
                        id="new-board-due"
                        name="dueAt"
                        type="datetime-local"
                      />
                    </div>
                  </>
                )}
                {(modal === "task" || modal === "attach") && (
                  <div>
                    <Label htmlFor="new-board-column">Колонка</Label>
                    <select
                      id="new-board-column"
                      name="columnId"
                      className="control state text-sm"
                    >
                      {board.columns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {modal === "attach" && (
                  <>
                    <div>
                      <Label htmlFor="attach-id">ID общей задачи</Label>
                      <Input
                        id="attach-id"
                        name="taskId"
                        required
                        pattern="[0-9a-fA-F-]{36}"
                      />
                    </div>
                    <div>
                      <Label htmlFor="attach-version">
                        Версия общей задачи
                      </Label>
                      <Input
                        id="attach-version"
                        name="taskVersion"
                        type="number"
                        min={1}
                        required
                      />
                    </div>
                  </>
                )}
                {modal === "member" && (
                  <>
                    <div>
                      <Label htmlFor="member-email">Email участника</Label>
                      <Input
                        id="member-email"
                        name="email"
                        type="email"
                        maxLength={254}
                        required
                        autoFocus
                      />
                    </div>
                    <div>
                      <Label htmlFor="member-role">Роль участника</Label>
                      <select
                        id="member-role"
                        name="role"
                        defaultValue="CONTRIBUTOR"
                        className="control state text-sm"
                      >
                        {Object.entries(projectRoles).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
                {modal === "column" && (
                  <>
                    <div>
                      <Label htmlFor="new-column-name">Название колонки</Label>
                      <Input
                        id="new-column-name"
                        name="name"
                        required
                        maxLength={80}
                        autoFocus
                      />
                    </div>
                    <div>
                      <Label htmlFor="new-column-status">Статус колонки</Label>
                      <select
                        id="new-column-status"
                        name="status"
                        defaultValue="TODO"
                        className="control state text-sm"
                      >
                        {Object.entries(taskStatusLabels).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
                <Button type="submit">
                  {busy ? "Сохранение…" : "Сохранить"}
                </Button>
              </fieldset>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Sheet
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) closeTask();
        }}
      >
        <SheetContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focus.current?.focus();
          }}
          onEscapeKeyDown={(e) => {
            if (busy || dirty) {
              e.preventDefault();
              if (dirty) setDiscard(true);
            }
          }}
          onInteractOutside={(e) => {
            if (busy || dirty) {
              e.preventDefault();
              if (dirty) setDiscard(true);
            }
          }}
        >
          <SheetTitle className="mb-2 pr-8 text-xl font-semibold">
            Задача проекта
          </SheetTitle>
          <SheetDescription className="mb-6 text-sm text-muted">
            Доступ определяется ролью в проекте, а не авторством задачи.
          </SheetDescription>
          {selected && (
            <div className="space-y-6">
              {detailError && (
                <p role="alert" className="text-sm text-danger">
                  {detailError}
                </p>
              )}
              {discard && (
                <div
                  role="alert"
                  className="space-y-3 rounded-md bg-warning-tint p-4 text-sm"
                >
                  <p>Есть несохранённые изменения.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => setDiscard(false)}
                    >
                      Продолжить редактирование
                    </Button>
                    <Button variant="danger" onClick={() => closeTask(true)}>
                      Закрыть без сохранения
                    </Button>
                  </div>
                </div>
              )}
              <form
                key={selected.id + "-" + selected.version}
                onSubmit={saveTask}
                onChange={() => setDirty(true)}
                className="space-y-4"
              >
                <fieldset disabled={busy || !writable} className="space-y-4">
                  <div>
                    <Label htmlFor="project-task-title">Название задачи</Label>
                    <Input
                      id="project-task-title"
                      name="title"
                      defaultValue={selected.title}
                      maxLength={240}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="project-task-description">
                      Описание задачи
                    </Label>
                    <Textarea
                      id="project-task-description"
                      name="description"
                      defaultValue={selected.description ?? ""}
                      maxLength={8000}
                    />
                  </div>
                  <div>
                    <Label htmlFor="project-task-priority">
                      Приоритет задачи
                    </Label>
                    <select
                      id="project-task-priority"
                      name="priority"
                      defaultValue={selected.priority}
                      className="control state text-sm"
                    >
                      {Object.entries(taskPriorityLabels).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="project-task-due">Срок задачи</Label>
                    <Input
                      id="project-task-due"
                      type="datetime-local"
                      name="dueAt"
                      defaultValue={toLocalInput(selected.dueAt)}
                    />
                  </div>
                  {writable && <Button type="submit">Сохранить задачу</Button>}
                </fieldset>
              </form>
              {writable && (
                <div>
                  <Label htmlFor="task-move-column">
                    Переместить в колонку
                  </Label>
                  <select
                    id="task-move-column"
                    className="control state text-sm"
                    value={selected.columnId ?? ""}
                    disabled={busy || dirty}
                    onChange={async (e) => {
                      const columnId = e.target.value;
                      await move(selected.id, columnId, null);
                      setSelected(null);
                    }}
                  >
                    {!selected.columnId && (
                      <option value="">Без колонки</option>
                    )}
                    {board.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <section className="space-y-3" aria-label="Зависимости задачи">
                <h2 className="text-base font-semibold">Зависит от</h2>
                <p className="text-xs text-muted">
                  Только задачи этого проекта. Сервер запрещает циклы, в том
                  числе при одновременных запросах.
                </p>
                {dependencyLoading ? (
                  <p role="status" className="text-sm">
                    Загрузка зависимостей…
                  </p>
                ) : dependencies.length ? (
                  <ul className="space-y-2">
                    {dependencies.map((d) => (
                      <li
                        key={d.id}
                        className="flex items-center justify-between gap-2 rounded-md bg-raised p-3"
                      >
                        <span className="break-words text-sm">{d.title}</span>
                        {writable && (
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={busy || dirty}
                            aria-label={`Убрать зависимость ${d.title}`}
                            onClick={() => void dependency("DELETE", d.id)}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-subtle">Зависимостей пока нет.</p>
                )}
                {writable && (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void dependency("POST", String(f.get("dependsOnTaskId")));
                    }}
                  >
                    <Label htmlFor="dependency-target">
                      Предшествующая задача
                    </Label>
                    <select
                      id="dependency-target"
                      name="dependsOnTaskId"
                      required
                      className="control state text-sm"
                      disabled={busy || dirty || dependencyLoading}
                    >
                      <option value="">Выберите задачу</option>
                      {board.tasks
                        .filter(
                          (t) =>
                            t.id !== selected.id &&
                            !dependencies.some(
                              (d) => d.dependsOnTaskId === t.id,
                            ),
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                    </select>
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={busy || dirty || dependencyLoading}
                    >
                      Добавить зависимость
                    </Button>
                    {board.pageInfo.hasMore && (
                      <p className="text-xs text-warning">
                        Загрузите все задачи на доске, чтобы увидеть полный
                        выбор.
                      </p>
                    )}
                  </form>
                )}
              </section>
              <Link
                className="state inline-flex min-h-11 items-center text-sm text-primary"
                onClick={(e) => {
                  if (dirty || busy) {
                    e.preventDefault();
                    setDetailError(
                      "Сохраните изменения перед переходом в полную карточку.",
                    );
                  }
                }}
                href={`/tasks?org=${organizationId}&task=${selected.id}`}
              >
                Полная карточка: шаги, теги и обсуждение →
              </Link>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
