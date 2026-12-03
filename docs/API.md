# TASKFLOW REST + WebSocket контракт v1

## Что реально работает — PHASE 6
`GET /health`, auth endpoints, `GET /organizations/:organizationId/context` и действующие Task Engine/Projects/Board endpoints ниже.
Browser использует same-origin Next proxy `/api/<путь>`; Nest API остаётся на loopback.
Доменные `/v1` и WebSocket ниже — будущий design contract, не реализованная логика.

### Действующий auth контракт
Все ответы `Cache-Control: no-store`. Для POST сначала `GET /auth/csrf` → `{token}`;
сохранить HttpOnly csrf cookie и отправить `Origin: <WEB_ORIGIN>`, `X-CSRF-Token: <token>`.
CSRF привязан к текущей session cookie; получать заново после login/rotate/logout.
Session — opaque HttpOnly cookie, никаких bearer/localStorage tokens.

| Метод + путь Nest (в browser добавить /api) | Тело / результат |
|---|---|
| GET /auth/csrf | `{token}` и HttpOnly csrf seed cookie |
| POST /auth/register | strict `{email,displayName,password}`; 202 generic, атомарно User+Organization+OWNER+audit+verification token |
| POST /auth/login | strict `{email,password}`; 200 `{message}` + cookie; непроверенный email/неверный пароль/нет аккаунта → одинаковый 401 |
| POST /auth/logout | `{}`; текущая сессия revoked, cookie очищена |
| GET /auth/me | `{user:{id,email,displayName,emailVerified},organizations:[{id,role,organization:{id,name}}],currentSessionId}` |
| GET /auth/sessions | `{sessions:[{id,createdAt,lastSeenAt,expiresAt}],currentSessionId}`; только own active, последние100 |
| POST /auth/rotate | `{}`; старая cookie немедленно недействительна, новая случайная secret |
| POST /auth/sessions/:id/revoke | `{}`; own-only, одинаковый200 для чужой/отсутствующей UUID без раскрытия существования |
| POST /auth/sessions/revoke-others | `{}`; все own sessions кроме текущей, `{message,revoked}` |
| POST /auth/forgot-password | strict `{email}`; generic202 |
| POST /auth/resend-verification | strict `{email}`; generic202, предыдущая ссылка инвалидируется |
| POST /auth/reset-password | strict `{token,password}`; single-use reset token, все сессии отзываются |
| POST /auth/verify-email | strict `{token}`; single-use verification token |
| GET /organizations/:organizationId/context | verified session → tenant transaction/member gate → `{organization:{id,name},role}`; чужая/suspended org403 |

Пароль12..128 символов при register/reset; login1..128. Email lowercased, max254.
Токены256-bit, SHA256 в DB, verification24h/reset30min по умолчанию.
Ошибка auth сейчас sanitized Nest-style `{statusCode,message,error?}`, 429 дополнительно
`retryAfter` и заголовок `Retry-After`. Будущий единый envelope ниже к auth пока НЕ относится.
400 invalid DTO/token, 401 invalid session/credentials, 403 CSRF/scope, 429 Redis limit, 503 transport/DB/Redis unavailable.
Письма dev — реальные private JSON файлы `.local/mail`; это не отправка в интернет.
Production SMTP реализован за MailTransport, но внешний провайдер не настроен и не тестировался.
При сбое отправки503, не fake success; после commit пользователь может запросить новое письмо.
Delivery не является durable queue/exactly-once — очередь/ретраи относятся к PHASE8.

## Планируемые общие правила /v1 (действующие отличия Task Engine описаны ниже)
- JSON UTF-8, HTTPS/WSS в production. UUID path ids; datetimes ISO8601 с offset, сервер выдаёт UTC Z.
- Session opaque HttpOnly cookie; browser credentials included только для точного allowlisted origin.
  Mutations требуют CSRF/Origin проверки. Никаких userId/organizationId из write payload.
