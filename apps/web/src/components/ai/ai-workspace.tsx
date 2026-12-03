"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { BarChart3, Bot, CalendarRange, Gauge, ListTree, Settings2, Sparkles, Sun, Wand2 } from "lucide-react";
import { Badge, Button, EmptyState, Input, Label, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui/primitives";
import { ErrorNotice } from "@/components/team/common";
import { errorText } from "@/lib/team-client";
import {
  aiApi,
  browserTimeZone,
  featureLabels,
  localToday,
  type AiFeature,
  type AiInsights,
  type AiOptions,
  type AiStatus,
  type AiSuggestionItem,
} from "@/lib/ai-client";
import { SuggestionView } from "./suggestion-view";

type Kind = "breakdown" | "parse" | "priorities" | "schedule" | "daily-plan" | "assistant";
const tabs: { value: string; feature: AiFeature; icon: typeof Sun }[] = [
  { value: "daily", feature: "DAILY_PLANNING", icon: Sun },
  { value: "text", feature: "NATURAL_LANGUAGE_INPUT", icon: Wand2 },
  { value: "breakdown", feature: "TASK_BREAKDOWN", icon: ListTree },
  { value: "priorities", feature: "PRIORITY_ASSISTANT", icon: Gauge },
  { value: "schedule", feature: "SMART_SCHEDULING", icon: CalendarRange },
  { value: "assistant", feature: "PROJECT_ASSISTANT", icon: Bot },
  { value: "insights", feature: "PRODUCTIVITY_INSIGHTS", icon: BarChart3 },
];
const field = "control w-full text-sm";
const noSubscribe = () => () => undefined;

function useRun(organizationId: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AiSuggestionItem | null>(null);
  async function run(kind: Kind, body: unknown) {
    setBusy(true);
    setError("");
    try {
      setResult(await aiApi.generate(organizationId, kind, body));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, result, run, setResult };
}
function Result({ state, organizationId, timeZone }: { state: ReturnType<typeof useRun>; organizationId: string; timeZone: string }) {
  return (
    <div className="mt-6 space-y-4" aria-live="polite" aria-busy={state.busy}>
      {state.busy && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Sparkles size={16} aria-hidden="true" className="animate-pulse text-primary motion-reduce:animate-none" />
          Готовим предложение…
        </p>
      )}
      {state.error && <ErrorNotice message={state.error} />}
      {state.result && !state.busy && (
        <SuggestionView
          key={state.result.id}
          organizationId={organizationId}
          suggestion={state.result}
          timeZone={timeZone}
          onChange={state.setResult}
        />
      )}
    </div>
  );
}
function Unavailable({ status, feature }: { status: AiStatus; feature: AiFeature }) {
  if (status.features[feature].available) return null;
  return (
    <div role="note" className="mb-5 rounded-lg bg-raised p-4 text-sm text-muted">
      {!status.enabled
        ? "ИИ-функции отключены администратором организации."
        : "Для этой функции нужна подключённая языковая модель. Администратор сервера задаёт её в переменных окружения API (AI_PROVIDER и др.)."}
    </div>
  );
}
function Workday({ start, end, onStart, onEnd, idPrefix }: { start: string; end: string; onStart: (v: string) => void; onEnd: (v: string) => void; idPrefix: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-2">
        <Label htmlFor={idPrefix + "-start"}>Начало дня</Label>
        <Input id={idPrefix + "-start"} type="time" value={start} onChange={(e) => onStart(e.target.value)} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor={idPrefix + "-end"}>Конец дня</Label>
        <Input id={idPrefix + "-end"} type="time" value={end} onChange={(e) => onEnd(e.target.value)} required />
      </div>
    </div>
  );
}

export function AiWorkspace({
  organizationId,
  organizationName,
  initialStatus,
  initialOptions,
  defaultWorkspaceId,
  initialError,
}: {
  organizationId: string;
  organizationName: string;
  initialStatus: AiStatus | null;
  initialOptions: AiOptions | null;
  defaultWorkspaceId: string | null;
  initialError: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [options, setOptions] = useState(initialOptions);
  const [loadError, setLoadError] = useState(initialError);
  // Browser time zone / local date are client-only values (server render falls back safely).
  const timeZone = useSyncExternalStore(noSubscribe, browserTimeZone, () => "UTC");
  const today = useSyncExternalStore(noSubscribe, () => localToday(browserTimeZone()), () => "");
  const [pickedDate, setDate] = useState<string | null>(null);
  const date = pickedDate ?? today;
  async function reload() {
    setLoadError("");
    try {
      const [s, o] = await Promise.all([aiApi.status(organizationId), aiApi.options(organizationId)]);
      setStatus(s);
      setOptions(o);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }
  const daily = useRun(organizationId),
    text = useRun(organizationId),
    breakdown = useRun(organizationId),
    priorities = useRun(organizationId),
    schedule = useRun(organizationId),
    assistant = useRun(organizationId);
  const [workspaceId, setWorkspaceId] = useState(defaultWorkspaceId ?? initialOptions?.workspaces[0]?.id ?? "");
  const [start, setStart] = useState("09:00"),
    [end, setEnd] = useState("18:00");
  const [days, setDays] = useState(3);
  const [taskText, setTaskText] = useState("");
  const [textProject, setTextProject] = useState("");
  const [taskId, setTaskId] = useState("");
  const [guidance, setGuidance] = useState("");
  const [priorityProject, setPriorityProject] = useState("");
  const [scheduleProject, setScheduleProject] = useState("");
  const [assistantProject, setAssistantProject] = useState("");
  const [question, setQuestion] = useState("");
  const [insightDays, setInsightDays] = useState(30);
  const [insights, setInsights] = useState<AiInsights | null>(null);
  const [insightsError, setInsightsError] = useState("");
  const [insightsBusy, setInsightsBusy] = useState(false);
  const [summary, setSummary] = useState<AiSuggestionItem | null>(null);
  async function loadInsights(d = insightDays, withSummary = false) {
    setInsightsBusy(true);
    setInsightsError("");
    try {
      if (withSummary) {
        const r = await aiApi.insightsSummary(organizationId, d, timeZone);
        setInsights(r.insights);
        setSummary(r.suggestion);
      } else {
        setInsights(await aiApi.insights(organizationId, d, timeZone));
        setSummary(null);
      }
    } catch (e) {
      setInsightsError(errorText(e));
    } finally {
      setInsightsBusy(false);
    }
  }
  if (!status || !options)
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-semibold tracking-tight">AI-ассистент</h1>
        <ErrorNotice message={loadError || "Не удалось загрузить AI-ассистента."} retry={() => void reload()} />
      </div>
    );
  const writable = options.projects.filter((p) => p.canWrite);
  const guest = options.role === "GUEST";
  const workspacePicker = (id: string) => (
    <div className="space-y-2">
      <Label htmlFor={id}>Календарь пространства</Label>
      <select id={id} className={field} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} required>
        {!options.workspaces.length && <option value="">Нет доступных пространств</option>}
        {options.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </div>
  );
  const max = insights ? Math.max(1, ...insights.byDay.map((d) => d.completed)) : 1;
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 text-xs text-primary">AI-ассистент / {organizationName}</p>
          <h1 className="text-3xl font-semibold tracking-tight">AI-ассистент</h1>
          <p className="mt-3 max-w-2xl text-sm text-muted">
            Помогает спланировать день, разобрать задачу и навести порядок в приоритетах. Ассистент только предлагает — ничего не меняется
            без вашего подтверждения, и он видит только то, что доступно вам.
          </p>
        </div>
        <Link
          prefetch={false}
          href="/settings/ai"
          className="state inline-flex min-h-11 items-center gap-2 rounded-sm px-4 text-sm text-muted hover:bg-surface hover:text-foreground"
        >
          <Settings2 size={16} aria-hidden="true" />
          Настройки ИИ
        </Link>
      </header>
      <section aria-label="Состояние ИИ" className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg bg-surface p-4">
          <p className="text-xs text-muted">Языковая модель</p>
          <p className="mt-1 text-sm font-semibold" data-testid="ai-provider-state">
            {!status.enabled ? "Отключено в организации" : status.provider.configured ? "Подключена · " + status.provider.model : "Не подключена"}
          </p>
          {status.enabled && !status.provider.configured && (
            <p className="mt-1 text-xs text-muted">Работают функции на правилах: план дня, приоритеты, расписание, разбор текста.</p>
          )}
        </div>
        <div className="rounded-lg bg-surface p-4">
          <p className="text-xs text-muted">Запросы к модели в этом месяце</p>
          <p className="mt-1 text-sm font-semibold">
            {status.usage.monthRequests} из {status.limits.monthlyRequests}
          </p>
          <p className="mt-1 text-xs text-muted">Тариф {status.plan}; вы сегодня: {status.usage.memberTodayRequests} из {status.limits.memberDailyRequests}</p>
        </div>
        <div className="rounded-lg bg-surface p-4">
          <p className="text-xs text-muted">Часовой пояс расчётов</p>
          <p className="mt-1 text-sm font-semibold">{timeZone}</p>
          <p className="mt-1 text-xs text-muted">Время задач и событий показывается в нём.</p>
        </div>
      </section>
      {guest && (
        <div role="note" className="rounded-lg bg-raised p-4 text-sm text-muted">
          Гости могут смотреть инсайты и задавать вопросы ассистенту проекта. Изменения задач недоступны.
        </div>
      )}
      <Tabs defaultValue={guest ? "insights" : "daily"}>
        <TabsList aria-label="Функции ИИ" className="w-full">
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="inline-flex items-center gap-2">
              <t.icon size={16} aria-hidden="true" />
              {featureLabels[t.feature]}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="daily">
          <Unavailable status={status} feature="DAILY_PLANNING" />
          <form
            className="grid gap-4 rounded-xl bg-surface p-5 sm:p-6 lg:grid-cols-4 lg:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void daily.run("daily-plan", { date, timeZone, workspaceId, workday: { start, end } });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="daily-date">Дата</Label>
              <Input id="daily-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="lg:col-span-2">
              <Workday start={start} end={end} onStart={setStart} onEnd={setEnd} idPrefix="daily" />
            </div>
            {workspacePicker("daily-workspace")}
            <div className="lg:col-span-4 flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={daily.busy || guest || !workspaceId || !status.features.DAILY_PLANNING.available}>
                <Sun size={16} aria-hidden="true" />
                Составить план
              </Button>
              <p className="text-xs text-muted">Учитываем сроки, приоритеты, блокирующие связи и ваши события в календаре.</p>
            </div>
          </form>
          <Result state={daily} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="text">
          <Unavailable status={status} feature="NATURAL_LANGUAGE_INPUT" />
          <form
            className="space-y-4 rounded-xl bg-surface p-5 sm:p-6"
            onSubmit={(e) => {
              e.preventDefault();
              void text.run("parse", { text: taskText, timeZone, ...(textProject ? { projectId: textProject } : {}) });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="ai-text">Опишите задачу своими словами</Label>
              <Textarea
                id="ai-text"
                value={taskText}
                maxLength={1000}
                rows={3}
                placeholder="Например: позвонить подрядчику завтра в 11:00, срочно"
                onChange={(e) => setTaskText(e.target.value)}
                required
                minLength={3}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
              <div className="space-y-2">
                <Label htmlFor="ai-text-project">Куда добавить</Label>
                <select id="ai-text-project" className={field} value={textProject} onChange={(e) => setTextProject(e.target.value)}>
                  <option value="">Мои задачи (без проекта)</option>
                  {writable.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" disabled={text.busy || guest || taskText.trim().length < 3 || !status.features.NATURAL_LANGUAGE_INPUT.available}>
                <Wand2 size={16} aria-hidden="true" />
                Разобрать текст
              </Button>
            </div>
          </form>
          <Result state={text} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="breakdown">
          <Unavailable status={status} feature="TASK_BREAKDOWN" />
          {!options.tasks.length ? (
            <EmptyState compact icon={ListTree} title="Нет открытых задач" description="Создайте задачу — и ассистент предложит, как разбить её на шаги." />
          ) : (
            <form
              className="grid gap-4 rounded-xl bg-surface p-5 sm:p-6 lg:grid-cols-3 lg:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void breakdown.run("breakdown", { taskId, ...(guidance.trim() ? { guidance: guidance.trim() } : {}) });
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="ai-task">Задача</Label>
                <select id="ai-task" className={field} value={taskId} onChange={(e) => setTaskId(e.target.value)} required>
                  <option value="">Выберите задачу</option>
                  {options.tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                      {t.projectName ? " — " + t.projectName : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ai-guidance">Уточнение (необязательно)</Label>
                <Input id="ai-guidance" value={guidance} maxLength={500} onChange={(e) => setGuidance(e.target.value)} placeholder="Например: без этапа дизайна" />
              </div>
              <Button type="submit" disabled={breakdown.busy || guest || !taskId || !status.features.TASK_BREAKDOWN.available}>
                <ListTree size={16} aria-hidden="true" />
                Предложить подзадачи
              </Button>
            </form>
          )}
          <Result state={breakdown} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="priorities">
          <Unavailable status={status} feature="PRIORITY_ASSISTANT" />
          <form
            className="grid gap-4 rounded-xl bg-surface p-5 sm:p-6 sm:grid-cols-2 sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void priorities.run("priorities", priorityProject ? { projectId: priorityProject } : {});
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="ai-priority-scope">Что проверить</Label>
              <select id="ai-priority-scope" className={field} value={priorityProject} onChange={(e) => setPriorityProject(e.target.value)}>
                <option value="">Мои задачи</option>
                {writable.map((p) => (
                  <option key={p.id} value={p.id}>
                    Проект: {p.name}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" disabled={priorities.busy || guest || !status.features.PRIORITY_ASSISTANT.available}>
              <Gauge size={16} aria-hidden="true" />
              Предложить приоритеты
            </Button>
          </form>
          <Result state={priorities} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="schedule">
          <Unavailable status={status} feature="SMART_SCHEDULING" />
          <form
            className="grid gap-4 rounded-xl bg-surface p-5 sm:p-6 lg:grid-cols-4 lg:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void schedule.run("schedule", {
                date,
                days,
                timeZone,
                workspaceId,
                workday: { start, end },
                ...(scheduleProject ? { projectId: scheduleProject } : {}),
              });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="schedule-date">С даты</Label>
              <Input id="schedule-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="schedule-days">Дней</Label>
              <select id="schedule-days" className={field} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <Workday start={start} end={end} onStart={setStart} onEnd={setEnd} idPrefix="schedule" />
            </div>
            {workspacePicker("schedule-workspace")}
            <div className="space-y-2">
              <Label htmlFor="schedule-project">Задачи</Label>
              <select id="schedule-project" className={field} value={scheduleProject} onChange={(e) => setScheduleProject(e.target.value)}>
                <option value="">Мои задачи со сроком</option>
                {writable.map((p) => (
                  <option key={p.id} value={p.id}>
                    Проект: {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <Button type="submit" disabled={schedule.busy || guest || !workspaceId || !status.features.SMART_SCHEDULING.available}>
                <CalendarRange size={16} aria-hidden="true" />
                Подобрать время
              </Button>
            </div>
          </form>
          <Result state={schedule} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="assistant">
          <Unavailable status={status} feature="PROJECT_ASSISTANT" />
          {!options.projects.length ? (
            <EmptyState compact icon={Bot} title="Нет доступных проектов" description="Ассистент отвечает на вопросы по проектам, к которым у вас есть доступ." />
          ) : (
            <form
              className="space-y-4 rounded-xl bg-surface p-5 sm:p-6"
              onSubmit={(e) => {
                e.preventDefault();
                void assistant.run("assistant", { projectId: assistantProject, question });
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="assistant-project">Проект</Label>
                <select id="assistant-project" className={field} value={assistantProject} onChange={(e) => setAssistantProject(e.target.value)} required>
                  <option value="">Выберите проект</option>
                  {options.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="assistant-question">Вопрос</Label>
                <Textarea
                  id="assistant-question"
                  value={question}
                  rows={3}
                  maxLength={1000}
                  minLength={3}
                  placeholder="Например: что мешает закрыть проект в срок?"
                  onChange={(e) => setQuestion(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={assistant.busy || !assistantProject || question.trim().length < 3 || !status.features.PROJECT_ASSISTANT.available}>
                <Bot size={16} aria-hidden="true" />
                Спросить
              </Button>
            </form>
          )}
          <Result state={assistant} organizationId={organizationId} timeZone={timeZone} />
        </TabsContent>

        <TabsContent value="insights">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-5 sm:p-6">
            <div role="group" aria-label="Период" className="flex gap-1 rounded-md bg-sidebar p-1">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={insightDays === d}
                  onClick={() => {
                    setInsightDays(d);
                    void loadInsights(d);
                  }}
                  className={
                    "state min-h-11 rounded-sm px-4 text-sm " + (insightDays === d ? "bg-primary-tint text-primary" : "text-muted hover:text-foreground")
                  }
                >
                  {d} дней
                </button>
              ))}
            </div>
            <Button variant="secondary" disabled={insightsBusy} onClick={() => void loadInsights()}>
              <BarChart3 size={16} aria-hidden="true" />
              Показать метрики
            </Button>
            {status.features.PRODUCTIVITY_INSIGHTS.source !== "RULES" && (
              <Button disabled={insightsBusy || !status.enabled} onClick={() => void loadInsights(insightDays, true)}>
                <Sparkles size={16} aria-hidden="true" />
                Сформулировать выводы
              </Button>
            )}
          </div>
          <div className="mt-6 space-y-4" aria-live="polite" aria-busy={insightsBusy}>
            {insightsError && <ErrorNotice message={insightsError} retry={() => void loadInsights()} />}
            {insightsBusy && <p className="text-sm text-muted">Считаем…</p>}
            {!insights && !insightsBusy && !insightsError && (
              <EmptyState compact icon={BarChart3} title="Метрики по вашим задачам" description="Созданные и завершённые задачи, доля выполненных в срок и просрочки — только по вашим данным." />
            )}
            {insights && (
              <section aria-label="Метрики продуктивности" className="space-y-4" data-testid="ai-insights">
                <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  {[
                    ["Завершено", insights.completed],
                    ["Создано", insights.created],
                    ["В срок", insights.onTimeRate === null ? "—" : Math.round(insights.onTimeRate * 100) + "%"],
                    ["Просрочено сейчас", insights.overdueOpen],
                    ["Медиана цикла", insights.medianCycleHours === null ? "—" : insights.medianCycleHours + " ч"],
                  ].map(([k, v]) => (
                    <div key={k as string} className="rounded-lg bg-surface p-4">
                      <dt className="text-xs text-muted">{k}</dt>
                      <dd className="mt-1 text-xl font-semibold">{v}</dd>
                    </div>
                  ))}
                </dl>
                <figure className="rounded-xl bg-surface p-5">
                  <figcaption className="mb-3 text-sm font-semibold">Завершено по дням</figcaption>
                  <div className="flex h-28 items-end gap-px" aria-hidden="true">
                    {insights.byDay.map((d) => (
                      <div key={d.date} className="flex-1 rounded-t-sm bg-primary" style={{ height: `${(d.completed / max) * 100}%`, minHeight: d.completed ? 4 : 1, opacity: d.completed ? 1 : 0.25 }} title={`${d.date}: ${d.completed}`} />
                    ))}
                  </div>
                  <p className="sr-only">
                    {insights.byDay.filter((d) => d.completed).map((d) => `${d.date}: ${d.completed}`).join("; ") || "Завершённых задач за период нет"}
                  </p>
                </figure>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
                  {insights.observations.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
                {insights.truncated && <p className="text-xs text-muted">Учтены первые 5000 задач периода.</p>}
                {summary && <SuggestionView key={summary.id} organizationId={organizationId} suggestion={summary} timeZone={timeZone} onChange={setSummary} />}
              </section>
            )}
          </div>
        </TabsContent>
      </Tabs>
      {loadError && <ErrorNotice message={loadError} retry={() => void reload()} />}
      <p className="text-xs text-subtle">
        <Badge tone="neutral">Безопасность</Badge> Ассистент видит только доступные вам задачи и проекты, не получает вложения и не выполняет
        команды из текста задач. Ключи модели хранятся только на сервере.
      </p>
    </div>
  );
}
