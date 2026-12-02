# TASKFLOW security model — PHASE 1

## Реальность против плана
**Сейчас проверены:** составные FK, FORCE RLS на 25 таблицах, scoped transaction membership gate,
locks против mid-transaction membership revocation, минимальные server permission predicates,
строгие общие DTO, DB CHECK/UNIQUE, append-only audit trigger, отказ API от DB superuser/BYPASSRLS.
**Ещё не реализованы:** auth/session endpoints, HTTP auth/ACL guards, CSRF/rate-limit middleware,
upload scanner, secrets manager, security headers/CSP, email/OAuth/billing/AI, WS/queues, audit event writer.
Единственный exposed endpoint — SQL-only `/health`; модули домена пусты. Это security design,
не сертификат защищённости готового продукта; полный аудит в PHASE 13.

## Trust boundaries / threat model
- Browser, URL ids, client claims, attachments, provider output и websocket payload — недоверенные.
- Server-verified session -> immutable principal.userId. userId/orgId из тела никогда не principal.
- Tenant — Organization. Workspace/Project visibility — дополнительные ACL внутри tenant.
- Основные угрозы: IDOR/cross-tenant join, mass assignment, session theft/CSRF, XSS/rich content,
  brute force, malicious uploads, AI prompt injection/cost runaway, webhook replay, insider access,
  Redis cache/room key leakage, leaking secrets/PII in logs и unsafe privilege escalation.

## RBAC-матрицы
Organization permissions реально описаны в `organizations/permissions.ts`; окончательные HTTP guards
и resource ACL появятся с соответствующими фазами. Ни один frontend flag не является авторизацией.

| Действие | OWNER | ADMIN | MEMBER | GUEST |
|---|---|---|---|---|
| Org metadata/read own membership | да | да | да | да |
| Org settings | да | да | нет | нет |
| Transfer ownership / delete org / billing | да | нет | нет | нет |
| Invite/manage non-owner members | да | да | нет | нет |
| Назначить/отозвать OWNER | только отдельный transfer flow | нет | нет | нет |
| Audit read | да | да | нет | нет |
| Create workspace | да | да | да | нет |
| Content mutation eligibility | с scoped ACL | с scoped ACL | с scoped ACL | нет |
| Private content read | с scoped ACL | с scoped ACL | с scoped ACL | только явно выданный read |

Org OWNER/ADMIN НЕ получают автоматический доступ к private workspace/project content.
SystemRole.ADMIN — отдельный operations principal: admin endpoints guard, reason + audit;
не автоматический пользователь всех организаций и не RLS bypass. Break-glass только отдельная
privileged операция с коротким сроком, approval/audit, не публичный query flag.

| Scoped действие | Workspace ADMIN | Workspace MEMBER | Workspace VIEWER | Project MANAGER | Project CONTRIBUTOR | Project VIEWER |
|---|---|---|---|---|---|---|
| Workspace settings/membership | да | нет | нет | нет | нет | нет |
| Create project | да | да | нет | нет | нет | нет |
| Read project | все в workspace | visibility/explicit membership | visibility/explicit membership | да | да | да |
| Project settings/membership/columns | да | если project manager | нет | да | нет | нет |
| Task write/move/attachment | да | effective project role | нет | да | да | нет |
| Read/comment | да | effective project role | read only | да | да | read only |
| Remove another user's comment | scoped admin | нет | нет | да | нет | нет |

Workspace-level VIEWER и org GUEST ограничивают права сверху. Сначала org eligibility, затем workspace
access, затем project permission — не простое сложение ролей. ORG visibility доступна ACTIVE non-guest
members; для записи требуется explicit workspace membership. На ORGANIZATION project workspace MEMBER
наследует CONTRIBUTOR, VIEWER — VIEWER; PRIVATE project требует ProjectMember либо Workspace ADMIN.
Guest всегда read-only, даже при ошибочно повышенной локальной роли. Author может редактировать
свой комментарий, только пока сохраняется project write access. Notification — только recipient.

Last OWNER нельзя удалить/понизить/приостановить; ownership transfer — отдельная transaction с
organization FOR UPDATE/advisory lock, проверкой current owner и audit. Database сейчас гарантирует
membership uniqueness, но правило last-owner реализуется сервисом в PHASE 7, не одним FK.