- Scope: `/v1/organizations/{orgId}/...`; verified session -> ACTIVE membership -> workspace/project ACL.
  Чужой/удалённый scoped resource: 404 без раскрытия существования. Нет membership: одинаковый 403.
- Unknown write fields запрещены (Zod strictObject). Клиентские role/price/actor поля не доверенные.
  PATCH с `version`; DELETE с `If-Match: "version"` для versioned aggregates, stale version ->409.
- Списки: `?limit=25&cursor=<opaque>&sort=createdAt:desc`; limit1..100, стабильный tie-break id.
  Фильтры tasks: status, priority, assigneeId, dueFrom/dueTo, projectId, query (max200).
  Cursor — versioned base64url/подписанный JSON tuple(createdAt,id,scope,filterHash); не auth token.
  Сервер проверяет scope/filter/signature; cursor из другой org/query ->400. Offset не используется.
- Ответ entity/command — JSON object; коллекция `{data:[...],pageInfo:{nextCursor:null|"...",hasMore:boolean}}`.
  `hasMore` определяется запросом limit+1. Не обязательный дорогой totalCount.
- Decimal и BigInt ответы — строки. Обычные counters/versions — integers. Никаких Prisma entity dumps:
  только whitelist DTO, без password/tokenHash/provider ciphertext и private metadata.
- Idempotency-Key UUID: платёжные команды, AI requests, принятие приглашения, completion uploads;
  future durable dedup по actor+operation+key, один key с другим payload ->409. Текущие endpoints этого ещё не имеют.

## Ошибки
```json
{"error":{"code":"CONFLICT","message":"Resource changed","requestId":"11111111-1111-4111-8111-111111111111"}}
```
| HTTP | code | Значение |
|---|---|---|
| 400 | VALIDATION_ERROR | Неверный DTO/cursor, bounded field details без input values |
| 401 | UNAUTHENTICATED | Нет действующей/подтверждённой сессии |
| 403 | FORBIDDEN | Нет membership/permission; generic denial |
| 404 | NOT_FOUND | Нет доступного ресурса внутри разрешённого scope |
| 409 | CONFLICT | Version, unique key, dependency cycle/last-owner conflict |
| 429 | RATE_LIMITED | Retry-After; quota не раскрывает private billing data |
| 503 | PROVIDER_UNAVAILABLE | Провайдер не подключён/недоступен, не fake success |
| 500 | INTERNAL_ERROR | Только generic message/requestId; детали в redacted server logs |
Trace/request id создаётся сервером; клиентский header валидируется или заменяется.
Task Engine уже выдаёт этот error envelope; auth сохраняет описанный выше Nest-style формат. OpenAPI generation ещё не внедрён.

## Каталог запланированных маршрутов (не действующий auth URL)
`O = /v1/organizations/{orgId}`. Доступ по SECURITY_MODEL.md; никакой route не public по умолчанию.

