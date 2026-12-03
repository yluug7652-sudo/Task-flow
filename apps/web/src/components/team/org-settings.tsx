"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Input, Label } from "@/components/ui/primitives";
import { errorText, orgPath, teamRequest, type OrganizationOverview } from "@/lib/team-client";
import { ErrorNotice, TeamHeader } from "./common";

export function OrganizationSettings({ overview: initial }: { overview: OrganizationOverview }) {
  const [overview, setOverview] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const manage = overview.permissions.includes("organization.manage");
  return (
    <div className="space-y-8">
      <TeamHeader
        overview={overview}
        title="Настройки организации"
        description="Базовые настройки команды. Изменения записываются в журнал аудита."
      />
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {error && <ErrorNotice message={error} />}
      <section aria-labelledby="org-general" className="rounded-xl bg-surface p-6">
        <h2 id="org-general" className="text-lg font-semibold">
          Основное
        </h2>
        <form
          className="mt-4 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
            setBusy(true);
            setError("");
            setMessage("");
            try {
              setOverview(
                await teamRequest<OrganizationOverview>(orgPath(overview.id), "PATCH", {
                  version: overview.version,
                  name,
                }),
              );
              setMessage("Название сохранено. Обновите страницу, чтобы увидеть его в переключателе.");
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="org-settings-name" className="block">Название организации</Label>
            <Input
              id="org-settings-name"
              name="name"
              key={overview.version}
              defaultValue={overview.name}
              required
              maxLength={100}
              disabled={!manage}
              className="w-full max-w-md"
            />
          </div>
          {manage ? (
            <Button type="submit" disabled={busy}>
              {busy ? "Сохраняем…" : "Сохранить"}
            </Button>
          ) : (
            <p className="text-sm text-muted">Изменять настройки могут владелец и администраторы.</p>
          )}
        </form>
      </section>
      <section aria-labelledby="org-access" className="rounded-xl bg-surface p-6">
        <h2 id="org-access" className="text-lg font-semibold">
          Доступ и приглашения
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Приглашать могут владелец и администраторы; администратор приглашает только участников и гостей.</li>
          <li>Ссылка приглашения действует 7 дней (настраивается на сервере) и принимается один раз.</li>
          <li>Отдельных настроек политики приглашений в текущей модели данных нет.</li>
        </ul>
      </section>
      <section aria-labelledby="org-danger" className="rounded-xl bg-surface p-6">
        <h2 id="org-danger" className="text-lg font-semibold">
          Опасные действия
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Передача владения выполняется из списка участников с подтверждением названия организации.
          Удаление организации не реализовано: для него нужен отдельный безопасный сценарий с проверкой зависимостей и сроков хранения данных.
        </p>
        {overview.permissions.includes("ownership.transfer") && (
          <Button variant="secondary" className="mt-4" asChild>
            <Link prefetch={false} href="/workspace/members">
              Перейти к передаче владения
            </Link>
          </Button>
        )}
      </section>
    </div>
  );
}
