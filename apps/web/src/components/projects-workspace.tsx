"use client";
import { useRef, useState } from "react";
import { switchContext } from "@/lib/team-client";
import Link from "next/link";
import {
  Plus,
  Layers3,
  ArrowUpRight,
  Search,
  LockKeyhole,
  UsersRound,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  Input,
  Label,
  Textarea,
  EmptyState,
  Skeleton,
} from "@/components/ui/primitives";
import {
  projectRequest,
  projectPath,
  projectUrl,
  errorMessage,
  emptyPage,
  projectRoles,
  type Page,
  type ProjectItem,
  type WorkspaceItem,
  type Membership,
} from "@/lib/project-client";
import { taskDate } from "@/lib/task-client";
export function ProjectsWorkspace({
  organizations,
  initial,
  workspaces,
  initialError = "",
  boardPicker = false,
  currentWorkspace = null,
}: {
  currentWorkspace?: { id: string; name: string } | null;
  organizations: Membership[];
  initial: Page<ProjectItem>;
  workspaces: Page<WorkspaceItem>;
  initialError?: string;
  boardPicker?: boolean;
}) {
  const [org, setOrg] = useState(organizations[0]?.organization.id ?? ""),
    [result, setResult] = useState(initial),
    [spaces, setSpaces] = useState(workspaces);
  const [q, setQ] = useState(""),
    [applied, setApplied] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(initialError);
  const [mode, setMode] = useState<"workspace" | "project" | null>(null),
    [dialogError, setDialogError] = useState("");
  const trigger = useRef<HTMLElement | null>(null),
    generation = useRef(0);
  const writable =
    !!organizations.find((m) => m.organization.id === org) &&
    organizations.find((m) => m.organization.id === org)?.role !== "GUEST";
  async function load(id = org, query = applied, append = false) {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (currentWorkspace && id === organizations[0]?.organization.id)
        params.set("workspaceId", currentWorkspace.id);
      if (append && result.pageInfo.nextCursor)
        params.set("cursor", result.pageInfo.nextCursor);
      const [next, ws] = await Promise.all([
        projectRequest<Page<ProjectItem>>(projectPath(id) + "?" + params),
        projectRequest<Page<WorkspaceItem>>(
          `/organizations/${id}/workspaces?limit=50`,
        ),
      ]);
      if (version === generation.current) {
        setResult((old) =>
          append ? { ...next, data: [...old.data, ...next.data] } : next,
        );
        setSpaces(ws);
      }
    } catch (e) {
      if (version === generation.current) setError(errorMessage(e));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }
  function open(
    value: "workspace" | "project",
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    trigger.current = event.currentTarget;
    setDialogError("");
    setMode(value);
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setDialogError("");
    try {
      if (mode === "workspace") {
        await projectRequest(`/organizations/${org}/workspaces`, "POST", {
          name: String(data.get("name")).trim(),
        });
        await load();
        setMode(null);
      } else {
        const due = String(data.get("dueAt") ?? "");
        const p = await projectRequest<ProjectItem>(projectPath(org), "POST", {
          workspaceId: data.get("workspaceId"),
          name: String(data.get("name")).trim(),
          description: String(data.get("description") ?? ""),
          visibility: data.get("visibility"),
          ...(due ? { dueAt: new Date(due).toISOString() } : {}),
        });
        window.location.assign(projectUrl(p));
      }
    } catch (e) {
      setDialogError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="mb-3 text-xs text-primary">Работа / Общая цель</p>
          <h1 className="text-3xl font-semibold tracking-tight">
            {boardPicker ? "Канбан" : "Проекты"}
          </h1>
          <p className="mt-3 max-w-xl text-sm text-muted">
            {boardPicker
              ? "Выберите проект, чтобы открыть его доску. Порядок карточек сохраняется на сервере."
              : "Объединяйте задачи общей целью. Доступ, сроки и реальный прогресс — в одном месте."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone="primary">PHASE 5</Badge>
          <label className="sr-only" htmlFor="projects-org">
            Организация
          </label>
          <select
            id="projects-org"
            className="control state max-w-64 text-sm"
            disabled={busy || loading}
            value={org}
            onChange={(e) => {
              // PHASE7: switch the global organization context (full reload, no stale cache).
              void switchContext({ organizationId: e.target.value });
              setOrg(e.target.value);
              setResult(emptyPage());
              setSpaces(emptyPage());
              setApplied("");
              setQ("");
              void load(e.target.value, "");
            }}
          >
            {organizations.map((m) => (
              <option key={m.id} value={m.organization.id}>
                {m.organization.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <form
          aria-label="Поиск проектов"
          className="flex min-w-0 basis-full gap-3 sm:flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(q.trim());
            void load(org, q.trim());
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Search
              size={18}
              aria-hidden="true"
              className="absolute top-3.5 left-3 text-subtle"
            />
            <Label htmlFor="project-query" className="sr-only">
              Поиск проектов
            </Label>
            <Input
              id="project-query"
              className="task-search-input"
              placeholder="Поиск по названию"
              maxLength={100}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={loading}>
            Найти
          </Button>
        </form>
        {writable && (
          <Button
            onClick={(e) => open("project", e)}
            disabled={loading || !org}
          >
            <Plus size={18} aria-hidden="true" />
            Создать проект
          </Button>
        )}
      </div>
      {currentWorkspace && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <Badge tone="primary">Пространство: {currentWorkspace.name}</Badge>
          <button
            type="button"
            className="state min-h-11 rounded-sm px-2 text-primary underline"
            onClick={() => void switchContext({ workspaceId: null })}
          >
            Показать все пространства
          </button>
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg bg-danger-tint p-4 text-sm text-danger"
        >
          {error}
          <Button
            variant="ghost"
            onClick={() => void load()}
            disabled={loading}
          >
            Повторить загрузку
          </Button>
        </div>
      )}
      {loading && !result.data.length ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">Загрузка проектов…</span>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : result.data.length ? (
        <section
          aria-label="Доступные проекты"
          aria-busy={loading}
          className="space-y-3"
        >
          {result.data.map((p) => (
            <Link
              key={p.id}
              href={projectUrl(p)}
              className="project-row state grid items-center gap-5 rounded-lg bg-surface p-5 hover:bg-raised sm:grid-cols-12 sm:p-6"
            >
              <div className="min-w-0 sm:col-span-7">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex size-9 items-center justify-center rounded-sm bg-primary-tint text-primary">
                    <Layers3 size={18} aria-hidden="true" />
                  </span>
                  <h2 className="min-w-0 break-words text-lg font-semibold">
                    {p.name}
                  </h2>
                  {p.visibility === "PRIVATE" ? (
                    <LockKeyhole
                      size={14}
                      aria-label="Приватный проект"
                      className="text-subtle"
                    />
                  ) : (
                    <UsersRound
                      size={14}
                      aria-label="Доступен организации"
                      className="text-subtle"
                    />
                  )}
                  {p.archivedAt && <Badge>В архиве</Badge>}
                </div>
                <p className="line-clamp-2 text-sm text-muted">
                  {p.description || "Описание пока не добавлено."}
                </p>
                <p className="mt-3 text-xs text-subtle">
                  {projectRoles[p.role]} · {taskDate(p.dueAt)}
                  {p.dueAt ? " UTC" : ""}
                </p>
              </div>
              <div className="space-y-2 sm:col-span-4">
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted">
                    {p.progress.done} из {p.progress.total} задач
                  </span>
                  <span className="text-primary">{p.progress.percent}%</span>
                </div>
                <progress
                  className="project-progress"
                  aria-label={`Прогресс ${p.name}`}
                  value={p.progress.percent}
                  max={100}
                />
              </div>
              <ArrowUpRight
                size={18}
                aria-hidden="true"
                className="hidden justify-self-end text-subtle sm:block sm:col-span-1"
              />
            </Link>
          ))}
          {result.pageInfo.hasMore && (
            <Button
              variant="secondary"
              onClick={() => void load(org, applied, true)}
              disabled={loading}
            >
              Загрузить ещё проекты
            </Button>
          )}
        </section>
      ) : (
        !error && (
          <Card>
            <EmptyState
              icon={Layers3}
              title={
                applied ? "Ничего не найдено" : "Пока нет доступных проектов"
              }
              description={
                applied
                  ? "Попробуйте другое название."
                  : "Создайте рабочее пространство и первый проект. Приватные проекты видны только участникам."
              }
            >
              {writable && (
                <Button onClick={(e) => open("project", e)}>
                  <Plus size={16} aria-hidden="true" />
                  Начать с проекта
                </Button>
              )}
            </EmptyState>
          </Card>
        )
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <p>
          Отдельная доска для каждого проекта. Приватность проверяется сервером.
        </p>
        {writable && (
          <Button variant="ghost" onClick={(e) => open("workspace", e)}>
            <Plus size={16} aria-hidden="true" />
            Создать пространство
          </Button>
        )}
      </div>
      <Dialog
        open={mode !== null}
        onOpenChange={(v) => {
          if (!busy && !v) setMode(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            trigger.current?.focus();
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
              {mode === "workspace" ? "Новое пространство" : "Новый проект"}
            </DialogTitle>
            <DialogDescription className="text-sm text-muted">
              {mode === "workspace"
                ? "Настоящий контейнер проектов. Пространство доступно вашей организации; каждый проект имеет собственный доступ."
                : "Проект получит доску с тремя настраиваемыми колонками: к выполнению, в работе и готово."}
            </DialogDescription>
          </DialogHeader>
          {dialogError && (
            <p role="alert" className="mb-4 text-sm text-danger">
              {dialogError}
            </p>
          )}
          {mode === "project" && !spaces.data.length ? (
            <div className="space-y-4">
              <p className="text-sm text-muted">
                Сначала создайте пространство — явно, без скрытых
                демонстрационных записей.
              </p>
              <Button
                onClick={() => {
                  setMode("workspace");
                  setDialogError("");
                }}
              >
                Создать первое пространство
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <fieldset disabled={busy} className="space-y-4">
                <div>
                  <Label htmlFor="new-project-name">Название</Label>
                  <Input
                    id="new-project-name"
                    name="name"
                    required
                    minLength={1}
                    maxLength={mode === "workspace" ? 100 : 160}
                    autoFocus
                  />
                </div>
                {mode === "project" && (
                  <>
                    <div>
                      <Label htmlFor="new-project-workspace">
                        Пространство
                      </Label>
                      <select
                        id="new-project-workspace"
                        name="workspaceId"
                        className="control state text-sm"
                      >
                        {spaces.data.map((w) => (
                          <option value={w.id} key={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                      {spaces.pageInfo.hasMore && (
                        <Button
                          variant="ghost"
                          onClick={async () => {
                            try {
                              const n = await projectRequest<
                                Page<WorkspaceItem>
                              >(
                                `/organizations/${org}/workspaces?limit=50&cursor=${encodeURIComponent(spaces.pageInfo.nextCursor!)}`,
                              );
                              setSpaces((s) => ({
                                ...n,
                                data: [...s.data, ...n.data],
                              }));
                            } catch (e) {
                              setDialogError(errorMessage(e));
                            }
                          }}
                        >
                          Ещё пространства
                        </Button>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="new-project-description">Описание</Label>
                      <Textarea
                        id="new-project-description"
                        name="description"
                        maxLength={8000}
                      />
                    </div>
                    <div>
                      <Label htmlFor="new-project-visibility">Доступ</Label>
                      <select
                        id="new-project-visibility"
                        name="visibility"
                        className="control state text-sm"
                      >
                        <option value="PRIVATE">
                          Приватный — только участники
                        </option>
                        <option value="ORGANIZATION">
                          Организация — остальным чтение
                        </option>
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="new-project-due">Срок проекта</Label>
                      <Input
                        id="new-project-due"
                        name="dueAt"
                        type="datetime-local"
                      />
                    </div>
                  </>
                )}
                <Button type="submit">
                  {busy
                    ? "Сохранение…"
                    : mode === "workspace"
                      ? "Создать пространство"
                      : "Создать проект"}
                </Button>
              </fieldset>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