| Область | Метод + путь | Назначение / ключевые условия |
|---|---|---|
| Auth | POST /v1/auth/register, /login, /logout | Register/Login schema; generic duplicate/credential errors; logout revokes session |
| Auth | POST /v1/auth/password-reset/request, /confirm | Generic request 202; одноразовый hash token + expiry |
| Auth | POST /v1/auth/email-verification/request, /confirm | Resend throttled; token purpose-bound |
| Sessions | GET /v1/auth/sessions; DELETE /v1/auth/sessions/{id} | Только собственные сессии; current/all revoke |
| Me | GET/PATCH /v1/me; GET/PATCH /v1/me/settings; GET /v1/me/organizations | Без secrets; user-scoped membership directory |
| Organizations | POST /v1/organizations; GET/PATCH/DELETE O | Создание org+OWNER+FREE subscription атомарно; owner-only delete |
| Membership | GET O/members; PATCH/DELETE O/members/{memberId} | Role/suspend/remove; no last-owner removal/self-escalation |
| Invitations | POST/GET O/invitations; DELETE O/invitations/{id}; POST /v1/invitations/accept | Normalized email, invited role !=OWNER; hashed token; authenticated matching verified email |
| Workspaces | GET/POST O/workspaces; GET/PATCH/DELETE O/workspaces/{wid} | Membership/visibility + soft deletion |
| Workspace ACL | GET/POST O/workspaces/{wid}/members; PATCH/DELETE .../{memberId} | Org member FK; scoped admin |
| Projects | GET/POST O/workspaces/{wid}/projects; GET/PATCH/DELETE O/projects/{pid} | Private/public visibility within workspace; versioned PATCH |
| Project ACL | GET/POST O/projects/{pid}/members; PATCH/DELETE .../{memberId} | Target must already be WorkspaceMember |
| Columns | GET/POST O/projects/{pid}/columns; PATCH/DELETE .../{cid} | Server ordering; cannot orphan tasks |
| Tasks | GET/POST O/projects/{pid}/tasks; GET/PATCH/DELETE O/tasks/{tid} | createTask/updateTask DTO; assignment validates same project access |
| Kanban | POST O/tasks/{tid}/move | columnId, optional beforeTaskId, expected version; same project; no client Decimal |
| Subtasks | GET/POST O/tasks/{tid}/subtasks; PATCH/DELETE .../{sid} | Parent scope + version; simple children, not recursive task trees |
| Comments | GET/POST O/tasks/{tid}/comments; PATCH/DELETE .../{cid} | Author or scoped manager, sanitized text |
| Attachments | POST O/tasks/{tid}/attachments/upload-url; POST .../{aid}/complete; GET .../{aid}/download; DELETE .../{aid} | Extension/MIME/size/checksum/scan; private signed URLs after auth only |
| Tags | GET/POST O/projects/{pid}/tags; PATCH/DELETE .../{tagId}; PUT/DELETE O/tasks/{tid}/tags/{tagId} | Same project enforced by FK |
| Dependencies | GET/POST O/tasks/{tid}/dependencies; DELETE .../{dependencyId} | Same project, no self/cycle; transactional graph check |
| Calendar | Реализованный PHASE6 контракт ниже | `/organizations/{org}/calendar`, max62days |
| Recurrence | Реализованный PHASE6 контракт ниже | Строгий structured subset → canonical JSON; no arbitrary RRULE |
| Goals | GET/POST O/workspaces/{wid}/goals; GET/PATCH/DELETE O/goals/{gid}; PUT/DELETE .../projects/{pid} | Parent/project in same workspace; no cycles; numeric progress |
| Notifications | GET O/notifications; PATCH O/notifications/{nid}/read | Recipient-only; max100/page |
| Analytics | GET O/analytics/overview, /activity | ACL-scoped aggregates with bounded date range; no full-table client fetch |
| AI | POST O/ai/suggestions; GET O/ai/usage | Validated provider output, limits/cost; suggestions require confirmation, no direct deletes/moves |
| Billing | GET O/billing; POST O/billing/checkout, /portal | Owner only; unavailable until actual provider configured |
| Webhooks | POST /v1/webhooks/billing/{provider} | No session; signature, timestamp/replay/idempotency validation mandatory |
| Integrations | GET O/integrations; POST O/integrations/{provider}/connect; DELETE .../{provider} | Org admin; server-side OAuth state/PKCE; no ciphertext in response |
| Audit | GET O/audit-logs | Owner/Admin read; no update/delete routes |
| Admin | GET /v1/admin/users, /organizations, /statistics, /subscriptions, /ai-usage, /errors, /queues, /audit-logs; PATCH /v1/admin/limits | Separate system admin guard + reason/audit; no tenant-data wildcard |

Authentication phase initially supplies no social providers until configured. Email provider unavailable
must be reported accurately, not simulate a delivered email. No actual payment/email/AI calls in PHASE 1.
PATCH schemas for remaining resources will extend the shared fields with version when each module lands;
the route catalogue is not a claim that every endpoint DTO/service already exists.

