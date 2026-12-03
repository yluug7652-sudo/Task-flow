# PHASE9 — TASKFLOW AI: аудит и план

## Аудит (до изменений, ветка feat/phase9 от feat/phase8 `8f7c0c7`)
- git status чистый; baseline `docs/checks/phase9/baseline/` — install, db:status, shared build, typecheck, lint,
  unit, integration (112), build — все exit 0.
- `apps/api/src/modules/ai`: заглушки — `AiModule` без контроллеров, интерфейс `AiProvider.suggest(): unknown`.
- `packages/shared/src/resources.ts`: `aiFeatureSchema` (7 функций), черновые `aiSuggestionRequest/ResponseSchema`
  (`requiresConfirmation: true`) — сохранены для совместимости.
- Prisma: таблица `AIUsage` уже есть (provider/model/feature/requestId/status/tokens/costUsd, FORCE RLS, CHECK ≥0);
  `Subscription.plan` (FREE/PRO/TEAM/BUSINESS) — источник тарифа; `Task.assigneeId` есть в схеме, но API задач его
  не выставляет → уведомления ASSIGNMENT остаются отложенными (PHASE9 исполнителей не добавляет).
- Web: `/ai` — `ModulePage` «Появится в фазе 9»; BFF allowlist без `ai`; таймаут BFF 15 с.
- Переиспользуемо: `TenantDatabaseService.withOrganization`, `projectScope/accessProject`, `TasksService.find/create/mutate`,
  `ProjectsService.dispatch` (создание задачи в проекте), `CalendarService.list/create`, `TeamHttp`, `AuthLimiter`,
  `ConfirmDialog/ErrorNotice`, примитивы UI, helpers integration PHASE8.

## План
1. Shared `ai.ts`: контракты запросов/действий/ответов модели (strict), лимиты тарифов, движки на правилах
   (приоритеты, окна рабочего дня DST-aware, свободные интервалы, размещение задач, разбор текста RU/EN, метрики),
   нормализация текста и детектор инъекций.
2. Миграция `20261205090000_taskflow_ai`: `AiSuggestion` (+RLS), `Organization.aiEnabled`, `AIUsage.latencyMs/attempts`, индекс квот.
3. API `modules/ai`: config (env, только сервер), provider adapter (OpenAI-compatible, timeout/retry/deadline),
   prompts (данные как экранированный JSON), usage (квоты/бюджет/учёт), service (7 функций), apply (атомарно через
   существующие сервисы), controller (тонкий, TeamHttp + лимит генераций).
4. Web: `/ai` (7 вкладок, SuggestionView с выбором/правкой/подтверждением), `/settings/ai`, BFF allowlist + 40 с.
5. Тесты: shared unit (движки), API unit (adapter/prompt/env), web unit (подтверждение), PostgreSQL integration
   (11 сценариев: деградация, apply, гонки, stale/expiry, injection, IDOR/RLS, роли, сбои провайдера, квоты, планирование,
   NL+инсайты), Playwright (2 сценария + axe + скриншоты 1440/834/390), полный регресс.
6. Документация: `docs/api/ai.md`, `docs/security/ai-threat-model.md`, permissions-matrix, ARCHITECTURE ADR-012,
   SECURITY_MODEL, API, README, `.env.example`, DEVELOPMENT_STATUS.

## Матрица прав
См. `docs/security/permissions-matrix.md` → «PHASE9 — TASKFLOW AI».

## Риски
Prompt injection; утечка ключа/данных другого тенанта в контекст; автономные изменения; гонки квот и apply;
зависание провайдера; перерасход. Решения — `docs/security/ai-threat-model.md`.

## Отклонение в процессе
Первая попытка миграции на dev-БД упала (имя CHECK `ai_usage_nonnegative` уже существовало с PHASE1). Частично
применённые операторы откатаны на локальной dev-БД, миграция помечена rolled-back, ограничение переименовано
(`ai_usage_attempts_latency_nonnegative`); лог — `dev-db-failed-migration-recovery.log`. На чистой БД проверено в `clean-db-migrate.log`.

## PHASE9 FINAL AUDIT FIXES (после `895b950`)

### Аудит
- FIX 1: `reserve()` создавал строку PENDING с нулями — advisory lock сериализовал резервы, но незавершённые запросы
  не удерживали ожидаемые токены/стоимость; бюджет проверялся по уже потраченному → параллельные запросы могли вместе
  превысить токены и бюджет; зависшая строка PENDING держала квоту бесконечно.
- FIX 2: `ai-provider.ts` читал `response.text()` целиком и только потом проверял 256 КБ — память не ограничивалась,
  зависшее тело не прерывалось таймаутом попытки.
- FIX 3: `SCHEDULE_BLOCK` не нёс версию задачи; apply не проверял, что задача ещё существует, доступна, не завершена и не изменилась.

### План и решения
1. Без новой миграции: существующие столбцы `AIUsage.inputTokens/outputTokens/costUsd` у строки PENDING хранят оценку;
   `finish()` перезаписывает их фактическими; новый env `AI_RESERVATION_TTL_SECONDS`; `releaseStale()` под тем же lock.
2. `readBodyCapped()` — потоковое чтение с лимитом, `cancel()` остатка, гонка с AbortSignal попытки; `ResponseBodyRejected` → `BAD_RESPONSE`.
3. `taskVersion` в `SCHEDULE_BLOCK` (shared, nullable default null для старых предложений), генерация берёт `version`,
   apply — `assertScheduleSourceFresh()` (`FOR SHARE` + `TasksService.find` + статус/версия/проект → `409 AI_STALE`).
4. Тесты: `apps/api/test/ai-stream.test.cjs` (unit, 8), `apps/api/test-integration/ai-audit-fixes.test.cjs` (integration);
   в `ai.test.cjs` блок бюджета обновлён под новую семантику (раньше первый вызов мог перерасходовать, теперь отклоняется заранее).
5. Полный регресс — `docs/checks/phase9/audit-fixes/results.tsv` (исходные результаты PHASE9 в `docs/checks/phase9/results.tsv` сохранены).

### Отклонения в процессе
- Первый прогон unit `ai-stream.test.cjs`: 2 падения — при уже отменённом сигнале `reader.cancel()` разрешал ожидающий
  `read()` с `done=true` раньше, чем отклонялся сигнал (ответ ошибочно становился BAD_RESPONSE вместо TIMEOUT). Исправлено
  порядком (сначала reject, потом cancel) и проверкой `signal.aborted`.
- Существующий unit `ai.test.cjs` (ответ 300 КБ через `Response.clone()`) зависал: `cancel()` у tee-потока ждёт отмены обеих
  веток. Исправлено: `cancel()` больше не ожидается (`void`), тела ошибок тоже отменяются без ожидания.
