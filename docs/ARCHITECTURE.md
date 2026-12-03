# PHASE 3 update
AuthModule теперь рабочая граница с AuthController/Service/Limiter/Mailer.
Global AuthAudit добавлен32-й Prisma model; scope/failures не привязаны искусственно к tenant.
Next same-origin BFF + request-time proxy + protected layout, Nest повторно authorizes endpoint.
Registration bootstrap атомарен, session/reset/rotation serialize по user row lock.
Business modules/WS/queues ниже остаются design, не реализацией.

# TASKFLOW — архитектура, PHASE 1

## Статус и границы
Это архитектурный baseline, не готовый SaaS. Реально существуют `/health`, Prisma schema/migrations,
FORCE RLS, tenant transaction helper, role permission predicates, Zod-контракты и пустые Nest-модули.
Новые бизнес-маршруты, аутентификация, gateway, worker, AI, платежи и UI НЕ реализованы.
Контракты ниже и в API.md задают последующие фазы, а не имитируют работающие функции.

## Контейнеры и направление зависимостей
```mermaid
flowchart LR
  B[Browser] --> W[Next.js / Vercel]
  B --> A[NestJS modular monolith / REST + WS]
  W --> A
  A --> P[(PostgreSQL / Prisma)]
  A --> R[(Redis)]
  J[BullMQ worker / same domain modules] --> P
  J --> R
  J --> E[Email / storage / AI / billing adapters]
```
Worker — отдельный процесс/деплой общей кодовой базы, не микросервис.
На PHASE 1 запущены только web, API и локальные PG/Redis; остальные стрелки — целевая архитектура.
Web не соединяется с DB/Redis и не получает приватные ключи. API — единственный серверный вход для данных.
Next Server Components делают серверные вызовы API с безопасным проксированием сессии, не прямые DB-запросы.

## Владение модулями
| Nest-модуль | Владеет / последующая реализация |
|---|---|
| AuthModule | User, Account, Session, AuthToken, UserSettings; регистрация/сессии, PHASE 3 |
| OrganizationsModule | Organization, OrganizationMember, OrganizationInvitation; tenant membership, PHASE 7 |
| WorkspacesModule | Workspace, WorkspaceMember; scoped permissions, PHASE 7 |
| ProjectsModule | Project, ProjectMember, ProjectColumn; доски и сортировка, PHASE 5 |
| TasksModule | Task, Subtask, TaskComment, TaskAttachment, Tag, TaskTag, TaskDependency; PHASE 4 |
| CalendarModule | CalendarEvent, RecurrenceRule, CalendarException; TZ/recurrence PHASE6, reminder delivery PHASE8 |
| GoalsModule | Goal, GoalProject; вложенные цели, числовой прогресс, связь с проектами продукта |
| NotificationsModule | Notification, email preferences; PHASE 8 |
| AnalyticsModule | Tenant-scoped aggregate queries, read models; PHASE 10 |
| BillingModule | Subscription, BillingAdapter и webhook idempotency; PHASE 11 |
| AiModule | AIUsage, AiProvider; только подтверждаемые предложения, PHASE 9 |
| IntegrationsModule | Integration, encrypted credentials, provider registry |
| AuditModule | Append-only AuditLog и редактирование/удаление запрещены |
| RealtimeModule | Authenticated WS subscriptions и versioned invalidations, PHASE 7/8 |
| QueuesModule | OutboxEvent -> BullMQ delivery, idempotent retries, PHASE 8 |
| DatabaseModule | PrismaService (не экспортируется), TenantDatabaseService (экспортируется) |
| HealthModule | Отдельный SQL-only readiness pool; единственный действующий endpoint |

Файлы модулей: `apps/api/src/modules/*/*.module.ts`. Доменные модули пока без controllers/services.
Межмодульная запись идёт через public service API владельца; запрещены циклические импорты и доступ
к чужим repositories. Shared содержит DTO/schemas/types, но не Nest/Prisma, секреты и бизнес-сервисы.
Config содержит build/lint defaults. При реализации каждый модуль импортирует DatabaseModule явно.

## Модель данных: исторический baseline31; сейчас33 модели
Все PK — UUID; timestamps — timestamptz(3), UTC; пользовательский TZ хранится отдельно.
FK физические, onUpdate Restrict; tenant-данные не каскадно удаляются вслед за организациями.