## Общие Zod-контракты
`packages/shared/src`: common (UUID/time/roles/pagination/error/tenant context), auth (register/login/reset),
tasks (create/update/move/subtask/comment/tag/dependency/upload), resources
(org/workspace/project/invite/event/recurrence/goal/billing/AI), realtime.
Эти схемы валидируют DTO, НЕ разрешения, membership, graph cycles или доступ к указанным UUID.
Internal TenantContext никогда не экспортируется как клиентский write payload endpoint.

Пример проектного создания задачи (scope только в URL):
```http
POST /v1/organizations/{orgId}/projects/{pid}/tasks
Content-Type: application/json
X-CSRF-Token: <session-bound-token>

{"title":"Prepare release","priority":"HIGH","dueAt":"2026-12-10T18:00:00Z"}
```
Этот пример — контракт; endpoint ещё не реализован.

## WebSocket design contract
Будущий namespace `/v1/realtime`, WSS, Socket.IO transport в RealtimeModule (не установлен/не запущен).
Handshake: session cookie + exact Origin, session validation и rate limit до room join; без токенов в query URL.
Client `subscribe` payload `{organizationId,projectId?}` -> server проверяет ACTIVE membership и
workspace/project read ACL; room names формирует только сервер (`org:<id>:user:<id>` для notifications,
`org:<id>:project:<id>` для project events). Общей org-room для всех private task payload нет.
Ack `{ok:true}` либо `{ok:false,error:<apiError.error>}`. Unsubscribe idempotent.

Server `resource.event`:
```json
{"eventId":"11111111-1111-4111-8111-111111111111","type":"task.updated","organizationId":"22222222-2222-4222-8222-222222222222","resourceId":"33333333-3333-4333-8333-333333333333","version":2,"occurredAt":"2026-12-02T10:00:00Z"}
```
Допустимые типы: task.created/updated/deleted, project.updated, notification.created, membership.revoked.
Payload — минимальная invalidation, не полная private entity. Event публикуется только после DB commit
через outbox; доставка at-least-once, порядок не гарантирован. Клиент dedup по eventId, игнорирует
старые versions и перечитывает ресурс через авторизованный REST. На reconnect — REST resync,
не обещание полного replay. На revocation сервер удаляет rooms/отключает session, periodic revalidation
на каждый subscribe/чувствительное действие. Максимум 50 rooms/socket, ограниченный payload и backpressure.
WS mutations на старте не предусмотрены: все записи через REST/CSRF/versioned commands.


## Действующий Task Engine — PHASE4 + PHASE5 ACL
`T=/organizations/:organizationId/tasks`; browser добавляет `/api`, не `/v1`.
Standalone-задачи доступны ACTIVE участникам организации, включая GUEST read-only.
Список `/organizations/{org}/tasks` возвращает standalone records; detail/child routes также принимают project-linked ID после PHASE5 ACL. `projectId` в ответе — UUID либо null.

| Метод + путь | Strict JSON / ответ |
|---|---|
| GET T | `TaskEnginePage` |
| POST T | `{title,description?,status?,priority?,dueAt?}` →201 TaskEngineItem |
| GET T/:taskId | TaskEngineItem |
| PATCH T/:taskId | `{version, ...одно или более изменяемых полей}` →200 TaskEngineItem |
| DELETE T/:taskId | `{version}` →200 `{deleted:true,id,version}`; soft delete |
| GET T/:taskId/subtasks | paginated child collection |
| POST T/:taskId/subtasks | `{version,title}` →201 updated parent |
| PATCH T/:taskId/subtasks/:id | `{version,title?,status?}` →200 updated parent |
| DELETE T/:taskId/subtasks/:id | `{version}` →200 updated parent; child soft delete |
| GET T/:taskId/comments | paginated child collection, author displayName |
| POST T/:taskId/comments | `{version,body}` →201 updated parent |
| PATCH T/:taskId/comments/:id | `{version,body}` →200 updated parent |
| DELETE T/:taskId/comments/:id | `{version}` →200 updated parent; child soft delete |
| POST T/:taskId/tags | `{version,name}` →201 updated parent; case-insensitive org-scoped reuse |
| DELETE T/:taskId/tags/:tagId | `{version}` →200 updated parent; unlink, не удаление общего тега |

