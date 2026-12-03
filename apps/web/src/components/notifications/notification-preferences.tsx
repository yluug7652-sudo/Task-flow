"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button, Input, Label, Switch } from "@/components/ui/primitives";
import { ErrorNotice } from "@/components/team/common";
import { errorText, teamRequest } from "@/lib/team-client";
import type { NotificationPreferences } from "@/lib/notification-client";
import { eventReminderLeadOptions, taskReminderLeadOptions } from "@taskflow/shared";

const categories = [
  ["COMMENT", "Комментарии", "Новые комментарии к задачам, которые вы создали."],
  ["REMINDER", "Напоминания", "Дедлайны ваших задач и начало ваших событий."],
  ["INVITATION", "Приглашения", "Ответы на отправленные вами приглашения."],
  ["SYSTEM", "Команда и доступ", "Изменение роли, восстановление доступа, передача владения. В приложении отключить нельзя."],
] as const;
const lead = (m: number) => (m >= 1440 ? `За ${m / 1440} дн.` : m >= 60 ? `За ${m / 60} ч` : `За ${m} мин`);
function zones(current: string) {
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    return all.includes(current) ? all : [current, ...all];
  } catch {
    return [current];
  }
}

export function NotificationPreferencesForm({ initial, initialError }: { initial: NotificationPreferences | null; initialError: string }) {
  const [prefs, setPrefs] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(initialError);
  const [status, setStatus] = useState("");
  const zoneList = useMemo(() => zones(initial?.timeZone ?? "UTC"), [initial?.timeZone]);
  if (!prefs)
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-semibold tracking-tight">Настройки уведомлений</h1>
        <ErrorNotice message={error || "Не удалось загрузить настройки."} />
      </div>
    );
  const update = (change: (p: NotificationPreferences) => NotificationPreferences) => {
    setStatus("");
    setPrefs((p) => (p ? change(structuredClone(p)) : p));
  };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!prefs) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      setPrefs(await teamRequest<NotificationPreferences>("/notification-preferences", "PATCH", prefs));
      setStatus("Настройки сохранены");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="space-y-8" onSubmit={save} aria-describedby="prefs-intro">
      <header>
        <p className="mb-3 text-xs text-primary">
          <Link prefetch={false} href="/notifications" className="underline underline-offset-4">
            Уведомления
          </Link>{" "}
          / Настройки
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Настройки уведомлений</h1>
        <p id="prefs-intro" className="mt-3 max-w-2xl text-sm text-muted">
          Настройки личные и действуют во всех ваших организациях. Письма отправляет фоновый обработчик через
          почтовый транспорт сервера; в локальной среде разработки они не уходят во внешнюю почту.
        </p>
      </header>
      <section aria-labelledby="prefs-channels" className="rounded-xl bg-surface p-6">
        <h2 id="prefs-channels" className="text-lg font-semibold">
          Каналы
        </h2>
        <div className="mt-4 space-y-2">
          {(
            [
              ["inAppEnabled", "В приложении", "Колокольчик и центр уведомлений."],
              ["emailEnabled", "По email", "Не более 20 писем в час; при превышении — только в приложении."],
            ] as const
          ).map(([key, title, hint]) => (
            <div key={key} className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor={"pref-" + key} className="text-sm font-medium">
                  {title}
                </Label>
                <p className="text-xs text-subtle">{hint}</p>
              </div>
              <Switch id={"pref-" + key} checked={prefs[key]} onCheckedChange={(v) => update((p) => ({ ...p, [key]: v }))} />
            </div>
          ))}
        </div>
      </section>
      <section aria-labelledby="prefs-categories" className="rounded-xl bg-surface p-6">
        <h2 id="prefs-categories" className="text-lg font-semibold">
          Что присылать
        </h2>
        <div className="mt-4 divide-y divide-border">
          {categories.map(([kind, title, hint]) => (
            <fieldset key={kind} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-6">
              <legend className="sr-only">{title}</legend>
              <div>
                <p className="text-sm font-medium">{title}</p>
                <p className="text-xs text-subtle">{hint}</p>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id={`pref-${kind}-inapp`}
                  checked={prefs.categories[kind].inApp}
                  disabled={kind === "SYSTEM" || !prefs.inAppEnabled}
                  onCheckedChange={(v) => update((p) => ({ ...p, categories: { ...p.categories, [kind]: { ...p.categories[kind], inApp: v } } }))}
                />
                <Label htmlFor={`pref-${kind}-inapp`} className="text-sm">
                  <span className="sr-only">{title}: </span>В приложении
                </Label>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id={`pref-${kind}-email`}
                  checked={prefs.categories[kind].email}
                  disabled={!prefs.emailEnabled}
                  onCheckedChange={(v) => update((p) => ({ ...p, categories: { ...p.categories, [kind]: { ...p.categories[kind], email: v } } }))}
                />
                <Label htmlFor={`pref-${kind}-email`} className="text-sm">
                  <span className="sr-only">{title}: </span>Email
                </Label>
              </div>
            </fieldset>
          ))}
        </div>
      </section>
      <section aria-labelledby="prefs-reminders" className="rounded-xl bg-surface p-6">
        <h2 id="prefs-reminders" className="text-lg font-semibold">
          Напоминания и время
        </h2>
        <div className="mt-4 grid gap-5 md:grid-cols-2">
          <div className="flex items-center gap-3 md:col-span-2">
            <Switch
              id="pref-reminders"
              checked={prefs.reminders.enabled}
              onCheckedChange={(v) => update((p) => ({ ...p, reminders: { ...p.reminders, enabled: v } }))}
            />
            <Label htmlFor="pref-reminders" className="text-sm font-medium">
              Напоминать о дедлайнах и событиях
            </Label>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pref-task-lead">Дедлайн задачи</Label>
            <select
              id="pref-task-lead"
              className="control state w-full text-sm"
              value={prefs.reminders.taskLeadMinutes}
              disabled={!prefs.reminders.enabled}
              onChange={(e) => update((p) => ({ ...p, reminders: { ...p.reminders, taskLeadMinutes: Number(e.target.value) } }))}
            >
              {taskReminderLeadOptions.map((m) => (
                <option key={m} value={m}>
                  {lead(m)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pref-event-lead">Начало события</Label>
            <select
              id="pref-event-lead"
              className="control state w-full text-sm"
              value={prefs.reminders.eventLeadMinutes}
              disabled={!prefs.reminders.enabled}
              onChange={(e) => update((p) => ({ ...p, reminders: { ...p.reminders, eventLeadMinutes: Number(e.target.value) } }))}
            >
              {eventReminderLeadOptions.map((m) => (
                <option key={m} value={m}>
                  {lead(m)}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-subtle md:col-span-2">
            О событиях на весь день напоминаем в 09:00 по вашему часовому поясу (при выборе «за 1 дн.» — накануне).
          </p>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="pref-zone">Часовой пояс</Label>
            <select
              id="pref-zone"
              className="control state w-full text-sm"
              value={prefs.timeZone}
              onChange={(e) => update((p) => ({ ...p, timeZone: e.target.value }))}
            >
              {zoneList.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            <p className="text-xs text-subtle">Тот же пояс использует календарь.</p>
          </div>
          <div className="flex items-center gap-3 md:col-span-2">
            <Switch
              id="pref-quiet"
              checked={prefs.quietHours.enabled}
              onCheckedChange={(v) => update((p) => ({ ...p, quietHours: { ...p.quietHours, enabled: v } }))}
            />
            <Label htmlFor="pref-quiet" className="text-sm font-medium">
              Тихие часы для писем
            </Label>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pref-quiet-start">Начало</Label>
            <Input
              id="pref-quiet-start"
              type="time"
              required
              value={prefs.quietHours.start}
              disabled={!prefs.quietHours.enabled}
              onChange={(e) => update((p) => ({ ...p, quietHours: { ...p.quietHours, start: e.target.value } }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pref-quiet-end">Окончание</Label>
            <Input
              id="pref-quiet-end"
              type="time"
              required
              value={prefs.quietHours.end}
              disabled={!prefs.quietHours.enabled}
              onChange={(e) => update((p) => ({ ...p, quietHours: { ...p.quietHours, end: e.target.value } }))}
            />
          </div>
          <p className="text-xs text-subtle md:col-span-2">
            В тихие часы письма откладываются до их окончания; в приложении уведомления появляются сразу.
          </p>
        </div>
      </section>
      {error && <ErrorNotice message={error} />}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={saving}>
          {saving ? "Сохраняем…" : "Сохранить настройки"}
        </Button>
        <p role="status" className="text-sm text-success">
          {status}
        </p>
      </div>
    </form>
  );
}