| Группа | Связи и ограничения |
|---|---|
| Identity | User 1:N Account/Session/AuthToken, 1:1 UserSettings. Нормализованный уникальный email; provider+providerAccountId unique; только token hashes, encrypted provider tokens |
| Tenancy | User N:M Organization через OrganizationMember (org+user unique). Приглашение принадлежит org и отправителю-member той же org; tokenHash unique |
| Workspace | Workspace org+slug unique; WorkspaceMember ссылается на OrganizationMember той же org |
| Project | Project принадлежит Workspace; ProjectMember ссылается на Project И WorkspaceMember того же workspace. ProjectColumn привязана к Project |
| Tasks | Task -> Project, creator/assignee -> OrgMember той же org. Column относится именно к Project задачи. Subtask/Comment/Attachment -> Task той же org |
| Tags/dependencies | Tag scoped to Project. TaskTag и TaskDependency через составные ключи гарантируют один Project; CHECK запрещает self-dependency |
| Calendar | Event -> Workspace, optional Project того же workspace, optional Task того же Project; CHECK endsAt>startsAt, task requires project. RecurrenceRule tenant-scoped |
| Goals | Parent Goal и GoalProject не могут пересекать workspace; CHECK parent!=self, target>0, current>=0. Длинные циклы запрещает будущий service |
| Notifications | Recipient — member той же org, optional task FK; настройки доставки в UserSettings |
| Billing | 1 Subscription на org; unique provider+external subscription; FREE/PRO/TEAM/BUSINESS, provider unavailable не считается успешной оплатой |
| Audit/AI/integrations | Tenant-scoped AuditLog/AIUsage/Integration; AI usage requestId unique в org; provider tokens encrypted, не в config JSON |
| Infrastructure | SystemMetadata; OutboxEvent для транзакционной доставки без dual-write |

Точные типы, enums, индексы и FK — `apps/api/prisma/schema.prisma`. CHECK/RLS/trigger — architecture
migration SQL: Prisma не выражает их в schema. Нельзя пересоздавать БД через `db push`, теряя эту защиту.
Модели §8 присутствуют все; дополняющие: OrganizationInvitation, ProjectColumn, Tag, GoalProject,
AuthToken, OutboxEvent, а также служебная SystemMetadata из PHASE 0.

## Tenant boundary: реализованный фундамент
1. `organizationId` NOT NULL на каждом tenant aggregate и каждом join record; parent FK включает org.
2. FORCE RLS на Organization и 24 tenant-таблицах. Без transaction-local org context строки скрыты,
   запись отклоняется. Membership/org directory SELECT разрешён только `app.user_id` без org context.
3. TenantDatabaseService задаёт локальный org/user контекст параметризованным SQL ВНУТРИ `$transaction`,
   проверяет ACTIVE membership + undeleted User/Organization и берёт FOR SHARE locks до callback.
4. Внутри callback используются ТОЛЬКО переданный `tx` и авторизованный membership. Root Prisma наружу
   не экспортируется. Нельзя продолжать работу на другом connection или задавать context через SET session.
5. Runtime startup отклоняет SUPERUSER/BYPASSRLS. Local role — schema owner с FORCE RLS; production
   должен иметь отдельную non-owner runtime роль без DDL/TRUNCATE и отдельного migrator.

Это tenant isolation; PHASE5 Projects/Tasks services дополнительно реализуют workspace/project ACL. Каждый resource service обязан
проверять private visibility, role, deletedAt и ресурсные FK до чтения/записи. Ручное подставление
userId/orgId доверенным серверным кодом остаётся его ответственностью. RLS не заменяет auth/session.
Сервис сессий для `/me/organizations` установит только проверенный userId транзакционно; такой
публичный endpoint пока отсутствует. Создание первой org — отдельная будущая атомарная bootstrap
операция: предвыбранный org UUID + Organization + OWNER membership + FREE Subscription, без открытого bypass helper.

## Транзакции, события, конкуренция
- Команда в одной DB transaction: авторизация -> versioned update -> AuditLog -> OutboxEvent.
  Снаружи транзакции — provider calls, тяжёлые загрузки и Redis; никаких долгих сетевых запросов под locks.
- version Int положителен. PATCH содержит ожидаемую version; atomic update с фильтром version,
  increment version, count=0 -> conflict/not found после безопасной проверки. Не last-write-wins.
