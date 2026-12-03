# PHASE9 — TASKFLOW AI API

Все маршруты: `/organizations/:organizationId/ai/...` (через Next BFF: `/api/organizations/:id/ai/...`, таймаут BFF 40 с).
Граница HTTP общая с PHASE7/8 (`TeamHttp`): `Cache-Control: no-store`, `X-Request-ID`, точный `Origin` + CSRF для мутаций,
Redis-лимиты по IP и пользователю, единый конверт ошибок `{ error: { code, requestId, message, reason? } }`.
Сбои провайдера → `code: PROVIDER_UNAVAILABLE` и стабильный `reason`.

| Метод и путь | Кто | Назначение |
|---|---|---|
| `GET ai/status` | любой участник | включено ли ИИ, провайдер/модель, тариф, лимиты, свой расход за день, доступность функций (`MODEL`/`RULES`/`MODEL_WITH_RULES_FALLBACK`); бюджет — только OWNER/ADMIN |
| `PATCH ai/settings` `{enabled, version}` | OWNER/ADMIN | вкл/выкл ИИ в организации (оптимистичная версия организации, аудит `ai.settings.updated`) |
| `GET ai/usage` | OWNER/ADMIN | использование за календарный месяц (UTC) по функции/источнику/статусу: запросы, токены, стоимость. Без содержимого |
| `GET ai/options` | любой участник | списки для выбора: свои открытые задачи (≤50), доступные проекты (≤50, `canWrite`), видимые пространства (≤50) |
| `POST ai/daily-plan` `{date, timeZone, workspaceId, workday?}` | не GUEST | план дня по правилам → действия `SCHEDULE_BLOCK` |
| `POST ai/schedule` `{date, days 1..5, timeZone, workspaceId, workday?, projectId?}` | не GUEST | умное расписание задач со сроками → `SCHEDULE_BLOCK` |
| `POST ai/priorities` `{projectId?}` | не GUEST | предложения приоритетов по правилам → `UPDATE_PRIORITY` (только повышение) |
| `POST ai/parse` `{text, timeZone, projectId?}` | не GUEST | задача(и) из текста: модель, при её отсутствии/сбое/исчерпании лимита — правила → `CREATE_TASK` |
| `POST ai/breakdown` `{taskId, guidance?}` | не GUEST, право записи | разбивка задачи моделью → `CREATE_SUBTASK` |
| `POST ai/assistant` `{projectId, question}` | доступ к проекту | ответ модели по данным проекта + до 5 `CREATE_TASK` (только при праве записи) |
| `GET ai/insights?days=7|30|90&timeZone=` | любой участник | метрики своих задач (по правилам, без модели) |
| `POST ai/insights/summary` `{days, timeZone}` | любой участник | краткий вывод модели только по агрегатам (числам) |
| `GET ai/suggestions?status=&limit=` | автор | свои последние предложения (≤20) |
| `GET ai/suggestions/:id` | автор | одно предложение (`expired` вычисляется) |
| `POST ai/suggestions/:id/apply` `{actions:[{id, title?}]}` | автор | применить ВЫБРАННЫЕ действия атомарно |
| `POST ai/suggestions/:id/dismiss` | автор | отклонить |

Генерация (POST кроме apply/dismiss) возвращает `201` и `AiSuggestionItem` со `status: PENDING`, `requiresConfirmation: true`.
Ничего не меняется до `apply`.

## Типы действий (`aiActionSchema`, строгие; типа «удалить» нет)
`CREATE_TASK {title, description, priority, dueAt, projectId}` · `CREATE_SUBTASK {taskId, taskVersion, title, estimateMinutes}` ·
`UPDATE_PRIORITY {taskId, taskVersion, taskTitle, from, to, reasons}` · `SCHEDULE_BLOCK {taskId, taskVersion, title, startsAt, endsAt, timeZone, workspaceId, projectId}` (`taskVersion` — версия исходной задачи на момент генерации; `null` только у старых предложений).