Все mutation methods (POST/PATCH/DELETE) требуют exact Origin + текущий CSRF, включая DELETE JSON.
`version` всегда revision РОДИТЕЛЬСКОЙ задачи; любое child/tag изменение тоже увеличивает её.
Parent row FOR UPDATE + version mismatch409 исключают lost updates и запись в удалённого parent.
DELETE здесь использует JSON version, НЕ будущий If-Match контракт.

List query: `limit=1..50` (25 по умолчанию), `cursor`, `q`1..100 (literal case-insensitive title/description),
`status` BACKLOG/TODO/IN_PROGRESS/DONE/CANCELED, `priority` NONE/LOW/MEDIUM/HIGH/URGENT,
`tag` exact case-insensitive name, `due=overdue|upcoming` (незавершённые, относительно server now),
`sort=created-desc|created-asc|due-asc`. Неизвестные/повторные query fields отклоняются400.
Sort due: NULLS LAST, tie-break id. Keyset cursor base64url tuple(id,value,fingerprint);
fingerprint связывает org+filters/sort либо org+parent+child-kind. Cursor не подписан и не
является credential: tampering ограничен валидацией и неизменным server-side scope.
Возможны обычные изменения состава между страницами при конкурентной записи; это не snapshot.
Child lists принимают только limit/cursor, сортируются createdAt asc/id asc, limit+1.

TaskEngineItem: `id,organizationId,projectId:string|null,createdById,title,description,status,priority,dueAt,
completedAt,version,createdAt,updatedAt,tags:[{id,name}],counts:{subtasks,comments}`.
Нет токенов/секретов/полных Prisma dumps. Detail не загружает неограниченные child collections.
Название1..300, описание<=8000, комментарий1..4000, tag1..60, максимум20 tags/task.
Datetime ISO8601 offset; хранение/выдача UTC; UI datetime-local конвертирует локальное время в UTC.
Общий JSON body cap64KiB в API и streaming BFF. Поддержка больших файлов не подразумевается.

Ошибки Task Engine controller (parser413/BFF503 могут вернуть framework-style `{message}`): `{error:{code,message,requestId}}`, header X-Request-ID; sanitized503
INTERNAL_ERROR при недоступной инфраструктуре, 429 RATE_LIMITED + Retry-After.
Неидемпотентный create/comment нельзя автоматически повторять после неопределённого network outcome.
AuditLog и OutboxEvent создаются в одной transaction с mutation; WS/dispatch worker пока не работают.

Зависимости и project-linked ACL реализованы в PHASE5. Правила повторений/таймзоны реализованы ниже в PHASE6; отложены
исполнение/напоминания — PHASE8; attachments upload/scan/storage pipeline — PHASE14 до public release.
Сейчас для этих возможностей нет фиктивных кнопок/API. Существующая Prisma-модель — не реализация.

## Действующий Projects/Board API — PHASE5 (выше /v1 таблица является будущим design contract)
Реальный prefix без `/v1`: `O=/organizations/{org}`, `P=O/projects/{projectId}`.
Browser prefix `/api` — same-origin BFF; доверенные cookies/Origin/CSRF передаются private API.
Для POST/PATCH/DELETE обязательны действующая сессия, CSRF и `version` проекта, кроме workspace/
project create. Строгие Zod schemas: `packages/shared/src/projects-engine.ts`.

