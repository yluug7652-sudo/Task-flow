"use client";
import { useState } from "react";
import { Inbox, RotateCcw } from "lucide-react";
import { Button, EmptyState } from "@/components/ui/primitives";
import { errorText, formatDate, orgPath, teamRequest, type OrganizationOverview } from "@/lib/team-client";
import { ConfirmDialog, ErrorNotice, TeamHeader } from "./common";

export type DeliveryHealth = {
  queue: { pending: number; retrying: number; deadLettered: number; published24h: number };
  email24h: { sent: number; failed: number; skipped: number };
  reminders: { scheduled: number };
  deadLetters: { id: string; eventType: string; attempts: number; lastErrorCode: string | null; createdAt: string; deadLetteredAt: string }[];
  canRetry: boolean;
};
const eventLabels: Record<string, string> = {
  "invitation.created": "Письмо-приглашение",
  "invitation.resent": "Повторное приглашение",
  "invitation.revoked": "Уведомление об отзыве приглашения",
  "notification.created": "Уведомление",
};
export function DeliveryStatus({ overview, initial, initialError }: { overview: OrganizationOverview; initial: DeliveryHealth | null; initialError: string }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState(initialError);
  const [retry, setRetry] = useState<DeliveryHealth["deadLetters"][number] | null>(null);
  const [message, setMessage] = useState("");
  async function reload() {
    setError("");
    try {
      setData(await teamRequest<DeliveryHealth>(orgPath(overview.id, "/delivery")));
    } catch (e) {
      setError(errorText(e));
    }
  }
  const cards = data
    ? [
        ["В очереди", data.queue.pending, "Ожидают отправки, включая повторные попытки"],
        ["Повторные попытки", data.queue.retrying, "Временная ошибка, попытка будет повторена"],
        ["Ошибки доставки", data.queue.deadLettered, "Попытки исчерпаны, нужна ручная проверка"],
        ["Обработано за 24 ч", data.queue.published24h, "События, доставленные обработчиком"],
        ["Писем отправлено за 24 ч", data.email24h.sent, `Не отправлено: ${data.email24h.failed}, пропущено: ${data.email24h.skipped}`],
        ["Запланировано напоминаний", data.reminders.scheduled, "Дедлайны и события в ближайшие часы"],
      ]
    : [];
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title="Доставка"
        description="Фоновая отправка писем и уведомлений этой организации. Показаны только типы событий и коды ошибок — без адресов и содержания."
      />
      {error && <ErrorNotice message={error} retry={() => void reload()} />}
      {data && (
        <>
          <section aria-labelledby="delivery-stats" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <h2 id="delivery-stats" className="sr-only">
              Состояние очереди
            </h2>
            {cards.map(([label, value, hint]) => (
              <div key={label as string} className="rounded-xl bg-surface p-5">
                <p className="text-3xl font-semibold">{value}</p>
                <p className="mt-1 text-sm">{label}</p>
                <p className="mt-1 text-xs text-subtle">{hint}</p>
              </div>
            ))}
          </section>
          <section aria-labelledby="delivery-dead" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="delivery-dead" className="text-lg font-semibold">
                Ошибки доставки
              </h2>
              <p role="status" className="text-sm text-muted">
                {message}
              </p>
            </div>
            {!data.deadLetters.length ? (
              <EmptyState icon={Inbox} title="Ошибок нет" description="Все события доставлены или ещё в очереди." />
            ) : (
              <ul className="divide-y divide-border rounded-xl bg-surface">
                {data.deadLetters.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div className="min-w-0">
                      <p className="font-medium">{eventLabels[d.eventType] ?? d.eventType}</p>
                      <p className="text-xs text-muted">
                        Попыток: {d.attempts} · код: <code className="font-mono">{d.lastErrorCode ?? "—"}</code> · {formatDate(d.deadLetteredAt)}
                      </p>
                    </div>
                    {data.canRetry && (
                      <Button variant="secondary" onClick={() => setRetry(d)} aria-label={"Повторить доставку: " + (eventLabels[d.eventType] ?? d.eventType)}>
                        <RotateCcw size={16} aria-hidden="true" />
                        Повторить
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <ConfirmDialog
        open={!!retry}
        onOpenChange={(v) => !v && setRetry(null)}
        title="Повторить доставку?"
        description="Событие вернётся в очередь с обнулённым счётчиком попыток. Действие записывается в журнал аудита."
        confirmLabel="Повторить"
        onConfirm={async () => {
          if (!retry) return;
          await teamRequest(orgPath(overview.id, `/delivery/${retry.id}/retry`), "POST", {});
          setMessage("Событие возвращено в очередь");
          await reload();
        }}
      />
    </div>
  );
}
