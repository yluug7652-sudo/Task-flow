"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Badge, Switch } from "@/components/ui/primitives";
import { ConfirmDialog, ErrorNotice } from "@/components/team/common";
import { aiApi, featureLabels, type AiFeature, type AiStatus, type AiUsageReport } from "@/lib/ai-client";

const statusLabels: Record<string, string> = { SUCCEEDED: "Успешно", FAILED: "Ошибка", PENDING: "В процессе" };
export function AiSettings({
  organizationId,
  organizationName,
  initialStatus,
  initialUsage,
  initialError,
}: {
  organizationId: string;
  organizationName: string;
  initialStatus: AiStatus | null;
  initialUsage: AiUsageReport | null;
  initialError: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState("");
  if (!status) return <ErrorNotice message={initialError || "Не удалось загрузить настройки ИИ."} />;
  const usage = initialUsage;
  return (
    <div className="space-y-8">
      <header>
        <Link prefetch={false} href="/ai" className="state mb-4 inline-flex min-h-11 items-center gap-2 rounded-sm text-sm text-muted hover:text-foreground">
          <ArrowLeft size={16} aria-hidden="true" />К AI-ассистенту
        </Link>
        <p className="mb-3 text-xs text-primary">Настройки / {organizationName}</p>
        <h1 className="text-3xl font-semibold tracking-tight">Настройки ИИ</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted">
          Управление ИИ-функциями организации, лимиты тарифа и расход. Содержимое запросов не сохраняется в отчётах.
        </p>
      </header>
      <section aria-labelledby="ai-switch" className="flex flex-col gap-4 rounded-xl bg-surface p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="ai-switch" className="text-lg font-semibold">
            ИИ-функции в организации
          </h2>
          <p className="mt-1 text-sm text-muted">
            {status.canManage
              ? "Если выключить, участники не смогут формировать и применять предложения ИИ."
              : "Менять настройку могут владелец и администраторы."}
          </p>
          <p role="status" className="mt-2 text-sm text-success">
            {message}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm" id="ai-switch-state">
            {status.enabled ? "Включены" : "Выключены"}
          </span>
          <Switch
            checked={status.enabled}
            disabled={!status.canManage}
            aria-labelledby="ai-switch"
            aria-describedby="ai-switch-state"
            onCheckedChange={() => setConfirm(true)}
          />
        </div>
      </section>
      <section aria-labelledby="ai-limits" className="rounded-xl bg-surface p-6">
        <h2 id="ai-limits" className="text-lg font-semibold">
          Лимиты тарифа {status.plan}
        </h2>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-raised p-4">
            <dt className="text-xs text-muted">Запросов к модели в месяц</dt>
            <dd className="mt-1 text-lg font-semibold">
              {status.usage.monthRequests} / {status.limits.monthlyRequests}
            </dd>
          </div>
          <div className="rounded-lg bg-raised p-4">
            <dt className="text-xs text-muted">Токенов в месяц</dt>
            <dd className="mt-1 text-lg font-semibold">
              {status.usage.monthTokens.toLocaleString("ru-RU")} / {status.limits.monthlyTokens.toLocaleString("ru-RU")}
            </dd>
          </div>
          <div className="rounded-lg bg-raised p-4">
            <dt className="text-xs text-muted">На участника в день</dt>
            <dd className="mt-1 text-lg font-semibold">{status.limits.memberDailyRequests}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-muted">Функции на правилах (план дня, приоритеты, расписание, метрики) не расходуют лимит модели.</p>
      </section>
      {usage && (
        <section aria-labelledby="ai-usage" className="rounded-xl bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="ai-usage" className="text-lg font-semibold">
              Использование с {new Date(usage.since).toLocaleDateString("ru-RU")}
            </h2>
            <Badge tone="neutral">
              Расход ${usage.spentUsd.toFixed(4)}
              {usage.budgetUsd > 0 ? ` из $${usage.budgetUsd}` : ""}
            </Badge>
          </div>
          {!usage.rows.length ? (
            <p className="mt-4 text-sm text-muted">В этом месяце ИИ-функциями ещё не пользовались.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <caption className="sr-only">Использование ИИ по функциям</caption>
                <thead className="text-xs text-muted">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-medium">Функция</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Источник</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Статус</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Запросы</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Токены</th>
                    <th scope="col" className="py-2 text-right font-medium">Стоимость</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {usage.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-4">{featureLabels[r.feature as AiFeature] ?? r.feature}</td>
                      <td className="py-2 pr-4">{r.source === "MODEL" ? "Модель" : "Правила"}</td>
                      <td className="py-2 pr-4">{statusLabels[r.status] ?? r.status}</td>
                      <td className="py-2 pr-4 text-right">{r.requests}</td>
                      <td className="py-2 pr-4 text-right">{(r.inputTokens + r.outputTokens).toLocaleString("ru-RU")}</td>
                      <td className="py-2 text-right">${r.costUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={status.enabled ? "Выключить ИИ-функции?" : "Включить ИИ-функции?"}
        description={
          status.enabled
            ? "Участники организации не смогут формировать и применять предложения ИИ. Уже созданные задачи и события не изменятся."
            : "Участники смогут пользоваться ИИ в пределах лимитов тарифа. Любые изменения по-прежнему требуют подтверждения."
        }
        confirmLabel={status.enabled ? "Выключить" : "Включить"}
        danger={status.enabled}
        onConfirm={async () => {
          // Errors (e.g. version conflict) are shown inside the dialog by ConfirmDialog.
          const next = await aiApi.settings(organizationId, !status.enabled, status.organizationVersion);
          setStatus(next);
          setMessage(next.enabled ? "ИИ-функции включены" : "ИИ-функции выключены");
        }}
      />
    </div>
  );
}