## Apply
Одна транзакция с `FOR UPDATE` на предложении: только автор, только `PENDING` и не истёкшее (`AI_SUGGESTION_TTL_MINUTES`),
только действия из предложения (`UNKNOWN_ACTION`), новое название — только для создаваемых объектов (`TITLE_NOT_EDITABLE`).
Каждое действие идёт через существующий сервис (TasksService / ProjectsService / CalendarService) с теми же правами, версиями,
аудитом и outbox. Любая ошибка откатывает всё; конфликт версии → `409 AI_STALE`. Повтор → `409 AI_SUGGESTION_CLOSED`.

`SCHEDULE_BLOCK` с `taskId` (аудит-фикс 3): перед созданием события строка задачи блокируется `FOR SHARE` (до конца
транзакции её нельзя изменить/удалить параллельно), затем доступ проверяется через `TasksService.find` (те же права
workspace/project). `409 AI_STALE`, если задача удалена или недоступна, имеет статус `DONE`/`CANCELED`, её `version`
не равна `taskVersion` действия (или `taskVersion` отсутствует — старое предложение), либо задача перенесена в другой
проект. Проверки и создание событий — в одной транзакции: при отказе любого действия ничего не создаётся, предложение
остаётся `PENDING`, аудит не пишется.

## Причины ошибок (`reason`)
| HTTP | reason | Когда |
|---|---|---|
| 403 | `AI_DISABLED` | ИИ выключен в организации |
| 503 | `AI_NOT_CONFIGURED` | `AI_PROVIDER=none` для функций модели |
| 429 | `AI_QUOTA_EXCEEDED` / `AI_MEMBER_QUOTA_EXCEEDED` / `AI_BUDGET_EXCEEDED` | лимит тарифа в месяц / участника в день / бюджет организации |
| 429 | (code `RATE_LIMITED`) | `AI_USER_RATE_LIMIT` генераций в минуту (Redis), `Retry-After` |
| 504 | `AI_TIMEOUT` | истёк таймаут попыток / общий дедлайн |
| 503 | `AI_UNAVAILABLE` | 5xx/429/сеть после повторов или 4xx провайдера |
| 502 | `AI_INVALID_OUTPUT` | ответ модели не прошёл строгую схему (ничего не сохраняется) |
| 409 | `AI_STALE` / `AI_SUGGESTION_CLOSED` / `AI_SUGGESTION_EXPIRED` / `VERSION_CONFLICT` | см. выше |
| 400 | `PAST_DATE`, `UNKNOWN_ACTION`, `TITLE_NOT_EDITABLE`, `VALIDATION_ERROR` | ввод |

## Лимиты тарифов (`aiPlanLimits`, packages/shared/src/ai.ts)
FREE 30 запросов/60K токенов в месяц, 10 на участника в день; PRO 300/600K/40; TEAM 1500/3M/80; BUSINESS 6000/12M/200.
Тариф берётся из `Subscription` (ACTIVE/TRIALING), иначе FREE. Коммерческие тарифы — PHASE 11.
Учитываются только вызовы модели (`AIUsage.provider <> 'rules'`).

Резервирование (аудит-фикс 1): `reserve()` под advisory lock организации создаёт строку `PENDING`, в которой уже записан
ОЖИДАЕМЫЙ расход — оценка входных токенов реального промпта (UTF-8 байты / 3 + 16, завышенная оценка) + жёсткий потолок
вывода `AI_MAX_OUTPUT_TOKENS` и их стоимость. Все проверки (запросы/токены в месяц, дневной лимит участника, бюджет)
считают завершённый расход ПЛЮС резервы незавершённых запросов, поэтому параллельные запросы не могут превысить лимит:
запрос допускается, только если его собственная оценка ещё помещается. После ответа провайдера `finish()` заменяет оценку
фактическими токенами/стоимостью (SUCCEEDED) или фактическим расходом ошибки (FAILED, обычно 0) — резерв освобождается.
Бюджет учитывает и стоимость FAILED-вызовов. Резерв старше `AI_RESERVATION_TTL_SECONDS` (60–3600, по умолчанию 300;
минимум больше максимального общего дедлайна 35 с) перестаёт учитываться сразу и при следующем `reserve()` переводится
в `FAILED`/`RESERVATION_EXPIRED` с нулевым расходом; поздний ответ всё равно записывает фактический расход (идемпотентно).
Квоты и учёт — внутри `withOrganization` (FORCE RLS).