- Worker забирает outbox с FOR UPDATE SKIP LOCKED, публикует eventId как jobId, повторная доставка
  безопасна. Outbox relay/system-tenant executor и сами jobs пока не реализованы.
- Канбан использует Decimal(20,8) position: сервер рассчитывает между соседями; периодическая
  tenant/project transaction перебалансировки. Decimal в JSON — строка, BigInt — десятичная строка.
- Связные операции, last-owner transfer, зависимости/goal cycle detection — транзакционные проверки
  с locks/advisory lock на aggregate. SQL сейчас запрещает только self-cycle, не транзитивные циклы.

## Удаление, производительность, adapters
Soft delete: User, Organization, Workspace, Project, Task, Subtask, Comment, Attachment, Tag,
RecurrenceRule, Goal, Integration. Unique keys/slug/email сохраняются зарезервированными после удаления;
переиспользование требует отдельной будущей product policy. Membership — suspension, Session — revocation.
AuditLog append-only trigger; retention/DSR — controlled privileged workflow, не обычный DELETE.

В каждом списке keyset pagination (createdAt,id), limit default25/max100, tenant-leading indexes.
Task assignee/status/due indexes, unread notifications and calendar range indexes уже заложены.
Analytics — агрегаты по диапазонам, не загрузка всех tasks. Relation select/include ограничены;
N+1 проверяется integration/query-count тестами при реализации. Cache key всегда содержит org/user/ACL
version; Redis пока только инфраструктура. Web: route splitting/lazy heavy views, server pagination.

AiProvider/BillingAdapter — typed interfaces без реализации и фиктивного success. AI service позже
валидирует вход/выход Zod, бюджет/токены/лимиты и записывает AIUsage даже при ошибке; предлагает,
но не удаляет/не переносит задачи. Billing не принимает client plan как подтверждение оплаты:
подписанный идемпотентный webhook — источник изменения paid state. Email/storage adapters добавляются
в своих фазах; paid API без ключей не вызываются. Никакие ключи не попадают в shared/web/outbox payload.

## Решения
- ADR-001: модульный монолит сейчас; сервисы не дробим до доказанной потребности.
- ADR-002: organization = tenant; workspace/project = внутренние ACL, не отдельные tenants.
- ADR-003: composite FK + FORCE RLS + verified membership transaction; deny by default.
- ADR-004: opaque revocable cookie sessions, не localStorage JWT.
- ADR-005: UTC + explicit IANA TZ; recurrence generation bounded by query window.
- ADR-006: optimistic versions + durable outbox; at-least-once consumers идемпотентны.
- ADR-007: minimal provider interfaces; интеграции считаются недоступными без реальной настройки.

Исторический архитектурный этап завершён; актуальный статус — docs/DEVELOPMENT_STATUS.md (PHASE6).


## PHASE4 Task Engine implementation
TasksModule owns standalone org Task CRUD + child Subtask/TaskComment + tag links.
Task projectId nullable avoids fake prerequisite projects in PHASE4. Project-linked rows now use PHASE5 project ACL on all detail/child paths. TasksController authenticates + CSRF/rate/strict shared Zod;
TasksService executes ONLY through TenantDatabaseService. Unit task-policy isolates role rules.
Task revision is aggregate revision, including children. Parent row lock prevents delete/write races.
AuditLog + OutboxEvent atomically commit; event dispatch is NOT implemented (PHASE8).
Next BFF forwards GET/POST/PATCH/DELETE plus query string, bounded64KiB streaming request.
SSR initial task page, client list filters/keyset pagination, accessible detail sheet, local optimistic
completion with rollback, explicit create/save and revision conflicts. No fictitious records or writes.

## PHASE5 implementation / ADR-008 canonical project board
ProjectsModule is live, imports TasksModule only for existing task helpers; no circular Nest injection.
project-access.ts is a shared service helper imported by TasksService too. Canonical board is Project +
ProjectColumn + Task, not a dummy Board table and not multiple boards. ProjectColumn.status has explicit
TaskStatus mapping; all5 committed migrations applied. Existing phase4 domain had no supported active
project-linked creation; added status defaults TODO for legacy architecture-only column rows.
One transaction-local RLS context and same project-first lock protocol across both modules prevents graph/
reorder/direct-task races. Project aggregate revision invalidates board cursors and optimistic mutations.
Read list uses one project query incl actor relation/count + grouped DONE totals; board bounded pages50,
columns20 and aggregate live-task cap2000. No all-user task load or unbounded dense reorder.
Explicit minimal workspace list/create is prerequisite only; full organization lifecycle/invites→PHASE7.
Project dependency graph within one project only. Attach from standalone is explicit scope/privacy change.
No cache of sensitive ACL-scoped content yet; no fake shared room. PHASE8 adds authenticated realtime/
outbox dispatch; calendar/recurrence added in PHASE6 below.
Frontend route SSR authenticates cookie, passes real board/project role; Next BFF forwards only allowlisted
auth/tasks/context/projects/workspaces with streaming64KiB body cap. Client shared Zod prevalidates project
mutations; server repeats validation and all authorization. Full task deep link reuses engine UI.


