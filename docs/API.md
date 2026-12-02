# TASKFLOW REST + WebSocket контракт v1

## Что реально работает
**Только GET `/health`** — технический readiness без пользовательских данных.
200 `{"status":"ok","database":"up"}` после SELECT 1; 503 — стандартная sanitized Nest error.
Остальные маршруты и единый error envelope ниже — **design contract, ещё не реализованы**.
Префикс `/v1` будет добавлен бизнес-контроллерам; health остаётся вне него.

## Общие правила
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
API error filter и OpenAPI generation появятся при первых бизнес-контроллерах.

## Каталог запланированных маршрутов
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
| Calendar | GET/POST O/workspaces/{wid}/events; GET/PATCH/DELETE O/events/{eid} | GET requires bounded from/to window (max93 days), TZ; starts<ends |
| Recurrence | POST/GET O/recurrence-rules; PATCH/DELETE .../{rid} | Bounded structured rule -> canonical RRULE; no unlimited expansion |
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