| HTTP + route | Input/result |
|---|---|
| GET/POST O/workspaces | page / `{name}` → workspace; создание явно, ORGANIZATION visibility |
| GET/POST O/projects | `{q?,limit?,cursor?}` → page; `{workspaceId,name,description?,visibility?,dueAt?}` → ProjectItem |
| GET/PATCH/DELETE P | ProjectItem; PATCH `{version,name?,description?,visibility?,dueAt?,archived?}`; DELETE `{version}` soft |
| GET P/board | `{q?,priority?,limit?,cursor?}` → `{project,columns,tasks,pageInfo}` |
| POST P/columns | `{version,name,status}` → ProjectItem |
| PATCH/DELETE P/columns/{id} | `{version,name?,status?}` / `{version}` → ProjectItem; nonempty delete409 |
| PATCH P/columns/order | `{version,columnIds:[all IDs]}` → ProjectItem |
| POST P/tasks | `{version,title,description?,priority?,dueAt?,columnId?}` → `{project,task}` |
| POST P/tasks/{taskId}/attach | `{version,taskVersion,columnId?}` → `{project,task}`; only standalone, creator or org admin |
| PATCH P/board/move | `{version,taskId,columnId,beforeTaskId?:UUID|null}` → `{project,task}` |
| GET/POST P/members | page / `{version,email,role}` → ProjectItem; exact existing organization email only |
| PATCH/DELETE P/members/{memberId} | organization membership ID, `{version,role}` / `{version}` → ProjectItem |
| GET P/activity | page of `{id,action,createdAt}`, content-free actual audit records |
| GET/POST P/tasks/{id}/dependencies | `{data:[{id,dependsOnTaskId,title}]}` / `{version,dependsOnTaskId}` → ProjectItem |
| DELETE P/tasks/{id}/dependencies/{edgeId} | `{version}` → ProjectItem |

ProjectItem: id/org/workspace/name/description/visibility/dueAt/archivedAt/version/createdAt/updatedAt,
effective role and `{total,done,percent}` real progress. BoardTask extends TaskEngineItem with
`columnId:string|null,position:string`; ColumnItem `{id,name,status,position:string}`.
Page: `{data,pageInfo:{hasMore,nextCursor}}`, default25/max50; board uses tasks instead of data.
Board pagination cursor binds organization/project/filter/revision; stale or substituted cursor400:
refresh first page. Mutations stale revision409; manager/member/column foreign scope404, denied write403.
All routes share `{error:{code,message,requestId}}`, bounded64KiB and fail-closed Redis limiter120/user/min.
No user-selected SQL order/Decimal. Dense order normalized under project lock; one concurrent version wins.
Direct task status edits map to first column with that status or400 with full rollback.
Nonempty column status changes atomically update all live mapped tasks and their revisions.
Limits:20 columns/project;2000 live tasks/project;50 outgoing dependencies/task. No silent truncation of board:
client loads pages, drag only with complete unfiltered/manual view; loaded-only display sorting labelled.
Archived projects are read-only for contributors/tasks/dependencies; manager settings remain authorized.
Delete returns final ProjectItem, then all reads/direct task/child access404. Tasks retained for safe soft delete.
Actual WebSocket transport is NOT enabled: manual refresh now; authenticated ACL-aware rooms/outbox delivery
remain PHASE8 contract, not a fake realtime indicator.


## Действующий Calendar API — PHASE6
Base C=`/organizations/{org}/calendar` (not `/v1`). Same opaque session cookies, CSRF+exact Origin on writes,
Redis120/user/min + configured IP limit, strict shared Zod and64KiB JSON bound. Body `editable`/owner/org IDs
cannot override authorization. Schemas/DTOs `packages/shared/src/calendar-engine.ts`.

| Method | Route | Body / result |
|---|---|---|
| GET | C/items | from/to UTC ISO Z, timeZone IANA, limit1..200(default100), cursor?,projectId? → data,pageInfo |
| POST | C/events | workspaceId,projectId?,title,description?,startsAt,endsAt,timeZone,allDay?,recurrence? → CalendarItem |
| PATCH | C/events/{id} | version,scope,occurrenceStartAt?,title?,description?,startsAt?,endsAt?,timeZone?,allDay?,recurrence? → ok |
| DELETE | C/events/{id} | version,scope,occurrenceStartAt? → ok; SERIES soft-deletes, OCCURRENCE skips |
| PATCH | C/tasks/{id} | same version/scope; startsAt→dueAt, status=TODO/DONE/CANCELED, recurrence?,timeZone?,title?,description? |
| DELETE | C/tasks/{id} | OCCURRENCE only; task SERIES deletion uses normal Task API policy |
| GET/PATCH | C/preferences | own saved timeZone; PATCH `{timeZone}` only; defaultUTC |