## PHASE6 implementation / ADR-009 virtual recurring calendar
CalendarModule owns events, task deadline projections, own UserSettings TZ and tenant exceptions. CalendarEvent
already existed; migration20261202223000_calendar adds CalendarException + Task.calendarTimeZone;6 migrations,
33 models. Tenant FK/RLS/checks remain authoritative SQL; no db push/reset. Shared Temporal0.5.1 engine is pure
bounded wall-clock recurrence with canonical strict JSON rules, no Nest/Prisma or secrets in client.

Virtual instances retain source UUID plus original UTC anchor; exceptions refer to event/task via composite
org FK, exactly one source. No generated task clones or completion scheduler. Series status vs per-occurrence
status explicit. UTC timestamptz storage, IANA zone on source, saved user display TZ; DST compatible gaps/overlaps.
Timed duration absolute; all-day normalization retains local-day count, chunked expansion avoids invalid internal
>62day windows. Actual schedule changes delete incompatible overrides; same rule/TZ reused without orphan growth.

Domain source/project row locks serialize calendar/task/kanban mutations and content-free audit+outbox.
Feed uses scoped queries then batched relevant project roles/exceptions (no per-source DB N+1), explicit candidate
caps and occurrence keysets. This bounded in-request expansion is not unbounded whole-user loading or a background
scheduler. No sensitive feed cache or realtime subscription. Native API service + Next BFF allowed calendar route;
Next serverExternalPackages for Temporal/jsbi prevents Turbopack CommonJS/ESM BigInt interop failure.
UI Day/Week/Month/Agenda shares Quiet Current primitives, accessible pointer/keyboard movement and optimistic
rollback. Native month mobile counts open full day; viewer TZ distinct from series form TZ. All next modules gated.


## PHASE7 implementation / ADR-010 team workspace on the existing tenancy model
OrganizationsModule и WorkspacesModule стали рабочими границами поверх существующих таблиц; новых моделей нет.
Миграция `20261203090000_team_workspace` расширяет OrganizationInvitation жизненным циклом, MemberStatus — REMOVED
(строка сохраняется ради FK истории), Workspace — archivedAt/version, Organization — version.
TenantDatabaseService получил internal-only `withInvitee` (приглашённый ещё не участник; RLS `invitee_directory`),
`withNewOrganization` (bootstrap как при регистрации), `withUserDirectory` и опцию `serializeMembers`
(advisory lock организации до FOR SHARE membership gate → нет дедлоков членских мутаций).
`audit/audit.ts::recordTeamChange` — audit+outbox одной транзакцией с запретом чувствительных ключей metadata;
`notifications/notify.ts` — in-app строки. `TeamHttp` повторяет конвенции контроллеров PHASE4–6.
Workspace list/create перенесены из ProjectsController в WorkspacesController без изменения контракта.
Почта: `deliverMail` вынесена из AuthMailer (поведение verify/reset то же) и используется InvitationMailer;
отправка после commit, статус доставки фиксируется отдельной короткой транзакцией. Web: контекст организации —
HttpOnly preference cookie, которая лишь упорядочивает проверенный список членств; смена — полная навигация.
Подробно: docs/api/team-workspace.md, docs/security/permissions-matrix.md.

## PHASE8 implementation / ADR-011 PostgreSQL outbox queue, worker process, SSE realtime
- **Очередь = transactional outbox в PostgreSQL** (BullMQ отклонён: текущий релиз тянет deprecated
  `node-abort-controller`, а правило проекта запрещает deprecated-зависимости; кроме того, outbox уже был
  источником истины). Claim: один кросс-тенантный `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` под
  RLS-скоупом `outbox-dispatcher` + аренда (`lockedUntil`, `lockToken`); финализация только владельцем аренды,
  в single-tenant контексте. Ошибка → `availableAt = now + min(max, base·2^(attempt-1))`; после
  `OUTBOX_MAX_ATTEMPTS` → `deadLetteredAt` (DLQ), ручной повтор с аудитом. Упавший worker: аренда истекает,
  событие забирается снова (at-least-once). Отсрочка (тихие часы) не тратит попытку.
