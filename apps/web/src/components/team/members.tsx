"use client";
import { useRef, useState } from "react";
import { Search, UsersRound } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Skeleton,
} from "@/components/ui/primitives";
import {
  errorText,
  formatDate,
  orgPath,
  roleLabels,
  statusLabels,
  teamRequest,
  workspaceRoleLabels,
  type OrganizationOverview,
  type Page,
  type TeamMember,
} from "@/lib/team-client";
import { ConfirmDialog, ErrorNotice, TeamHeader } from "./common";

type Pending =
  | { kind: "role"; member: TeamMember }
  | { kind: "deactivate" | "reactivate" | "remove" | "transfer"; member: TeamMember }
  | null;
type Profile = {
  member: TeamMember;
  workspaces: { id: string; name: string; role: string; archivedAt: string | null }[];
  activity: { id: string; action: string; createdAt: string }[];
};
const actionLabels: Record<string, string> = {
  "member.role_changed": "Роль изменена",
  "member.deactivated": "Деактивирован",
  "member.reactivated": "Доступ восстановлен",
  "member.removed": "Удалён из организации",
  "member.left": "Покинул организацию",
};
const tone = (s: string) => (s === "ACTIVE" ? "success" : s === "SUSPENDED" ? "warning" : "neutral") as "success" | "warning" | "neutral";

