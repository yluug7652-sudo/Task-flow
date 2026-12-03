"use client";
import Link from "next/link";
import { useState } from "react";
import { Building2, UsersRound, Layers3, MailPlus, Bell, Plus, LogOut } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Label,
} from "@/components/ui/primitives";
import {
  errorText,
  formatDate,
  orgPath,
  roleLabels,
  switchContext,
  teamRequest,
  type OrganizationOverview,
} from "@/lib/team-client";
import { ConfirmDialog, ErrorNotice, TeamHeader } from "./common";

const permissionText: [string, string][] = [
  ["organization.manage", "Изменять настройки организации"],
  ["members.invite", "Приглашать участников"],
  ["members.manage", "Менять роли, деактивировать и удалять участников ниже своей роли"],
  ["ownership.transfer", "Передавать владение организацией"],
  ["workspace.create", "Создавать рабочие пространства"],
  ["content.write", "Работать с задачами и проектами по правам проекта"],
  ["audit.read", "Просматривать журнал аудита"],
];
type Notification = { id: string; title: string; createdAt: string; readAt: string | null };

export function CreateOrganization({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <>
      <Button variant={compact ? "secondary" : "default"} onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden="true" />
        Создать организацию
      </Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
              setBusy(true);
              setError("");
              try {
                const org = await teamRequest<{ id: string }>("/organizations", "POST", { name });
                await switchContext({ organizationId: org.id }, "/workspace");
              } catch (err) {
                setError(errorText(err));
                setBusy(false);
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold">Новая организация</DialogTitle>
              <DialogDescription className="text-sm text-muted">
                Вы станете владельцем. Участников можно пригласить после создания.
              </DialogDescription>
            </DialogHeader>
            <Label htmlFor="org-name">Название</Label>
            <Input id="org-name" name="name" required maxLength={100} className="mt-2 w-full" />
            {error && (
              <p role="alert" className="mt-4 text-sm text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Создаём…" : "Создать организацию"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function NoOrganization() {
  return (
    <div className="space-y-8">
      <header>
        <p className="mb-3 text-xs text-primary">Команда</p>
        <h1 className="text-3xl font-semibold tracking-tight">У вас пока нет организации</h1>
      </header>
      <Card className="p-6">
        <EmptyState
          icon={Building2}
          title="Нет доступных организаций"
          description="Создайте организацию или примите приглашение, которое пришло на ваш email."
        >
          <div className="flex flex-wrap justify-center gap-3">
            <CreateOrganization />
            <Button variant="secondary" asChild>
              <Link prefetch={false} href="/invitations">
                Мои приглашения
              </Link>
            </Button>
          </div>
        </EmptyState>
      </Card>
    </div>
  );
}

export function TeamOverview({
  overview,
  notifications,
  notificationsError,
}: {
  overview: OrganizationOverview;
  notifications: Notification[];
  notificationsError: boolean;
}) {
  const [leave, setLeave] = useState(false);
  const stats = [
    { label: "Активных участников", value: overview.counts.members, icon: UsersRound, href: "/workspace/members" },
    { label: "Доступных пространств", value: overview.counts.workspaces, icon: Layers3, href: "/workspace/spaces" },
    { label: "Ожидают ответа", value: overview.counts.pendingInvitations, icon: MailPlus, href: "/workspace/invitations" },
  ].filter((s) => s.value !== null);
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title={overview.name}
        description="Организация — общее пространство команды. Доступ к приватным пространствам и проектам выдаётся отдельно и проверяется сервером."
      />
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone="primary">Ваша роль: {roleLabels[overview.role]}</Badge>
        <span className="text-xs text-subtle">Создана {formatDate(overview.createdAt)}</span>
        <span className="ml-auto flex flex-wrap gap-3">
          <CreateOrganization compact />
          <Button variant="ghost" onClick={() => setLeave(true)}>
            <LogOut size={16} aria-hidden="true" />
            Покинуть организацию
          </Button>
        </span>
      </div>
      <section aria-labelledby="team-stats" className="grid gap-4 sm:grid-cols-3">
        <h2 id="team-stats" className="sr-only">
          Сводка
        </h2>
        {stats.map((s) => (
          <Link
            prefetch={false}
            key={s.label}
            href={s.href}
            className="state rounded-xl bg-surface p-5 hover:bg-raised"
          >
            <s.icon size={18} className="text-primary" aria-hidden="true" />
            <p className="mt-4 text-3xl font-semibold">{s.value}</p>
            <p className="mt-1 text-sm text-muted">{s.label}</p>
          </Link>
        ))}
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="team-permissions" className="rounded-xl bg-surface p-6">
          <h2 id="team-permissions" className="text-lg font-semibold">
            Что вам доступно
          </h2>
          <p className="mt-1 text-xs text-subtle">Права вычисляет сервер; скрытая кнопка не является защитой.</p>
          <ul className="mt-4 space-y-2 text-sm">
            {permissionText.map(([key, text]) => (
              <li key={key} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className={overview.permissions.includes(key) ? "mt-1.5 size-2 rounded-full bg-success" : "mt-1.5 size-2 rounded-full bg-raised"}
                />
                <span className={overview.permissions.includes(key) ? "" : "text-subtle line-through"}>
                  {text}
                  <span className="sr-only">
                    {overview.permissions.includes(key) ? " — доступно" : " — недоступно"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="team-notifications" className="rounded-xl bg-surface p-6">
          <h2 id="team-notifications" className="flex items-center gap-2 text-lg font-semibold">
            <Bell size={18} aria-hidden="true" />
            Последние уведомления
          </h2>
          <p className="mt-1 text-xs text-subtle">Пять последних уведомлений для вас.</p>
          <div className="mt-1 text-sm">
            <Link prefetch={false} href="/notifications" className="font-medium text-primary underline underline-offset-4">
              Открыть центр уведомлений
            </Link>
          </div>
          {notificationsError ? (
            <div className="mt-4">
              <ErrorNotice message="Не удалось загрузить уведомления." />
            </div>
          ) : notifications.length ? (
            <ul className="mt-4 divide-y divide-border text-sm">
              {notifications.map((n) => (
                <li key={n.id} className="py-3">
                  <p>{n.title}</p>
                  <p className="text-xs text-subtle">{formatDate(n.createdAt)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">Пока нет уведомлений.</p>
          )}
        </section>
      </div>
      <ConfirmDialog
        open={leave}
        onOpenChange={setLeave}
        danger
        title="Покинуть организацию?"
        description="Доступ ко всем пространствам и проектам этой организации прекратится сразу. Вернуться можно только по новому приглашению. Единственный владелец должен сначала передать владение."
        confirmLabel="Покинуть"
        onConfirm={async () => {
          await teamRequest(orgPath(overview.id, "/leave"), "POST", { confirm: true });
          // The stale preference cookie is ignored server-side (no longer in the verified membership list).
          window.location.assign("/workspace");
        }}
      />
    </div>
  );
}