## Tenant isolation, IDOR и RLS
- Каждый tenant FK включает organizationId. FK Task.project, assignee, TaskTag и ProjectMember
  физически не могут указывать в чужую org; более узкие workspace/project joins тоже составные.
- SQL RLS FORCE применяется даже к владельцу таблиц (кроме SUPERUSER/BYPASSRLS). Default без
  `app.organization_id`: чтение скрыто, записи запрещены; user-only directory показывает свои ACTIVE memberships.
- TenantDatabaseService.withOrganization получает verified principal userId + route orgId, задаёт
  оба через parameterized set_config(...,true) внутри Prisma transaction, проверяет active member +
  undeleted org/user с FOR SHARE locks. Callback не вызывается при отказе. Context не протекает в pool.
- RLS org scope не проверяет project ACL/soft-delete и сам по себе не доказывает authenticated identity.
  Backend с правом выполнять SQL может задать произвольные app.* settings. Поэтому запрет raw untrusted
  scope, membership gate и серверные guards обязательны; RLS — дополнительный барьер, не замена auth.
- Resource lookup включает orgId, workspace/project access и deletedAt:null. По известному UUID нельзя
  получить attachment/comment/subtask через обход parent scope. JOIN и nested include под теми же правилами.
- Не использовать root Prisma внутри tenant callback, SET session, global data loaders/cache keys без tenant,
  uncheckedCreateInput из payload, Prisma query objects от клиента. Raw SQL только tagged/parameterized.
- Только own user directory может работать без org context; global User/Session/Account/AuthToken доступны
  только AuthModule и не exposed generic repositories. Первичная org bootstrap создаёт org+OWNER атомарно
  в закрытом authenticated service; общего bypass endpoint/helper нет.

## Credentials, роли DB и локальное окружение
Compose init создаёт отдельный bootstrap admin и NOSUPERUSER/NOBYPASSRLS/NOCREATEDB/NOCREATEROLE
app role; dedicated shadow DB для Prisma. На worker то же проверено нативно.
Runtime отказывается стартовать с SUPERUSER/BYPASSRLS; это проверяется unit-тестом,
фактические свойства native роли — integration-тестом.
Локально app владеет schema (FORCE RLS всё равно действует), но может DDL: это НЕ production least privilege.
Production: отдельные migrator (DDL) / runtime (только нужный DML, без TRUNCATE/DDL/BYPASSRLS),
restricted network, TLS DB, restricted search_path. Runtime audit grants только INSERT/SELECT;
trigger дополнительно блокирует UPDATE/DELETE, но owner/admin может отключить trigger — это privileged путь.
Нельзя использовать `prisma db push` вместо migrations: custom policies/CHECK/trigger живут в SQL.
Не повторно инициализировать существующий Docker volume с удалением данных. При старом superuser
app account администратор должен провести controlled role migration; bootstrap не делает destructive reset.

## Sessions и password design (PHASE 3)
- Opaque random 256-bit session secret в `__Host-taskflow_session`: Secure, HttpOnly, Path=/,
  без Domain; hash/HMAC SHA-256 token at rest, constant-time comparison, rotation при login/privilege changes.
- TTL: idle7 дней, absolute30 дней как начальные CONFIGURABLE security defaults; revoke/logout all sessions,
  password reset revokes existing sessions. Проверка revokedAt/expiresAt + active user на сервере каждый запрос.
- Пароли Argon2id с calibrated work factor; минимум12/максимум128 символов, не логировать/не обрезать молча.
  Ресеты/verification purpose-bound, single-use hashed AuthToken, expiry и transactional use marking.
- Email normalizes lowercase before unique lookup; enumeration-safe register/reset/login responses,
  no account existence leaks, no password/token in logs. Email verification required before sensitive actions.
- SameSite=Lax при same-site app/API; при действительно cross-site cookies — SameSite=None+Secure
  и обязательные CSRF token + Origin/Referer allowlist. Никаких auth tokens в localStorage или URL.
- CSRF: session-bound double-submit/synchronizer token, mutation origin allowlist; GET не меняет состояние.
  Login/logout/reset endpoints тоже учитывают login-CSRF. CORS exact origins, credentials только явно.
- OAuth: verified state + PKCE, issuer/audience/nonce check, no linking accounts by unverified email;
  encrypted provider refresh/access tokens. OAuth ещё не подключён.

