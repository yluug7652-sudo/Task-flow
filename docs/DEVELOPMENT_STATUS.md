# TASKFLOW — DEVELOPMENT STATUS

## Текущее состояние
PHASE0–8 — завершены (PHASE0–5 одобрены, PHASE7 и PHASE8 подтверждены пользователем словом «продолжи»).
**PHASE9 — TASKFLOW AI: реализована и проверена** на ветке `feat/phase9`; замечания финального аудита (FIX 1–3)
исправлены и проверены полным регрессом (`docs/checks/phase9/audit-fixes/`). Ожидает подтверждения пользователя.
**PHASE10–14 — pending, не начаты.** PHASE10 начинается только после отдельного подтверждения.

## PHASE9 — FINAL AUDIT FIXES (поверх `895b950`)

### Исправлено
- FIX 1 — резервы квоты/бюджета (`ai-usage.service.ts`, `ai.service.ts`, `ai.config.ts`): строка PENDING хранит ожидаемые
  токены (оценка промпта + `AI_MAX_OUTPUT_TOKENS`) и стоимость; проверки месяца/дня/бюджета считают резервы параллельных
  запросов; `finish()` заменяет оценку фактическим расходом (идемпотентно); зависшие резервы истекают по
  `AI_RESERVATION_TTL_SECONDS` (60–3600, по умолчанию 300) → `FAILED/RESERVATION_EXPIRED`. Без новой миграции.
- FIX 2 — `ai-provider.ts`: `readBodyCapped()` читает тело потоком, ≤256 КБ, при превышении прекращает чтение и отменяет
  поток → `BAD_RESPONSE` без повтора; чтение тела ограничено тем же таймаутом попытки (зависшее тело → TIMEOUT + повтор);
  тела ошибок отменяются непрочитанными.
- FIX 3 — `SCHEDULE_BLOCK.taskVersion` (shared, nullable для старых предложений); apply: `FOR SHARE` на задаче,
  `TasksService.find`, статус DONE/CANCELED, версия, проект → `409 AI_STALE`; всё в одной транзакции.

### Проверки — `docs/checks/phase9/audit-fixes/results.tsv` (реальные exit codes, все 0)
prisma validate, generate, migrate status, миграции на чистой БД (9/9), shared build, typegen, typecheck, lint,
unit 146 (shared 63, API 42 — в т.ч. 8 новых `ai-stream.test.cjs`, web 41), PostgreSQL integration 134 (11 новых
`ai-audit-fixes.test.cjs` + 123 прежних), production build, services smoke, redis ping, Playwright E2E 37, git diff --check,
secret-scan. Подробности по каждой команде — `docs/checks/phase9/audit-fixes/README.md`.

### Ограничения
Реальный LLM-провайдер не проверялся (тест-двойник `scripts/ai-provider-stub.cjs` и injected fetch). Оценка резерва
эвристическая; зависший резерв держит квоту до TTL. E2E перезаписали скриншоты/axe JSON PHASE9 в `docs/checks/phase9/`.

## PHASE9 — TASKFLOW AI

### Реализовано (implemented)
- Shared `packages/shared/src/ai.ts`: строгие контракты запросов/действий/ответа модели (zod strict), лимиты тарифов
  (FREE 30 запросов/мес, 60K токенов, 10/день; PRO 300/600K/40; TEAM 1500/3M/80; BUSINESS 6000/12M/200), коды причин,
  детерминированные движки на правилах: suggestPriority (только повышение), priorityScore, workdayWindow (DST-aware),
  freeIntervals, placeTasks, parseTaskText (RU/EN), computeInsights; normalizeAiText и detectInjectionSignals.
- Миграция `20261205090000_taskflow_ai` (9-я, аддитивная): таблица `AiSuggestion` (FORCE RLS `tenant_scope`, срок жизни,
  статусы PENDING/APPLIED/DISMISSED, истечение вычисляется по `expiresAt`), `Organization.aiEnabled`, `AIUsage.attempts/latencyMs`
  (CHECK `ai_usage_attempts_latency_nonnegative`), partial-индекс квот `AIUsage_quota_idx`.
