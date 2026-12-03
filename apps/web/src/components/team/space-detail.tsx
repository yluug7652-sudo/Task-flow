"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Badge, Button, EmptyState, Input, Label } from "@/components/ui/primitives";
import {
  errorText,
  formatDate,
  orgPath,
  roleLabels,
  teamRequest,
  workspaceRoleLabels,
  type OrganizationOverview,
  type Page,
  type TeamWorkspace,
} from "@/lib/team-client";
import { ConfirmDialog, ErrorNotice } from "./common";
import { VisibilityField } from "./spaces";

type SpaceMember = {
  memberId: string;
  displayName: string;
  email?: string;
  organizationRole: string;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  addedAt: string;
  isSelf: boolean;
  allowedRoles: ("ADMIN" | "MEMBER" | "VIEWER")[];
};
type Candidate = Omit<SpaceMember, "role" | "addedAt" | "isSelf">;

export function SpaceDetail({
  overview,
  initial,
  initialMembers,
  initialError,
}: {
  overview: OrganizationOverview;
  initial: TeamWorkspace;
  initialMembers: Page<SpaceMember> | null;
  initialError: string;
}) {
  const org = overview.id;
  const base = orgPath(org, "/workspaces/" + initial.id);
  const [space, setSpace] = useState(initial),
    [members, setMembers] = useState(initialMembers),
    [error, setError] = useState(initialError),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState<null | { kind: "archive" | "unarchive" } | { kind: "remove"; member: SpaceMember }>(null),
    [query, setQuery] = useState(""),
    [candidates, setCandidates] = useState<Candidate[] | null>(null),
    [addRole, setAddRole] = useState<Record<string, string>>({});
  const manage = space.canManage && !space.archivedAt;
  async function refresh() {
    try {
      const [s, m] = await Promise.all([
        teamRequest<TeamWorkspace>(base),
        overview.permissions.includes("members.read") ? teamRequest<Page<SpaceMember>>(base + "/members?limit=50") : Promise.resolve(null),
      ]);
      setSpace(s);
      setMembers(m);
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function act(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      setMessage(done);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-8">
      <header className="space-y-4">
        <Link prefetch={false} href="/workspace/spaces" className="state inline-flex min-h-11 items-center gap-2 rounded-sm text-sm text-muted hover:text-foreground">
          <ArrowLeft size={16} aria-hidden="true" />
          Все пространства
        </Link>
        <p className="text-xs text-primary">Команда / {overview.name} / Пространство</p>
        <h1 className="text-3xl font-semibold tracking-tight">{space.name}</h1>
        <div className="flex flex-wrap gap-2">
          <Badge tone={space.visibility === "PRIVATE" ? "neutral" : "primary"}>
            {space.visibility === "PRIVATE" ? "Приватное" : "Вся организация"}
          </Badge>
          {space.role && <Badge>Ваша роль: {workspaceRoleLabels[space.role]}</Badge>}
          {space.archivedAt && <Badge tone="warning">В архиве с {formatDate(space.archivedAt)}</Badge>}
        </div>
      </header>
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {error && <ErrorNotice message={error} />}
      <section aria-labelledby="space-settings" className="rounded-xl bg-surface p-6">
        <h2 id="space-settings" className="text-lg font-semibold">
          Настройки пространства
        </h2>
        {space.canManage ? (
          <>
            <form
              className="mt-4 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                void act(
                  () =>
                    teamRequest(base, "PATCH", {
                      version: space.version,
                      name: String(data.get("name") ?? "").trim(),
                      visibility: data.get("visibility"),
                    }),
                  "Настройки сохранены",
                );
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="space-edit-name" className="block">Название</Label>
                <Input id="space-edit-name" name="name" defaultValue={space.name} key={space.version} required maxLength={100} className="w-full max-w-md" disabled={!manage} />
              </div>
              <div className="max-w-md" key={"v" + space.version}>
                <VisibilityField id="space-edit-" defaultValue={space.visibility} />
              </div>
              <Button type="submit" disabled={busy || !manage}>
                Сохранить
              </Button>
            </form>
            <div className="mt-6 border-t border-border pt-6">
              <h3 className="font-semibold">{space.archivedAt ? "Вернуть из архива" : "Архивировать"}</h3>
              <p className="mt-1 max-w-xl text-sm text-muted">
                {space.archivedAt
                  ? "Проекты пространства снова станут доступны для изменений."
                  : "Пространство и его проекты станут доступны только для чтения и пропадут из переключателя. Данные не удаляются."}
              </p>
              <Button className="mt-3" variant={space.archivedAt ? "secondary" : "danger"} disabled={busy} onClick={() => setConfirm({ kind: space.archivedAt ? "unarchive" : "archive" })}>
                {space.archivedAt ? "Вернуть из архива" : "Архивировать пространство"}
              </Button>
            </div>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">
            Изменять настройки могут администраторы пространства и администраторы организации.
          </p>
        )}
      </section>
      <section aria-labelledby="space-members" className="rounded-xl bg-surface p-6">
        <h2 id="space-members" className="text-lg font-semibold">
          Участники пространства
        </h2>
        <p className="mt-1 text-sm text-muted">
          Членство в пространстве не даёт автоматических прав на приватные проекты; удаление отзывает и членство в его проектах.
        </p>
        {members === null ? (
          <p className="mt-4 text-sm text-muted">Список участников недоступен для вашей роли.</p>
        ) : members.data.length ? (
          <ul className="mt-4 divide-y divide-border" aria-label="Участники пространства">
            {members.data.map((m) => (
              <li key={m.memberId} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate font-medium">
                    {m.displayName}
                    {m.isSelf && <span className="text-subtle"> (вы)</span>}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {m.email ? m.email + " · " : ""}
                    {roleLabels[m.organizationRole]} в организации
                  </p>
                </div>
                {manage ? (
                  <>
                    <Label htmlFor={"ws-role-" + m.memberId} className="sr-only">
                      Роль {m.displayName} в пространстве
                    </Label>
                    <select
                      id={"ws-role-" + m.memberId}
                      className="control state text-sm"
                      value={m.role}
                      disabled={busy}
                      onChange={(e) =>
                        void act(() => teamRequest(base + "/members/" + m.memberId, "PATCH", { role: e.target.value }), "Роль в пространстве изменена")
                      }
                    >
                      {m.allowedRoles.map((r) => (
                        <option key={r} value={r}>
                          {workspaceRoleLabels[r]}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <Badge>{workspaceRoleLabels[m.role]}</Badge>
                )}
                {(manage || (m.isSelf && !space.archivedAt)) && (
                  <Button variant="danger" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "remove", member: m })}>
                    {m.isSelf ? "Выйти" : "Удалить"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact title="Нет явных участников" description="Добавьте участников организации ниже." />
        )}
        {manage && (
          <div className="mt-6 border-t border-border pt-6">
            <h3 className="font-semibold">Добавить участника организации</h3>
            <form
              className="mt-3 flex flex-wrap gap-3"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const params = new URLSearchParams();
                  if (query.trim()) params.set("q", query.trim());
                  setCandidates((await teamRequest<{ data: Candidate[] }>(base + "/candidates?" + params)).data);
                } catch (err) {
                  setError(errorText(err));
                }
              }}
            >
              <div className="relative min-w-0 flex-1 basis-56">
                <Search size={18} aria-hidden="true" className="absolute left-3 top-3.5 text-subtle" />
                <Label htmlFor="candidate-query" className="sr-only">
                  Найти участника организации
                </Label>
                <Input id="candidate-query" className="task-search-input w-full" placeholder="Имя или email" value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <Button type="submit" variant="secondary">
                Найти
              </Button>
            </form>
            {candidates && (
              candidates.length ? (
                <ul className="mt-3 divide-y divide-border" aria-label="Кандидаты">
                  {candidates.map((c) => (
                    <li key={c.memberId} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="truncate font-medium">{c.displayName}</p>
                        <p className="truncate text-xs text-muted">{c.email}</p>
                      </div>
                      <Label htmlFor={"add-role-" + c.memberId} className="sr-only">
                        Роль для {c.displayName}
                      </Label>
                      <select
                        id={"add-role-" + c.memberId}
                        className="control state text-sm"
                        value={addRole[c.memberId] ?? c.allowedRoles.at(-1)}
                        onChange={(e) => setAddRole({ ...addRole, [c.memberId]: e.target.value })}
                      >
                        {c.allowedRoles.map((r) => (
                          <option key={r} value={r}>
                            {workspaceRoleLabels[r]}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await teamRequest(base + "/members", "POST", {
                              memberId: c.memberId,
                              role: addRole[c.memberId] ?? c.allowedRoles.at(-1),
                            });
                            setCandidates((list) => list?.filter((x) => x.memberId !== c.memberId) ?? null);
                          }, `${c.displayName} добавлен(а) в пространство`)
                        }
                      >
                        Добавить {c.displayName}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-muted">Подходящих активных участников вне пространства нет.</p>
              )
            )}
          </div>
        )}
      </section>
      {confirm && (
        <ConfirmDialog
          open
          onOpenChange={(v) => !v && setConfirm(null)}
          danger={confirm.kind !== "unarchive"}
          title={
            confirm.kind === "remove"
              ? confirm.member.isSelf
                ? "Выйти из пространства?"
                : `Удалить ${confirm.member.displayName} из пространства?`
              : confirm.kind === "archive"
                ? "Архивировать пространство?"
                : "Вернуть пространство из архива?"
          }
          description={
            confirm.kind === "remove"
              ? "Доступ к приватному пространству и членство в его проектах прекратятся сразу."
              : confirm.kind === "archive"
                ? "Все проекты пространства станут только для чтения. Это можно отменить."
                : "Проекты снова можно будет изменять."
          }
          confirmLabel={confirm.kind === "remove" ? (confirm.member.isSelf ? "Выйти" : "Удалить") : confirm.kind === "archive" ? "Архивировать" : "Вернуть"}
          onConfirm={async () => {
            if (confirm.kind === "remove") {
              await teamRequest(base + "/members/" + confirm.member.memberId, "DELETE", {});
              if (confirm.member.isSelf) {
                window.location.assign("/workspace/spaces");
                return;
              }
              setMessage("Участник удалён из пространства");
            } else {
              await teamRequest(base + "/" + confirm.kind, "POST", { version: space.version });
              setMessage(confirm.kind === "archive" ? "Пространство архивировано" : "Пространство возвращено из архива");
            }
            await refresh();
          }}
        />
      )}
    </div>
  );
}