## Rate limits / anti-abuse design
Redis atomic per-IP/per-user/per-org limits; доверять X-Forwarded-For только от известных proxy.
| Операция | Начальный настраиваемый предел |
|---|---|
| Login | 5/min/IP и 10/15min/email + progressive delay |
| Register | 5/hour/IP |
| Reset/resend | 3/hour/email + 5/hour/IP, generic response |
| Reads | 120/min/member + bounded pagination |
| Mutations | 60/min/member, дополнительный org quota |
| AI | 10/min/member + tokens/cost/org entitlement budget |
| WS | 5 connections/min/IP, 30 messages/min/socket, 50 rooms/socket |
Это архитектурные defaults, не действующий middleware и не фиксированные тарифные лимиты.
Redis unavailable: auth/mutation/AI fail closed или bounded local emergency limiter; публичный health
не выдаёт private system details. 429 включает Retry-After. Avoid permanent account lockout DoS.

## XSS, headers, uploads и provider security
- Plain text/comment data render escaped React; rich text только allowlist sanitizer, запрет inline HTML.
  Server validation authoritative, Zod и size limits не заменяют sanitization/authorization.
- CSP nonce strategy, HSTS, frame-ancestors none, nosniff, Referrer-Policy и sensitive Cache-Control:no-store
  вводятся с real routes/deployment. Web poweredByHeader уже выключен, но полный headers audit ещё не выполнен.
- Upload максимум10MiB как стартовый configurable security bound; allowlist MIME и расширений,
  проверка magic bytes, checksum, AV/scan/quarantine до READY. Private object storage, UUID keys,
  short-lived signed URL после ACL, Content-Disposition attachment, no HTML/SVG execution, quotas.
  Client MIME/size/fileName не trusted; finalize сверяет фактические object properties.
- Provider credentials encrypted envelope/key-version scheme в server secret manager; Rotation/revoke,
  never NEXT_PUBLIC/env/shared/JSON config/logs. Реальных ключей в этой фазе нет.
- AI: bound input/output/tokens/time/cost; prompt injection считается недоверенным содержимым,
  provider не имеет DB tools и не исполняет команды. Сначала suggestion, пользовательский confirmation,
  затем обычная REST команда со всеми ACL/version checks. Usage/failures accounted, no raw sensitive prompts in logs.
- Billing webhooks: signature + timestamp + durable dedup, compare provider subscription/customer tenant binding;
  no client-controlled paid status. Provider unavailable — честный unavailable, не fake checkout.
- Integration URLs/attachments fetch: SSRF allowlist, block localhost/private/link-local/metadata IP,
  DNS revalidation/redirect bounds/timeouts. SQL всегда parameterized, shell commands из user input запрещены.

## Audit, retention, observability
Audit write в той же transaction, что sensitive mutation; actor берётся из verified membership,
requestId UUID, resource type/id, action allowlist, bounded redacted metadata. Никаких session tokens,
паролей, ciphertext, payment details или полного AI prompt. IP/userAgent hashes с ограниченной retention.
AuditLog trigger реально запрещает UPDATE/DELETE; actor FK tenant-aware.
В append-only логах не хранить PII, чтобы DSR pseudonymization User/Account не требовал переписывать аудит.
Retention/legal hold, hard purge dependencies и encrypted-key erasure — отдельный privileged audited workflow.
Метрики (latency/error/rate limit/queue lag/AI cost) без user secrets, correlation requestId/eventId.
Incident response: revoke sessions/keys, suspend affected membership/integration, export immutable audit,
restore verified backup; backups/TLS/alerts/restore rehearsal — PHASE 14, сейчас не проверены.

## Проверяемые инварианты и оставшиеся риски
Integration-тесты используют реальный PG и rollback fixtures: tenant reads/writes, cross-org FK,
same-workspace/project edges, UNIQUE/CHECK, append-only update/delete, own directory, membership gate,
suspension/deleted org denial. Unit-тесты проверяют DTO и базовые role predicates/startup restriction.
Это не browser penetration test и не доказательство готовой авторизации: HTTP guards/ACL/auth ещё нет.
Перед выпуском: auth/IDOR matrix E2E, cache/WS revocation tests, dependency audit, fuzzing, upload scan,
webhook replay/AI budget tests, DB non-owner grants checks, backups/retention/restore и security review.
