"use client";
import { useRef, useState } from "react";
import { MailPlus } from "lucide-react";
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
  formatDate,
  orgPath,
  roleLabels,
  schemas,
  statusLabels,
  teamRequest,
  type OrganizationOverview,
  type Page,
  type TeamInvitation,
} from "@/lib/team-client";
import { ConfirmDialog, ErrorNotice, TeamHeader } from "./common";

type Delivery = { invitation: TeamInvitation; delivery: { queued: boolean; transport: "smtp" | "file" } };
const tone = (s: string) =>
  (s === "PENDING" ? "primary" : s === "ACCEPTED" ? "success" : s === "EXPIRED" ? "warning" : "neutral") as
    | "primary"
    | "success"
    | "warning"
    | "neutral";
function deliveryText(d: Delivery["delivery"]) {
  return d.transport === "file"
    ? "Приглашение сохранено, письмо поставлено в очередь. Режим разработки: фоновый обработчик запишет его в локальный файловый транспорт, во внешнюю почту оно не уходит."
    : "Приглашение сохранено, письмо поставлено в очередь отправки через SMTP-провайдера.";
}

export function TeamInvitations({
  overview,
  initial,
  initialError,
}: {
  overview: OrganizationOverview;
  initial: Page<TeamInvitation>;
  initialError: string;
}) {
  const org = overview.id;
  const roles = overview.assignableRoles ?? [];
  const [result, setResult] = useState(initial),
    [error, setError] = useState(initialError),
    [loading, setLoading] = useState(false),
    [status, setStatus] = useState("PENDING"),
    [invite, setInvite] = useState(false),
    [busy, setBusy] = useState(false),
    [formError, setFormError] = useState(""),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState<{ kind: "resend" | "revoke"; item: TeamInvitation } | null>(null);
  const generation = useRef(0);
  async function load(append = false, filter = status) {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filter) params.set("status", filter);
      if (append && result.pageInfo.nextCursor) params.set("cursor", result.pageInfo.nextCursor);
      const next = await teamRequest<Page<TeamInvitation>>(orgPath(org, "/invitations?" + params));
      if (version === generation.current)
        setResult((old) => (append ? { ...next, data: [...old.data, ...next.data] } : next));
    } catch (e) {
      if (version === generation.current) setError(errorText(e));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title="Приглашения"
        description="Приглашение действует ограниченное время и принимается один раз — только в аккаунте с тем же подтверждённым email."
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Label htmlFor="invitation-status" className="sr-only">
            Статус приглашений
          </Label>
          <select
            id="invitation-status"
            className="control state text-sm"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              void load(false, e.target.value);
            }}
          >
            <option value="PENDING">Ожидают ответа</option>
            <option value="ACCEPTED">Принятые</option>
            <option value="EXPIRED">Истёкшие</option>
            <option value="REVOKED">Отозванные</option>
            <option value="DECLINED">Отклонённые</option>
            <option value="">Все</option>
          </select>
        </div>
        <Button
          onClick={() => {
            setFormError("");
            setInvite(true);
          }}
          disabled={!roles.length}
        >
          <MailPlus size={16} aria-hidden="true" />
          Пригласить участника
        </Button>
      </div>
      {message && (
        <p role="status" className="rounded-lg bg-surface p-4 text-sm">
          {message}
        </p>
      )}
      {error && <ErrorNotice message={error} retry={() => void load(false)} />}
      {loading && !result.data.length ? (
        <div className="space-y-3" aria-label="Загрузка приглашений">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : !result.data.length && !error ? (
        <EmptyState
          icon={MailPlus}
          title="Приглашений нет"
          description="В этом статусе пока нет приглашений. Пригласите коллегу по email."
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl bg-surface" aria-label="Список приглашений">
          {result.data.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate font-medium">{i.email}</p>
                <p className="text-xs text-muted">
                  Пригласил(а) {i.invitedBy} · {formatDate(i.createdAt)}
                </p>
                <p className="text-xs text-subtle">
                  {i.status === "PENDING" ? `Действует до ${formatDate(i.expiresAt)}` : `Срок: ${formatDate(i.expiresAt)}`}
                  {i.deliveryStatus === "FAILED" && " · письмо не отправлено"}
                  {i.deliveryStatus === "PENDING" && i.status === "PENDING" && " · письмо в очереди"}
                  {i.sendCount > 1 && ` · отправок: ${i.sendCount}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge>{roleLabels[i.role]}</Badge>
                <Badge tone={tone(i.status)}>{statusLabels[i.status]}</Badge>
              </div>
              {i.canManage && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setPending({ kind: "resend", item: i })}>
                    Отправить снова
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => setPending({ kind: "revoke", item: i })}>
                    Отозвать
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {result.pageInfo.hasMore && (
        <Button variant="secondary" disabled={loading} onClick={() => void load(true)}>
          Показать ещё
        </Button>
      )}
      <Dialog open={invite} onOpenChange={(v) => !busy && setInvite(v)}>
        <DialogContent>
          <form
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const parsed = schemas.invitationCreateSchema.safeParse({
                email: String(data.get("email") ?? ""),
                role: String(data.get("role") ?? ""),
              });
              if (!parsed.success) {
                setFormError("Укажите корректный email и роль.");
                return;
              }
              setBusy(true);
              setFormError("");
              try {
                const created = await teamRequest<Delivery>(orgPath(org, "/invitations"), "POST", parsed.data);
                setMessage(deliveryText(created.delivery));
                setInvite(false);
                setStatus("PENDING");
                await load(false, "PENDING");
              } catch (err) {
                setFormError(errorText(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold">Пригласить участника</DialogTitle>
              <DialogDescription className="text-sm text-muted">
                Письмо содержит только название организации, ваше имя, роль и срок действия ссылки.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="invite-email">Email</Label>
                <Input id="invite-email" name="email" type="email" required maxLength={254} autoComplete="off" className="w-full" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invite-role">Роль</Label>
                <select id="invite-role" name="role" className="control state w-full text-sm" defaultValue={roles.includes("MEMBER") ? "MEMBER" : roles[0]}>
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {roleLabels[r]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {formError && (
              <p role="alert" className="mt-4 text-sm text-danger">
                {formError}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={() => setInvite(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Отправляем…" : "Отправить приглашение"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {pending && (
        <ConfirmDialog
          open
          onOpenChange={(v) => !v && setPending(null)}
          danger={pending.kind === "revoke"}
          title={pending.kind === "revoke" ? `Отозвать приглашение для ${pending.item.email}?` : `Отправить приглашение ещё раз?`}
          description={
            pending.kind === "revoke"
              ? "Ссылка перестанет работать сразу. Адресат получит короткое уведомление об отзыве."
              : "Будет создана новая ссылка с новым сроком действия, старая перестанет работать. Не чаще раза в минуту и трёх раз в час."
          }
          confirmLabel={pending.kind === "revoke" ? "Отозвать" : "Отправить снова"}
          onConfirm={async () => {
            if (pending.kind === "revoke") {
              await teamRequest(orgPath(org, `/invitations/${pending.item.id}/revoke`), "POST", {});
              setMessage("Приглашение отозвано.");
            } else {
              const r = await teamRequest<Delivery>(orgPath(org, `/invitations/${pending.item.id}/resend`), "POST", {});
              setMessage(deliveryText(r.delivery));
            }
            await load(false);
          }}
        />
      )}
    </div>
  );
}