- **Идемпотентность обработчиков**: `NotificationDelivery` (UNIQUE organizationId+idempotencyKey) для писем,
  `Notification.dedupeKey` (partial UNIQUE) для напоминаний, `OrganizationInvitation.deliveryVersion` как fence
  против устаревших событий. Внешние вызовы (SMTP) — вне транзакций БД.
- **Приглашения через outbox**: API сохраняет непригодный placeholder-хеш; единственный пригодный токен
  создаёт worker перед отправкой (в БД — только SHA-256, raw — только в письме).
- **Worker-процесс** (`src/worker.ts`, `WorkerModule`): без HTTP-контроллеров и auth-поверхности, health на
  loopback `WORKER_HEALTH_PORT`; масштабируется горизонтально (SKIP LOCKED + advisory lock планировщика на организацию).
- **Напоминания**: `ReminderScheduler` раз в `REMINDER_TICK_MS` (и сразу после task/calendar событий)
  планирует по организациям: `CalendarService.list` от имени получателя (ACL, повторения, исключения) →
  upsert `ScheduledReminder` (UNIQUE на вхождение) → отмена устаревших → срабатывание due → Notification.
  Время: timed = start − lead; all-day = 09:00 в поясе получателя (`reminderFireAt`, Temporal, DST-safe).
  Пропущенные из-за простоя вхождения помечаются `SKIPPED/EXPIRED`, «поздний спам» не отправляется.
- **Realtime = SSE** вместо Socket.IO (ADR-уточнение): Next route handler BFF стримит SSE, но не проксирует
  WebSocket upgrade; поток односторонний. Redis pub/sub, канал на пользователя, content-free события;
  клиент перечитывает данные через REST. При недоступности Redis — нет live push, доставка в БД продолжается.
- **Настройки** — существующие `UserSettings` (колонки emailNotifications/inAppNotifications/timeZone +
  `preferences.notifications`), новой таблицы нет.

## PHASE9 implementation / ADR-012 TASKFLOW AI: provider adapter, rules-first, confirmation-gated
- **Adapter**: `AiProvider` (`modules/ai/ai-provider.ts`) с одной реализацией `OpenAiCompatibleProvider`
  (Chat Completions, `response_format: json_object`). Выбор — `AI_PROVIDER=none|openai-compatible`; без провайдера
  модель-функции отвечают `503 AI_NOT_CONFIGURED`, остальное работает. Новых npm-зависимостей нет (встроенный `fetch`).
- **Rules-first**: план дня, умное расписание, приоритеты и метрики — детерминированные движки в `packages/shared/src/ai.ts`
  (Temporal, DST-aware, unit-тесты); модель нужна только для разбивки задач, разбора текста (с fallback на правила),
  ассистента проекта и словесного вывода по метрикам. Так результат объясним, бесплатен и работает без ключа.
- **Поток**: (1) авторизация и сбор контекста в `withOrganization` через существующие ACL-хелперы, резерв квоты;
  (2) вызов провайдера ВНЕ транзакции БД (таймаут попытки, общий дедлайн, ≤3 повтора, лимит ответа);
  (3) строгая валидация, нормализация, перепривязка id к контексту, сохранение `AiSuggestion` (PENDING).
- **Подтверждение**: `AiSuggestion.actions` — типизированные действия без удаления; `AiApplyService` применяет выбранные
  действия одной транзакцией через TasksService/ProjectsService/CalendarService (права, версии, аудит, outbox сохраняются).
- **Учёт**: существующая таблица `AIUsage` (+ latencyMs, attempts); резерв PENDING под advisory lock организации
  исключает гонки квот; `provider='rules'` не тратит лимит. Тарифные лимиты — `aiPlanLimits` (shared), бюджет — env.
- **Схема**: миграция `20261205090000_taskflow_ai` — `AiSuggestion` (FORCE RLS `tenant_scope`), `Organization.aiEnabled`,
  `AIUsage.latencyMs/attempts`, partial-индекс квот.
