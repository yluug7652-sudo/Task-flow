"use client";
import { useRef, useState } from "react";
import { ScrollText } from "lucide-react";
import { Button, EmptyState, Label } from "@/components/ui/primitives";
import { errorText, formatDate, orgPath, teamRequest, type OrganizationOverview, type Page } from "@/lib/team-client";
import { ErrorNotice, TeamHeader } from "./common";

export type AuditItem = {
  id: string;
  action: string;
  resourceType: string;
  createdAt: string;
  actor: { displayName: string } | null;
  metadata: Record<string, unknown>;
};
export const auditLabels: Record<string, string> = {
  "organization.created": "Организация создана",
  "organization.settings_updated": "Настройки организации изменены",
  "invitation.created": "Приглашение создано",
  "invitation.resent": "Приглашение отправлено повторно",
  "invitation.revoked": "Приглашение отозвано",
  "invitation.accepted": "Приглашение принято",
  "invitation.declined": "Приглашение отклонено",
  "invitation.expired": "Приглашение истекло",
  "member.role_changed": "Роль участника изменена",
  "member.deactivated": "Участник деактивирован",
  "member.reactivated": "Доступ участника восстановлен",
  "member.removed": "Участник удалён",
  "member.left": "Участник покинул организацию",
  "ownership.transferred": "Владение передано",
  "workspace.created": "Пространство создано",
  "workspace.updated": "Пространство изменено",
  "workspace.archived": "Пространство архивировано",
  "workspace.unarchived": "Пространство возвращено из архива",
  "workspace.member_added": "Участник добавлен в пространство",
  "workspace.member_role_changed": "Роль в пространстве изменена",
  "workspace.member_removed": "Участник удалён из пространства",
  "outbox.retried": "Повторная доставка запущена вручную",
};
export function AuditLog({ overview, initial, initialError }: { overview: OrganizationOverview; initial: Page<AuditItem>; initialError: string }) {
  const [result, setResult] = useState(initial),
    [error, setError] = useState(initialError),
    [loading, setLoading] = useState(false),
    [action, setAction] = useState("");
  const generation = useRef(0);
  async function load(append = false, filter = action) {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filter) params.set("action", filter);
      if (append && result.pageInfo.nextCursor) params.set("cursor", result.pageInfo.nextCursor);
      const next = await teamRequest<Page<AuditItem>>(orgPath(overview.id, "/audit?" + params));
      if (version === generation.current) setResult((old) => (append ? { ...next, data: [...old.data, ...next.data] } : next));
    } catch (e) {
      if (version === generation.current) setError(errorText(e));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }
  return (
    <div className="space-y-8">
      <TeamHeader overview={overview} title="Журнал аудита" description="Неизменяемая история действий в организации. Записи нельзя изменить или удалить; секреты и email в журнал не пишутся." />
      <div>
        <Label htmlFor="audit-action" className="sr-only">
          Тип событий
        </Label>
        <select
          id="audit-action"
          className="control state text-sm"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            void load(false, e.target.value);
          }}
        >
          <option value="">Все события</option>
          <option value="invitation.">Приглашения</option>
          <option value="member.">Участники</option>
          <option value="ownership.">Владение</option>
          <option value="workspace.">Пространства</option>
          <option value="organization.">Организация</option>
          <option value="project.">Проекты</option>
        </select>
      </div>
      {error && <ErrorNotice message={error} retry={() => void load(false)} />}
      {!result.data.length && !error ? (
        <EmptyState icon={ScrollText} title="Событий нет" description="Для выбранного фильтра записей пока нет." />
      ) : (
        <ol className="divide-y divide-border rounded-xl bg-surface" aria-label="События журнала">
          {result.data.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="min-w-0">
                <p className="font-medium">{auditLabels[a.action] ?? a.action}</p>
                <p className="text-xs text-muted">
                  {a.actor ? a.actor.displayName : "Система / приглашённый"} · {a.resourceType}
                </p>
              </div>
              <time className="text-xs text-subtle" dateTime={a.createdAt}>
                {formatDate(a.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
      {result.pageInfo.hasMore && (
        <Button variant="secondary" disabled={loading} onClick={() => void load(true)}>
          Показать ещё
        </Button>
      )}
    </div>
  );
}