- API `modules/ai`: конфиг только на сервере (ключ провайдера не уходит в клиент), OpenAI-совместимый адаптер
  (таймаут попытки, общий дедлайн, ретраи на 5xx/429/сеть, лимит ответа 256 KB), промпты с системным guard и данными
  как экранированный JSON, учёт usage и квоты с резервированием под advisory lock, бюджет и rate limit.
- 7 функций: план на день, задачи из текста, разбивка на подзадачи, приоритеты, умное расписание (в календарь),
  ассистент проекта (непрозрачные T-ссылки вместо id), инсайты/сводка. Rules-first: при отсутствии провайдера,
  выключенном AI или сбое — детерминированный фолбэк, где возможно.
- Все изменения только через предложения (`AiSuggestion`) и явное подтверждение: атомарное применение выбранных
  действий через существующие Tasks/Projects/Calendar сервисы с проверкой прав и версий (конфликт → `AI_STALE`),
  истечение, отклонение, идемпотентность.
- Настройки: `/settings/ai` (включение AI в организации для OWNER/ADMIN, статус, usage).
- Web: `/ai` (7 вкладок, SuggestionView с выбором/правкой/подтверждением), `/settings/ai`, BFF allowlist `ai` + таймаут 40 с;
  версия 0.9 / PHASE 9.
- 502/503/504 из провайдера → код `PROVIDER_UNAVAILABLE` с понятным сообщением.
- Документация: `docs/api/ai.md`, `docs/security/ai-threat-model.md`, permissions-matrix (PHASE9), ARCHITECTURE ADR-012,
  SECURITY_MODEL/API/README (PHASE9), `.env.example` (AI), `docs/checks/phase9/{audit-and-plan,visual-review}.md`.

### Проверки (tested) — `docs/checks/phase9/results.tsv`, реальные exit codes
Runtime: Node 22.23.5, pnpm 12.25.1, PostgreSQL 15 (native), Redis 7.0 (native), Chromium Playwright.
- install/validate/generate/migrate/status — 0; миграции на новой пустой БД (`clean-db-migrate.log`) — 0.
- shared build, typegen, typecheck, lint, unit, integration, build, smoke, redis, e2e, dependencies, deprecations,
  `git diff --check`, секрет-скан — все 0 (21 строка, первый же финальный прогон без падений).
- Unit: 138 (shared 63, API 34, web 41 — vitest) — все pass.
- PostgreSQL integration: 123 (11 новых PHASE9 + 112 исторических) — все pass. Покрыто: деградация без провайдера и при
  выключенном AI, подтверждение/частичное применение, гонки apply и квот, stale/expiry, prompt injection,
  IDOR/RLS (чужая организация, другой участник, приватный проект, гость), права OWNER/ADMIN на настройки,
  сбои провайдера (ретраи на 5xx/429, таймаут с дедлайном, недоступность, фолбэк на правила), дневной лимит участника
  без гонок, бюджет и rate limit (Redis),
  планирование/расписание, разбор текста и инсайты.
- Playwright: 37 (2 новых + 35 регрессия) — все pass; 189 axe-отчётов, 0 нарушений (30 новых);
  201 PNG (30 новых ai-* 1440/834/390), просмотрены (`visual-review.md`).
- Baseline до изменений: `docs/checks/phase9/baseline/` (все 0).
- Отклонение: первая попытка миграции на dev-БД упала из-за занятого имени CHECK — откат на локальной dev-БД,
  переименование, повторный deploy (`dev-db-failed-migration-recovery.log`); на чистой БД — 0.

### Не проверено (not tested)
- Реальный внешний LLM-провайдер (ключа нет): все проверки — через тестовый OpenAI-совместимый stub. Качество ответов
  реальной модели, её токенизация и стоимость не проверены.
