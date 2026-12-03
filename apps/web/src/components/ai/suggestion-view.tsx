"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, Flag, ListPlus, ShieldAlert, Sparkles, SquarePlus, XCircle } from "lucide-react";
import { Badge, Button, Checkbox, Input } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/team/common";
import { errorText } from "@/lib/team-client";
import { cn } from "@/lib/utils";
import {
  aiApi,
  formatRange,
  priorityLabels,
  type AiAction,
  type AiSuggestionItem,
  type ApplyResult,
} from "@/lib/ai-client";

const typeIcons = { CREATE_TASK: SquarePlus, CREATE_SUBTASK: ListPlus, UPDATE_PRIORITY: Flag, SCHEDULE_BLOCK: CalendarClock } as const;
const editable = (a: AiAction) => a.type !== "UPDATE_PRIORITY";
function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10,
    m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}
export function changeSummary(actions: AiAction[]) {
  const count = (t: AiAction["type"]) => actions.filter((a) => a.type === t).length;
  const parts = [
    [count("CREATE_TASK"), "создать задач"],
    [count("CREATE_SUBTASK"), "добавить подзадач"],
    [count("UPDATE_PRIORITY"), "изменить приоритет задач"],
    [count("SCHEDULE_BLOCK"), "создать событий в календаре"],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${label}: ${n}`)
    .join("; ");
}
function ActionMeta({ action, timeZone }: { action: AiAction; timeZone: string }) {
  if (action.type === "CREATE_TASK")
    return (
      <>
        {priorityLabels[action.priority]}
        {action.dueAt ? " · срок " + new Date(action.dueAt).toLocaleString("ru-RU", { timeZone, dateStyle: "medium", timeStyle: "short" }) : " · без срока"}
        {action.projectId ? " · в проекте" : " · личная задача"}
      </>
    );
  if (action.type === "CREATE_SUBTASK")
    return <>Подзадача{action.estimateMinutes ? ` · ≈ ${action.estimateMinutes} мин` : ""}</>;
  if (action.type === "UPDATE_PRIORITY")
    return (
      <>
        {priorityLabels[action.from]} → <span className="text-foreground">{priorityLabels[action.to]}</span>
        {action.reasons.length ? " · " + action.reasons.join("; ") : ""}
      </>
    );
  return <>{formatRange(action.startsAt, action.endsAt, timeZone)}</>;
}

/**
 * One AI result. Nothing is changed until the user selects actions and confirms in a dialog; the
 * server re-checks permissions and versions and applies all selected actions atomically.
 */
export function SuggestionView({
  organizationId,
  suggestion,
  timeZone,
  onChange,
}: {
  organizationId: string;
  suggestion: AiSuggestionItem;
  timeZone: string;
  onChange?: (s: AiSuggestionItem) => void;
}) {
  const [item, setItem] = useState(suggestion);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(suggestion.actions.map((a) => a.id)));
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = item.status === "PENDING" && !item.expired;
  const chosen = useMemo(() => item.actions.filter((a) => selected.has(a.id)), [item.actions, selected]);
  const invalidTitle = chosen.some((a) => editable(a) && titles[a.id] !== undefined && !titles[a.id]!.trim());
  async function apply() {
    const r = await aiApi.apply(
      organizationId,
      item.id,
      chosen.map((a) => {
        const t = titles[a.id]?.trim();
        return editable(a) && t && t !== a.title ? { id: a.id, title: t } : { id: a.id };
      }),
    );
    setResult(r);
    const next = { ...item, status: "APPLIED" as const, appliedAt: r.appliedAt, appliedActionIds: r.results.map((x) => x.actionId) };
    setItem(next);
    onChange?.(next);
  }
  async function dismiss() {
    setBusy(true);
    setError("");
    try {
      const next = await aiApi.dismiss(organizationId, item.id);
      setItem(next);
      onChange?.(next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const links = result
    ? [
        result.results.some((r) => r.resourceType === "Task") && { href: "/tasks", label: "Открыть задачи" },
        result.results.some((r) => r.resourceType === "CalendarEvent") && { href: "/calendar", label: "Открыть календарь" },
      ].filter((x): x is { href: string; label: string } => !!x)
    : [];
  return (
    <section aria-label={"Предложение: " + item.summary} className="space-y-5 rounded-xl bg-surface p-5 sm:p-6" data-testid="ai-suggestion">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-semibold">{item.summary}</h3>
          <p className="mt-1 text-xs text-subtle">
            {new Date(item.createdAt).toLocaleString("ru-RU", { timeZone, dateStyle: "medium", timeStyle: "short" })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={item.source === "MODEL" ? "primary" : "neutral"}>
            {item.source === "MODEL" ? "Модель" + (item.model ? " · " + item.model : "") : "Расчёт по правилам"}
          </Badge>
          {item.status === "APPLIED" && <Badge tone="success">Применено</Badge>}
          {item.status === "DISMISSED" && <Badge tone="neutral">Отклонено</Badge>}
          {item.expired && <Badge tone="warning">Срок истёк</Badge>}
          {pending && item.actions.length > 0 && <Badge tone="warning">Нужно подтверждение</Badge>}
        </div>
      </header>
      {item.injectionSignals > 0 && (
        <div className="flex gap-3 rounded-lg bg-warning-tint p-4 text-sm text-warning" role="note">
          <ShieldAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>
            В ваших данных найдены фрагменты, похожие на команды для ИИ ({item.injectionSignals}). Они обработаны как обычный текст и не
            выполнялись. Проверьте предложение особенно внимательно.
          </p>
        </div>
      )}
      {item.answer && (
        <div className="space-y-3">
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="ai-answer">
            {item.answer.text}
          </p>
          {item.answer.references.length > 0 && (
            <div>
              <p className="text-xs text-muted">Опирается на задачи:</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {item.answer.references.map((r) => (
                  <li key={r.taskId} className="rounded-sm bg-raised px-2 py-1 text-xs">
                    {r.title}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {item.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          {item.notes.map((n, i) => (
            <li key={i} className="break-words">
              {n}
            </li>
          ))}
        </ul>
      )}
      {item.actions.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Предлагаемые изменения</legend>
          <ul className="divide-y divide-border rounded-lg bg-sidebar">
            {item.actions.map((a) => {
              const Icon = typeIcons[a.type];
              const checked = selected.has(a.id);
              const applied = item.appliedActionIds.includes(a.id);
              const label = a.type === "UPDATE_PRIORITY" ? a.taskTitle : a.title;
              return (
                <li key={a.id} className="flex items-start gap-2 px-3 py-2">
                  {pending ? (
                    <Checkbox
                      checked={checked}
                      aria-label={"Выбрать: " + label}
                      onCheckedChange={(v) =>
                        setSelected((old) => {
                          const next = new Set(old);
                          if (v === true) next.add(a.id);
                          else next.delete(a.id);
                          return next;
                        })
                      }
                    />
                  ) : (
                    <span className="inline-flex min-h-11 min-w-11 items-center justify-center" aria-hidden="true">
                      {applied ? <CheckCircle2 size={18} className="text-success" /> : <XCircle size={18} className="text-subtle" />}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 py-1.5">
                    <div className="flex items-start gap-2">
                      <Icon size={16} aria-hidden="true" className="mt-1 shrink-0 text-primary" />
                      {pending && editable(a) && checked ? (
                        <Input
                          value={titles[a.id] ?? a.title}
                          maxLength={300}
                          aria-label={"Название: " + a.title}
                          onChange={(e) => setTitles((t) => ({ ...t, [a.id]: e.target.value }))}
                          className="min-h-9 w-full"
                        />
                      ) : (
                        <p className={cn("break-words text-sm", !pending && !applied && "text-muted")}>{label}</p>
                      )}
                    </div>
                    <p className="mt-1 pl-6 text-xs text-muted">
                      <ActionMeta action={a} timeZone={timeZone} />
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-success-tint p-4 text-sm text-success">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span className="flex-1">Применено изменений: {result.results.length}.</span>
          {links.map((l) => (
            <Link key={l.href} prefetch={false} href={l.href} className="state rounded-sm px-2 py-1 font-semibold underline underline-offset-4">
              {l.label}
            </Link>
          ))}
        </div>
      )}
      {pending && (
        <div className="flex flex-wrap items-center gap-3">
          {item.actions.length > 0 && (
            <Button disabled={!chosen.length || invalidTitle || busy} onClick={() => setConfirm(true)}>
              <Sparkles size={16} aria-hidden="true" />
              Применить выбранное ({chosen.length})
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => void dismiss()}>
            {item.actions.length ? "Отклонить" : "Скрыть"}
          </Button>
          <p className="text-xs text-subtle">ИИ может ошибаться. Ничего не изменится без вашего подтверждения.</p>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Применить предложение?"
        description={`Будет выполнено от вашего имени: ${changeSummary(chosen)}. Все изменения проходят обычную проверку прав и применяются вместе — либо все, либо ни одного.`}
        confirmLabel={`Применить ${chosen.length} ${plural(chosen.length, "изменение", "изменения", "изменений")}`}
        onConfirm={apply}
      >
        <ul className="mt-4 max-h-60 space-y-1 overflow-y-auto text-sm">
          {chosen.map((a) => (
            <li key={a.id} className="break-words">
              • {a.type === "UPDATE_PRIORITY" ? `${a.taskTitle}: ${priorityLabels[a.to]}` : (titles[a.id]?.trim() || a.title)}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </section>
  );
}
