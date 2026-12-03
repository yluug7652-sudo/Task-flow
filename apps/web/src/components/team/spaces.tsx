"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { Layers3, LockKeyhole, Plus, UsersRound, Archive } from "lucide-react";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  Skeleton,
} from "@/components/ui/primitives";
import {
  errorText,
  orgPath,
  switchContext,
  teamRequest,
  workspaceRoleLabels,
  type OrganizationOverview,
  type Page,
  type TeamWorkspace,
} from "@/lib/team-client";
import { ErrorNotice, TeamHeader } from "./common";

export function VisibilityField({ defaultValue = "ORGANIZATION", id }: { defaultValue?: string; id: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Видимость</legend>
      {[
        ["ORGANIZATION", "Вся организация", "Все участники видят пространство и его открытые проекты."],
        ["PRIVATE", "Приватное", "Только явно добавленные участники. Администраторы организации не получают обходного доступа."],
      ].map(([value, label, hint]) => (
        <label key={value} htmlFor={id + value} className="flex cursor-pointer items-start gap-3 rounded-md bg-raised p-3 text-sm">
          <input id={id + value} type="radio" name="visibility" value={value} defaultChecked={defaultValue === value} className="mt-1" />
          <span>
            <span className="font-medium">{label}</span>
            <span className="block text-xs text-muted">{hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function TeamSpaces({
  overview,
  initial,
  initialError,
  currentWorkspaceId,
}: {
  overview: OrganizationOverview;
  initial: Page<TeamWorkspace>;
  initialError: string;
  currentWorkspaceId: string | null;
}) {
  const org = overview.id;
  const [result, setResult] = useState(initial),
    [error, setError] = useState(initialError),
    [loading, setLoading] = useState(false),
    [archived, setArchived] = useState(false),
    [create, setCreate] = useState(false),
    [busy, setBusy] = useState(false),
    [formError, setFormError] = useState("");
  const generation = useRef(0);
  async function load(append = false, showArchived = archived) {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ archived: String(showArchived) });
      if (append && result.pageInfo.nextCursor) params.set("cursor", result.pageInfo.nextCursor);
      const next = await teamRequest<Page<TeamWorkspace>>(orgPath(org, "/workspaces?" + params));
      if (version === generation.current)
        setResult((old) => (append ? { ...next, data: [...old.data, ...next.data] } : next));
    } catch (e) {
      if (version === generation.current) setError(errorText(e));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }
  const canCreate = overview.permissions.includes("workspace.create");
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title="Рабочие пространства"
        description="Пространства группируют проекты команды. Вы видите открытые пространства организации и приватные, в которые вас добавили."
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Фильтр пространств" className="flex gap-1 rounded-md bg-surface p-1">
          {[false, true].map((value) => (
            <Button
              key={String(value)}
              variant={archived === value ? "secondary" : "ghost"}
              aria-pressed={archived === value}
              onClick={() => {
                setArchived(value);
                void load(false, value);
              }}
            >
              {value ? "Архив" : "Активные"}
            </Button>
          ))}
        </div>
        {canCreate && (
          <Button
            onClick={() => {
              setFormError("");
              setCreate(true);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Создать пространство
          </Button>
        )}
      </div>
      {error && <ErrorNotice message={error} retry={() => void load(false)} />}
      {loading && !result.data.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : !result.data.length && !error ? (
        <EmptyState
          icon={Layers3}
          title={archived ? "Архив пуст" : "Пространств пока нет"}
          description={archived ? "Архивированные пространства появятся здесь." : "Создайте пространство, чтобы объединить проекты команды."}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Список пространств">
          {result.data.map((w) => (
            <li key={w.id} className="flex flex-col gap-4 rounded-xl bg-surface p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold">
                    <Link prefetch={false} href={`/workspace/spaces/${w.id}`} className="state rounded-xs hover:text-primary">
                      {w.name}
                    </Link>
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    {w.role ? `Ваша роль: ${workspaceRoleLabels[w.role]}` : "Открыто для организации"}
                  </p>
                </div>
                {w.visibility === "PRIVATE" ? (
                  <Badge>
                    <LockKeyhole size={12} aria-hidden="true" />
                    Приватное
                  </Badge>
                ) : (
                  <Badge tone="primary">Организация</Badge>
                )}
              </div>
              <p className="flex flex-wrap gap-4 text-sm text-muted">
                <span className="flex items-center gap-1.5">
                  <UsersRound size={14} aria-hidden="true" />
                  {w.memberCount} участн.
                </span>
                <span className="flex items-center gap-1.5">
                  <Layers3 size={14} aria-hidden="true" />
                  {w.projectCount} проект.
                </span>
                {w.archivedAt && (
                  <span className="flex items-center gap-1.5">
                    <Archive size={14} aria-hidden="true" />В архиве
                  </span>
                )}
              </p>
              <div className="mt-auto flex flex-wrap gap-2">
                {!w.archivedAt && (
                  <Button
                    variant={currentWorkspaceId === w.id ? "secondary" : "ghost"}
                    size="sm"
                    aria-pressed={currentWorkspaceId === w.id}
                    onClick={() => void switchContext({ workspaceId: currentWorkspaceId === w.id ? null : w.id }, "/workspace/spaces")}
                  >
                    {currentWorkspaceId === w.id ? "Текущее пространство" : "Сделать текущим"}
                  </Button>
                )}
                <Button variant="ghost" size="sm" asChild>
                  <Link prefetch={false} href={`/workspace/spaces/${w.id}`}>
                    {w.canManage ? "Настройки и участники" : "Открыть"}
                  </Link>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {result.pageInfo.hasMore && (
        <Button variant="secondary" disabled={loading} onClick={() => void load(true)}>
          Показать ещё
        </Button>
      )}
      <Dialog open={create} onOpenChange={(v) => !busy && setCreate(v)}>
        <DialogContent>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              setBusy(true);
              setFormError("");
              try {
                const w = await teamRequest<TeamWorkspace>(orgPath(org, "/workspaces"), "POST", {
                  name: String(data.get("name") ?? "").trim(),
                  visibility: data.get("visibility"),
                });
                window.location.assign(`/workspace/spaces/${w.id}`);
              } catch (err) {
                setFormError(errorText(err));
                setBusy(false);
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold">Новое пространство</DialogTitle>
              <DialogDescription className="text-sm text-muted">Вы станете администратором пространства.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="space-name">Название</Label>
                <Input id="space-name" name="name" required maxLength={100} className="w-full" />
              </div>
              <VisibilityField id="space-create-" />
            </div>
            {formError && (
              <p role="alert" className="mt-4 text-sm text-danger">
                {formError}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={() => setCreate(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Создаём…" : "Создать пространство"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