- Docker Compose PG18/Redis8, hosted CI, HTTPS/production deploy, физические мобильные устройства, pentest, нагрузка.

### Known limitations PHASE9
- Без настроенного провайдера работают только функции на правилах (приоритеты, расписание, инсайты, базовый разбор текста).
- Стоимость считается по ставкам из env (`AI_INPUT/OUTPUT_COST_PER_1K_USD`), а не по биллингу провайдера.
- Нет UI истории предложений (список доступен только через API `GET /ai/suggestions`).
- Исполнители задач не добавлены → уведомления ASSIGNMENT и digest по-прежнему отложены.
- Detector инъекций эвристический; основная защита — данные как JSON, строгая схема ответа, белый список действий и подтверждение.

### Следующий безопасный шаг
Ревью PHASE9 пользователем → подтверждение → PHASE10.
Worker: перед командами `bash /workspace/pre.sh` (поднимает PostgreSQL и Redis после паузы).

---

## PHASE8 — NOTIFICATIONS & BACKGROUND DELIVERY

### Реализовано (implemented)
- Миграция `20261204090000_notifications_delivery` (8-я, аддитивная): Notification.archivedAt/dedupeKey/inApp/email
  (+ partial UNIQUE `Notification_recipient_dedupe_key`, индекс центра), OutboxEvent lease/dead-letter
  (lockedUntil, lockToken, lastAttemptAt, deadLetteredAt, partial-индексы dispatch/DLQ), OrganizationInvitation.deliveryVersion,
  новые таблицы ScheduledReminder и NotificationDelivery (FORCE RLS `tenant_scope`), enum ReminderSource/ReminderStatus/DeliveryStatus,
  RLS-политики worker-а `outbox_dispatcher_read/claim`, `scheduler_directory` (активны только без org-контекста и с `app.worker_scope`).
- Outbox-dispatcher (PostgreSQL transactional outbox, `FOR UPDATE SKIP LOCKED` + lease + экспоненциальный backoff с jitter +
  dead-letter после `OUTBOX_MAX_ATTEMPTS`, идемпотентность через ledger NotificationDelivery). Отдельный процесс
  `pnpm start:worker` (`apps/api/src/worker.ts`, health `:4010/health`). BullMQ не добавлен (deprecated транзитивная зависимость).
- Письма-приглашения PHASE7 теперь отправляет worker через outbox (токен генерирует worker, в БД только хеш; fence по
  `deliveryVersion`), включая повторную отправку и письмо об отзыве.
- Центр уведомлений: список all/unread/archived с курсором, unread-count (cap 99+), read/unread/archive/restore, read-all.
- Настройки уведомлений пользователя (UserSettings): каналы in-app/email, категории, напоминания (lead time),
  часовой пояс IANA, тихие часы для писем; SYSTEM in-app нельзя отключить.
- Email-уведомления через существующую абстракцию транспорта `deliverMail` с перепроверкой настроек, тихими часами
  (отсрочка) и лимитом `NOTIFICATION_EMAIL_HOURLY_LIMIT` (SKIPPED).
- Планировщик напоминаний о дедлайнах задач и событиях календаря (переиспользует CalendarService.list с ACL,
  повторениями и исключениями), timezone/DST-aware, отмена/перепланирование при изменении задач/событий/членства.
- Realtime: SSE `GET /realtime/stream` + BFF `/api/realtime` (Redis pub/sub, события без содержимого, лимиты,
  перепроверка сессии). Socket.IO не используется: Next route handler не проксирует WebSocket upgrade.
- Уведомления о новых комментариях к задачам (только участникам, видящим задачу; не автору комментария).
- Delivery health для OWNER/ADMIN (`/workspace/delivery`): очередь, повторы, DLQ, ручной retry с аудитом `outbox.retried`.
- Web: колокольчик с live-счётчиком, `/notifications`, `/settings/notifications`, вкладка «Доставка», блок
  «Последние уведомления» на обзоре команды.