export function TeamMembers({
  overview,
  initial,
  initialError,
}: {
  overview: OrganizationOverview;
  initial: Page<TeamMember>;
  initialError: string;
}) {
  const org = overview.id;
  const manager = overview.permissions.includes("members.read_email");
  const [result, setResult] = useState(initial),
    [error, setError] = useState(initialError),
    [loading, setLoading] = useState(false),
    [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [pending, setPending] = useState<Pending>(null),
    [role, setRole] = useState(""),
    [confirmName, setConfirmName] = useState(""),
    [profile, setProfile] = useState<Profile | null>(null),
    [profileError, setProfileError] = useState(""),
    [message, setMessage] = useState("");
  const generation = useRef(0);
  async function load(append = false, query = q, filter = status) {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (filter) params.set("status", filter);
      if (append && result.pageInfo.nextCursor) params.set("cursor", result.pageInfo.nextCursor);
      const next = await teamRequest<Page<TeamMember>>(orgPath(org, "/members?" + params));
      if (version === generation.current)
        setResult((old) => (append ? { ...next, data: [...old.data, ...next.data] } : next));
    } catch (e) {
      if (version === generation.current) setError(errorText(e));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }
  async function openProfile(member: TeamMember) {
    setProfile({ member, workspaces: [], activity: [] });
    setProfileError("");
    try {
      setProfile(await teamRequest<Profile>(orgPath(org, "/members/" + member.id)));
    } catch (e) {
      setProfileError(errorText(e));
    }
  }
  function ask(kind: NonNullable<Pending>["kind"], member: TeamMember) {
    setRole(member.actions.changeRole[0] ?? "");
    setConfirmName("");
    setMessage("");
    setPending({ kind, member } as Pending);
  }
  const p = pending;
  const dialog = p && {
    role: {
      title: `Изменить роль: ${p.member.displayName}`,
      description: "Права изменятся сразу для всех запросов участника. Роль выше вашей назначить нельзя.",
      label: "Изменить роль",
      danger: false,
      run: () => teamRequest(orgPath(org, "/members/" + p.member.id), "PATCH", { role }),
      done: "Роль изменена",
    },
    deactivate: {
      title: `Деактивировать ${p.member.displayName}?`,
      description: "Доступ к организации прекратится немедленно; членство в пространствах и проектах сохранится для восстановления.",
      label: "Деактивировать",
      danger: true,
      run: () => teamRequest(orgPath(org, `/members/${p.member.id}/deactivate`), "POST", { confirm: true }),
      done: "Участник деактивирован",
    },
    reactivate: {
      title: `Восстановить доступ ${p.member.displayName}?`,
      description: "Участник снова получит доступ с прежней ролью и членством.",
      label: "Восстановить",
      danger: false,
      run: () => teamRequest(orgPath(org, `/members/${p.member.id}/reactivate`), "POST", { confirm: true }),
      done: "Доступ восстановлен",
    },
    remove: {
      title: `Удалить ${p.member.displayName} из организации?`,
      description: "Доступ и членство во всех пространствах и проектах будут отозваны сразу. История задач и журнал аудита сохраняются.",
      label: "Удалить участника",
      danger: true,
      run: () => teamRequest(orgPath(org, "/members/" + p.member.id), "DELETE", { confirm: true }),
      done: "Участник удалён",
    },
    transfer: {
      title: `Передать владение: ${p.member.displayName}`,
      description: `Участник станет владельцем, а вы — администратором. Это критическое действие: введите название организации «${overview.name}» для подтверждения.`,
      label: "Передать владение",
      danger: true,
      run: () =>
        teamRequest(orgPath(org, "/ownership-transfer"), "POST", {
          targetMemberId: p.member.id,
          confirmName,
        }),
      done: "Владение передано",
    },
  }[p.kind];
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title="Участники"
        description={
          manager
            ? "Роли, статусы и доступ участников. Вы управляете только участниками ниже своей роли; владение меняется отдельной передачей."
            : "Активные участники организации. Email и статусы видят только администраторы."
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <form
          aria-label="Поиск участников"
          className="flex min-w-0 flex-1 basis-full gap-3 sm:basis-auto"
          onSubmit={(e) => {
            e.preventDefault();
            void load(false);
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Search size={18} aria-hidden="true" className="absolute left-3 top-3.5 text-subtle" />
            <Label htmlFor="member-query" className="sr-only">
              Поиск участников
            </Label>
            <Input
              id="member-query"
              className="task-search-input w-full"
              placeholder={manager ? "Имя или email" : "Имя"}
              maxLength={100}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={loading}>
            Найти
          </Button>
        </form>
        {manager && (
          <div>
            <Label htmlFor="member-status" className="sr-only">
              Статус
            </Label>
            <select
              id="member-status"
              className="control state text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                void load(false, q, e.target.value);
              }}
            >
              <option value="">Активные и деактивированные</option>
              <option value="ACTIVE">Активные</option>
              <option value="SUSPENDED">Деактивированные</option>
              <option value="REMOVED">Удалённые</option>
            </select>
          </div>
        )}
      </div>
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {error && <ErrorNotice message={error} retry={() => void load(false)} />}
      {loading && !result.data.length ? (
        <div className="space-y-3" aria-label="Загрузка участников">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : !result.data.length && !error ? (
        <EmptyState icon={UsersRound} title="Никого не найдено" description="Измените запрос или фильтр." />
      ) : (
        <ul className="divide-y divide-border rounded-xl bg-surface" aria-label="Список участников">
          {result.data.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1 basis-48">
                <button
                  type="button"
                  className="state truncate rounded-xs text-left font-medium hover:text-primary"
                  onClick={() => void openProfile(m)}
                  aria-label={`Профиль участника ${m.displayName}`}
                >
                  {m.displayName}
                  {m.isSelf && <span className="text-subtle"> (вы)</span>}
                </button>
                {m.email && <p className="truncate text-xs text-muted">{m.email}</p>}
                <p className="text-xs text-subtle">В организации с {formatDate(m.joinedAt)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={m.role === "OWNER" ? "primary" : "neutral"}>{roleLabels[m.role]}</Badge>
                {manager && <Badge tone={tone(m.status)}>{statusLabels[m.status]}</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                {m.actions.changeRole.length > 0 && (
                  <Button variant="secondary" size="sm" onClick={() => ask("role", m)}>
                    Роль
                  </Button>
                )}
                {m.actions.deactivate && (
                  <Button variant="ghost" size="sm" onClick={() => ask("deactivate", m)}>
                    Деактивировать
                  </Button>
                )}
                {m.actions.reactivate && (
                  <Button variant="secondary" size="sm" onClick={() => ask("reactivate", m)}>
                    Восстановить
                  </Button>
                )}
                {m.actions.remove && (
                  <Button variant="danger" size="sm" onClick={() => ask("remove", m)}>
                    Удалить
                  </Button>
                )}
                {m.actions.transferOwnership && (
                  <Button variant="ghost" size="sm" onClick={() => ask("transfer", m)}>
                    Передать владение
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {result.pageInfo.hasMore && (
        <Button variant="secondary" disabled={loading} onClick={() => void load(true)}>
          {loading ? "Загружаем…" : "Показать ещё"}
        </Button>
      )}
      {p && dialog && (
        <ConfirmDialog
          open
          onOpenChange={(v) => !v && setPending(null)}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.label}
          danger={dialog.danger}
          disabled={p.kind === "transfer" && confirmName !== overview.name}
          onConfirm={async () => {
            await dialog.run();
            setMessage(dialog.done);
            if (p.kind === "transfer") {
              window.location.reload();
              return;
            }
            await load(false);
          }}
        >
          {p.kind === "role" && (
            <div className="space-y-2">
              <Label htmlFor="member-role">Новая роль</Label>
              <select
                id="member-role"
                className="control state w-full text-sm"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {p.member.actions.changeRole.map((r) => (
                  <option key={r} value={r}>
                    {roleLabels[r]}
                  </option>
                ))}
              </select>
              {role === "GUEST" && (
                <p className="text-xs text-warning">Гость только читает разрешённые ресурсы; его роли в пространствах станут «Наблюдатель».</p>
              )}
            </div>
          )}
          {p.kind === "transfer" && (
            <div className="space-y-2">
              <Label htmlFor="transfer-confirm">Название организации</Label>
              <Input
                id="transfer-confirm"
                className="w-full"
                autoComplete="off"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
              />
            </div>
          )}
        </ConfirmDialog>
      )}
      <Sheet open={!!profile} onOpenChange={(v) => !v && setProfile(null)}>
        <SheetContent side="right" className="w-full max-w-md overflow-y-auto p-6">
          <SheetTitle className="text-xl font-semibold">{profile?.member.displayName}</SheetTitle>
          <SheetDescription className="mt-1 text-sm text-muted">
            {profile ? `${roleLabels[profile.member.role]} · с ${formatDate(profile.member.joinedAt)}` : ""}
          </SheetDescription>
          {profileError && (
            <div className="mt-4">
              <ErrorNotice message={profileError} />
            </div>
          )}
          {profile?.member.email && <p className="mt-4 text-sm">{profile.member.email}</p>}
          <h3 className="mt-6 text-sm font-semibold">Пространства (видимые вам)</h3>
          {profile?.workspaces.length ? (
            <ul className="mt-2 space-y-2 text-sm">
              {profile.workspaces.map((w) => (
                <li key={w.id} className="flex justify-between gap-3">
                  <span>{w.name}</span>
                  <span className="text-muted">{workspaceRoleLabels[w.role]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">Нет видимых вам пространств с явным членством.</p>
          )}
          {!!profile?.activity.length && (
            <>
              <h3 className="mt-6 text-sm font-semibold">История членства</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {profile.activity.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3">
                    <span>{actionLabels[a.action] ?? a.action}</span>
                    <span className="text-xs text-subtle">{formatDate(a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