scope=`SERIES|OCCURRENCE`; occurrence scope requires original anchor `occurrenceStartAt`, never moved date,
and cannot change recurrence/timeZone. Original anchor must belong to source rule. Task endsAt/allDay and
Event status rejected400. Description max8000, title300, event duration1ms..366days, all-day local midnights,
exclusive end. Task DTO endsAt=startsAt+1ms represents point deadline. DTO includes source,id,occurrenceId,
originalStartAt,startsAt,endsAt,title,description,timeZone,allDay,projectId,workspaceId,version,editable,
recurrence,isException,status?(task). Never trust client editable flag.

Rule `{frequency:DAILY|WEEKLY|MONTHLY|YEARLY,interval:1..52,byWeekday?:[ISO1..7],count?:1..1000,until?:UTCISO}`.
byWeekday only weekly; count and until mutually exclusive; until inclusive and >=source start. DTSTART is first
occurrence/count1 even outside weekday selection. Month31/Feb29 skip absent dates. Persisted rrule field
contains canonical strict JSON, not raw arbitrary RRULE. No BYSETPOS or this-and-future split.

UTC instants authoritative; IANA display and user preference. Compatible DST gaps forward/overlaps earlier;
timed duration actual milliseconds, all-day local calendar-day span preserved through DST. TZ-only series
edit preserves UTC instants. Actual schedule/TZ/rule change clears incompatible exceptions transactionally;
identical resent rule/TZ does not. Other series edits retain exceptions. Original task dueAt edits also clear
anchors; no dueAt excludes source, source CANCELED/deleted excludes instances, template DONE remains explicit
series status. Per-occurrence DONE does not complete original template. Exclusions/overrides persist without
background materialization; moved-in exceptions included and moved-out anchor suppressed.

Half-open `[from,to)` max62days; <=1000 relevant event+task sources,5000 stored source exceptions,20000 expanded
items,10000/source. Exceeding bounds is explicit400 with narrowing guidance, never partial hidden truncation.
Sort startsAt+occurrenceId, cursor actor/range/filter/item-revision fingerprint; stale/foreign cursor400 refresh.
Source locks serialize moves (409 stale); project lock first and board revision bumped for linked writes.
Private workspace/project scope applies to feed and writes. Nonproject workspace event visible to authorized
workspace readers; only creator or org OWNER/ADMIN may edit, GUEST read-only. Project writes CONTRIBUTOR/MANAGER
and active workspace/project access; org OWNER is not a PRIVATE bypass. Same transaction audit+outbox, no dispatch.
Reminders delivery/realtime→PHASE8; Google sync not implemented. No endpoint claims external delivery.


## Действующий Team Workspace API — PHASE7
Полный контракт: `docs/api/team-workspace.md` (organizations, members, invitations, invitee endpoints,
workspaces, audit, notifications). BFF allowlist расширен только этими путями и `/api/context`
(Next route: проверенное переключение организации/пространства).

## Действующий Notifications/Delivery API — PHASE8
Полный контракт: `docs/api/notifications.md`. Realtime реализован как SSE (`/api/realtime` → `/realtime/stream`),
а не WebSocket design contract выше. PHASE7 invitation ответы теперь `delivery: { queued, transport }` /
`noticeQueued` — письма отправляет outbox-dispatcher.

## Действующий AI API — PHASE9
Полный контракт: `docs/api/ai.md` (`/organizations/:id/ai/...`: status, settings, usage, options, генерация предложений,
apply/dismiss). BFF allowlist расширен путём `ai`; таймаут BFF для него 40 с.