- Документация: `docs/api/notifications.md`, разделы PHASE8 в ARCHITECTURE (ADR-011)/SECURITY_MODEL/API/DEPENDENCIES/README,
  permissions-matrix, `docs/checks/phase8/{audit-and-plan,visual-review}.md`.

### Проверки (tested) — `docs/checks/phase8/results.tsv`, реальные exit codes
Runtime: Node 22.23.5, pnpm 12.25.1, PostgreSQL 15 (native), Redis 7.0 (native), Chromium Playwright.
- install/validate/generate/deploy/status — 0; миграции на новой пустой БД (`clean-db-migrate.log`) — 0, политики/индексы на месте.
- shared build, typegen, typecheck, lint, build, smoke API+web+worker, redis PONG, dependencies, deprecations,
  `git diff --check`, секрет-скан — 0.
- Первый полный прогон `pnpm test:e2e` — **exit 1** (4 из 35 упали: лишний `role="status"` у колокольчика ломал
  строгий локатор auth.spec; axe `link-in-text-block` на обзоре команды; SSE-лимит 30 подключений/мин на IP
  исчерпывался, т.к. все потоки идут с адреса BFF). Исправлено (live-region без role, ссылка отдельным блоком,
  `REALTIME_IP_LIMIT`/`REALTIME_USER_LIMIT`); повторены typecheck/lint/unit/integration/build/e2e (`*-after-fix`) — все 0.
  Строка с exit 1 сохранена в results.tsv.
- Unit: 121 (shared 56, API 28, web 37 — vitest) — все pass.
- PostgreSQL integration: 112 (13 новых PHASE8 + 99 исторических) — все pass. Покрыто: дубли (dedupe, replay),
  retry/backoff, DLQ и ручной retry, lease и два конкурентных worker-а, DST/часовые пояса, отмена напоминаний,
  тихие часы, лимит писем, tenant isolation, Redis недоступен, права delivery API, приглашения через outbox.
- Playwright: 35 (3 новых + 32 регрессия) — все pass; 159 axe-отчётов, 0 нарушений (15 новых);
  171 PNG (15 новых notifications 1440/834/390), просмотрены (`visual-review.md`).
- Baseline до изменений: `docs/checks/phase8/baseline/` (все 0; E2E baseline = финальный прогон PHASE7).

### Не проверено (not tested)
- Реальная отправка email через SMTP/провайдера — только файловый dev-транспорт; push-уведомлений нет.
- Docker Compose PG18/Redis8, hosted CI, HTTPS/production deploy, физические мобильные устройства, pentest.
- Нагрузочные тесты, несколько инстансов API/worker под нагрузкой (проверены 2 worker-а в integration).

### Known limitations PHASE8
- Digest-уведомления не реализованы (не согласованы продуктом); ASSIGNMENT зарезервирован (в API задач нет исполнителя).
- Очередь — PostgreSQL outbox, а не BullMQ; worker использует ту же роль БД с узкими RLS-политиками (отдельная роль — PHASE13/14).
- Лимит одновременных SSE-потоков считается на процесс API; за BFF IP-лимит общий для всех пользователей web-инстанса.
- События realtime без содержимого — клиент перечитывает данные через REST.
- Pre-existing Prisma drift имён FK (CalendarException/TaskTag) из прежних фаз не исправлялся.

### Следующий безопасный шаг
Ревью PHASE8 пользователем → подтверждение → PHASE9 (TASKFLOW AI).
Worker: перед командами `bash /workspace/pre.sh` (поднимает PostgreSQL и Redis после паузы).

---


## PHASE7 — TEAM WORKSPACE

### Реализовано (implemented)
- Миграция `20261203090000_team_workspace` (7-я): REMOVED-статус участника, жизненный цикл приглашения
  (PENDING/ACCEPTED/DECLINED/REVOKED/EXPIRED, delivery, acceptedMember FK, CHECK, partial UNIQUE одного PENDING
  на email), joinedAt/statusChangedAt, Workspace.archivedAt/version, Organization.version, индексы, RLS `invitee_directory`.
  Новых моделей нет (по-прежнему 33 Prisma модели); дублирующих таблиц ролей/приглашений нет.
- OrganizationsModule: создание организации, overview с серверными permissions, настройки (versioned),
  участники (поиск, пагинация, профиль, роли, деактивация/восстановление, удаление, уход), передача владения,
  приглашения (создание, повтор с ротацией токена, отзыв, список по статусам), сторона приглашённого
  (входящие, preview, accept, decline), журнал аудита, свои уведомления (только чтение).
- WorkspacesModule: list/create перенесены из ProjectsController с тем же контрактом; детали, правка, видимость,
  архив/возврат, участники пространства (добавление/роль/удаление, кандидаты). Архив → проекты и события только чтение.
  Projects list: фильтр `workspaceId`.
- Матрица прав в `organizations/permissions.ts`; последний OWNER/руководитель/админ приватного пространства защищены.
- Audit (21 действие team) + OutboxEvent атомарно; Notification-строки о принятии/отклонении приглашения,
  изменении роли, восстановлении, передаче владения, добавлении в пространство. Dispatcher нет (PHASE8).
- Письма-приглашения через общий транспорт (`deliverMail`): приглашение, повторное приглашение, отзыв.
- Web: переключатели организации и пространства в sidebar (полная навигация, HttpOnly preference cookie
  проверяется сервером), раздел «Команда» (обзор, участники, приглашения, пространства, пространство, настройки,
  журнал), `/invite`, «Мои приглашения», подтверждения критических действий, loading/empty/error/success.
- Документация: `docs/api/team-workspace.md`, `docs/security/permissions-matrix.md`,
  `docs/checks/phase7/audit-and-plan.md`, `visual-review.md`, разделы PHASE7 в ARCHITECTURE/SECURITY_MODEL/API.

### Проверки (tested) — `docs/checks/phase7/results.tsv`, реальные exit codes
Runtime: Node 22.23.5, pnpm 12.25.1, PostgreSQL 15 (native), Redis 7.0 (native), Chromium Playwright 1.65.2.
- install/validate/generate/deploy/status — 0; миграции на новой пустой БД (`clean-db-migrate.log`): 7 migrations, up to date.
- typecheck 0; build 0; smoke API(DB)+web 0; redis PONG.
- `pnpm lint` — первый прогон exit 1 (no-useless-assignment в `api/context/route.ts`), исправлено,
  `lint-after-fix`/`lint-final` — 0 (оба результата сохранены в results.tsv).
- Unit: 103 (shared 50, API 21, web 32 — vitest) — все pass.
- PostgreSQL integration: 99 (15 новых team + 84 исторических PHASE1–6) — все pass.
- Playwright: 32 (5 новых team + 27 регрессия) — все pass; 144 axe-отчёта, 0 нарушений (42 новых team);
  156 PNG (42 новых team 1440/834/390).
- git diff --check — чисто; секрет-скан diff/новых файлов и отсутствие invite-ссылок с токеном в логах — 0.
- Baseline до изменений: `docs/checks/phase7/baseline/` (все 0; 84 integration, 27 E2E).

### Не проверено (not tested)
- Реальная отправка email (SMTP/провайдер) — только файловый dev-транспорт; письма не уходили наружу.
- Docker Compose PG18/Redis8, hosted CI, HTTPS/production deploy, физические мобильные устройства, внешний pentest.
- Нагрузочные тесты; поведение при нескольких инстансах API.

### Known limitations PHASE7
- Письмо отправляется сразу после commit (не через outbox-dispatcher); при сбое `deliveryStatus=FAILED` и нужна
  «Отправить снова». Outbox-события пишутся, но не доставляются (PHASE8).
- Уведомления — только строки + список последних 20 на обзоре; read/unread, центр, realtime — PHASE8.
- Принятие под другим email не поддерживается (нужен аккаунт с адресом приглашения).
- Анонимная страница `/invite` не показывает детали; после входа нужно снова открыть ссылку или «Мои приглашения»
  (токен не сохраняется в браузере).
- Удаление организации не реализовано; настройки приглашений как отдельная политика в модели отсутствуют.
- Org OWNER/ADMIN не видят приватные пространства без членства (по модели PHASE5) — сознательно.
- Передача владения подтверждается вводом названия, без re-auth/MFA.
- Переключатель пространств показывает первые 50 активных; входящие приглашения — до 20.
- Регистрационная организация называется «Личное пространство», но является обычной организацией
  (в неё можно приглашать); приватного личного пространства нет.

### Следующий безопасный шаг
Ревью PHASE7 пользователем → подтверждение → PHASE8 (Notifications & Background Delivery).
Worker (при паузе перезапустить `pg_ctlcluster 15 main start`, `redis-server --daemonize yes --bind 127.0.0.1 --dir /tmp`).

---


## PHASE6 — CALENDAR
PHASE0–5 одобрены. PHASE6 завершена (исторический статус на момент PHASE6 сохранён ниже без изменений).

### Реализовано
- Real CalendarModule events REST, shared strict Zod and timezone/recurrence engine.
- Actual task deadlines and project-linked source ACL, owner/admin nonproject event policy, GUEST read only.
- DAILY/WEEKLY ISO weekdays/MONTHLY/YEARLY structured subset, interval/count/until; canonical JSON rule.
- Virtual event/task instances with tenant-scoped CalendarException overrides/skips and source versioning.
- Single-occurrence edits vs whole-series schedule edits; moved-in/out exceptions, completion distinct from template.
- UTC persistence, IANA UserSettings timezone, compatible DST; all-day local-day span through spring/fall.
- Day/Week/Month/Agenda, create/edit/skip/delete, jump date/filter, mouse/touch/keyboard drag with rollback/focus.
- Accessible mobile real-count month → full day, contained week scroll, collapsible parameters.
- Six migrations;20261202223000_calendar actually applied on native PG.33 Prisma models.
- Existing authentication/task/projects preserved; atomic audit/outbox, RLS/FKs/IDOR/CSRF/Redis limits.

### Проверки
`docs/checks/phase6/results.tsv`:19 real commands, all exit0: install, validate/generate/deploy/status,
typegen/shared build, typecheck/lint,91 unit(47 shared+12 API+32 web),84 PG integration(16 calendar+68 old),
web/API production builds, API DB-health+web smoke, Redis PONG,27 Playwright(5 new calendar), dependency checks.
102 saved axe reports no violations;114 source PNG (24 new calendar), personally reviewed/refined.
Clean ZIP extraction full replay uses new empty database and all six migrations, independently installed dependencies.

### Ограничения / не проверено
- Calendar query <=62days; page100/default200/max; <=1000 relevant sources,5000 exceptions,20000 expanded
  items (engine10000/source). Explicit400, not silent truncation; stale cursor400 requires refresh.
- Workspace/project selectors expose first50; API feed still covers accessible sources within explicit bounds.
- No arbitrary RRULE/BYSETPOS or this-and-future split. Series schedule changes reset old exceptions.
- No generated task copies or scheduler, reminder delivery/realtime/outbox dispatcher→PHASE8.
- No Google Calendar sync; full workspace/invites→PHASE7; secure attachments→PHASE14.
- Native PostgreSQL15.20/Redis7.0.15 tested. Docker absent: Compose PG18/Redis8 and hosted CI unverified.
  External SMTP/public HTTPS/deployment/backups/full security audit/physical devices unverified; no production claim.
- Prior project board bounds20 columns/2000 tasks; partial/filter/sorted drag disabled; standalone tasks org-shared.
- Worker ws-Q5GEhA9MDgdVk8hQZY4SF6, /workspace/taskflow, feat/phase6 retained; restart native services after pause.
