# TASKFLOW security model — PHASE 8 (история PHASE 6–7 ниже сохранена)

## Реальность против плана — PHASE 6
Реально реализованы auth API/UI, verified principal, request-time route guard, own sessions,
Argon2id, one-time hashed purpose/TTL tokens, CSRF, Redis rate limits, auth audit, scoped org context.
Прежние FORCE RLS25 tables/composite FK/append-only tenant audit продолжают действовать.
AuthAudit — новая глобальная append-only таблица: login failures могут возникнуть без tenant.
Ни один auth audit API не exposed. Файловая почта реально проверена, SMTP только adapter, без live provider.
Также реализованы Task Engine, Projects/Board CRUD и private-resource ACL (нормативная PHASE5 матрица ниже).
Не реализованы: upload scan, OAuth, billing, AI, queues/WS,
production secret manager/least-privilege grants/deploy. Полный аудит остаётся PHASE13.

## Реализованные механизмы auth
- Opaque256-bit secrets; SHA256 hash at rest для Session/AuthToken, unique tokenHash; lookup по hash.
  CSRF token сравнивается timingSafeEqual. Production cookie `__Host-taskflow_session`,
  `__Host-taskflow_csrf`: Secure, HttpOnly, SameSite=Lax, Path=/, без Domain.
  HTTP local dev: `taskflow_session`/`taskflow_csrf`, HttpOnly, Secure=false — только loopback.
  Production startup отказывается от insecure cookies/HTTP origin/file transport.
- 7days idle/30days absolute TTL configurable с верхними bounds; lastSeen обновляется на authenticated request.
  Login/explicit rotate создают новую random secret; предыдущая session при повторном login/rotate отзывается.
  Revoke/logout проверяются в DB на каждом запросе. Reset отзывает ВСЕ сессии.
  Auth-service user row FOR UPDATE сериализует login, rotate, reset, token issuance/consumption.
  Конкурентный replay verification проверен: ровно один200, второй400.
- Argon2id memory64MiB/time3/parallelism1, пароли12..128 символов без silent truncation.
  Dummy hash verify для несуществующего аккаунта; одинаковый401 для password/unverified/unknown.
  Register hash выполняется и для duplicate; register/recovery generic202, email case-normalized.
  SMTP/network timing полностью не выравнивается; это не доказательство отсутствия timing side channels.
- Verification24h/reset30min defaults, SHA256, purpose-bound; conditional usedAt+expiry marking в transaction.
  Resend инвалидирует предыдущий token. New password не подтверждает email автоматически.
  Ссылки используют URL fragment, не query; fragment удаляется UI перед POST, токен только в памяти до ответа.
  GET не подтверждает аккаунт/не сбрасывает пароль, mail scanners не потребляют токен.
- CSRF seed HttpOnly + HMAC(seed, session secret), returned via JSON same-origin; strict exact Origin
  и session-bound token на ВСЕХ POST, включая anonymous login/reset/register.
  CORS exact WEB_ORIGIN + credentials, no trust proxy/X-Forwarded-For.
  Browser использует same-origin Next BFF; он пересылает только cookie/origin/content-type/csrf.
  Allowlist auth/context/tasks/projects/workspaces, никаких arbitrary upstreams. Private layout+Next proxy проверяют auth,
  endpoint authorization остаётся в Nest, не в frontend.
- Redis fixed-window atomic Lua counters, hashed IP/email keys, TTL; fail closed503, 429 Retry-After.
  Login5/min/IP +10/15min/email и bounded progressive delay100..900ms;
  register5/hour/IP +3/hour/email; recovery/resend5/hour/IP +3/hour/email;
  token use20/min/IP; global/member auth reads120/min configurable.
  E2E process явно повышает только IP/member limits до100/2000 для многосценарного прогона;
  production defaults неизменны; login-email real rate-limit тестируется по настоящему порогу10.
- Bootstrap User+org+OWNER+tenant/global audit+token атомарны; scope только generated UUID, без client roles.
  `/organizations/:id/context` передаёт userId только из verified session в TenantDatabaseService;
  HTTP foreign-org/suspension и foreign-session IDOR реально проверены.
- No-store responses; JSON64KiB cap (общий API/BFF); baseline CSP/Referrer-Policy:no-referrer/nosniff/frame DENY.
  React escaping, no raw HTML; CSP пока допускает unsafe-inline для Next hydration/styles.
  Это baseline, не строгий nonce CSP и не завершённый XSS/security audit.
- AuthAudit и AuditLog immutable triggers; success/failure auth actions без email/password/token metadata.
  SMTP TLS validation/requireTLS в production, bounded connect/socket timeouts; live SMTP не проверен.

### Ограничения deployment
Same-origin app/BFF — поддержанная схема. В Nest trust proxy выключен: spoofed forwarded headers
не меняют ключ лимита, но BFF/SSR объединяют IP в loopback bucket. Это консервативно ограничивает throughput;
перед публичным multi-instance запуском нужен audited trusted-edge per-client limiter/forwarding design.
Не включать произвольный trust proxy ради обхода лимита. Redis общий на инстансы, не per-process.
Cookie secure flags тестированы unit, браузерный полный путь — локальный HTTP, не live HTTPS deployment.
SMTP sender/DNS/SPF/DKIM/DMARC, delivery retries, HSTS на TLS edge, strict CSP, password breach checks,
MFA, auth retention/purge и production DB grants не считаются проверенными.
`.local/mail` содержит реальные DEV action links, private0700/files0600, исключена из git/ZIP.
Тестовые аккаунты отдельные @example.test, integration soft-deletes/revokes их; append-only audit остаётся.
Не публиковать mail directory, Playwright storageState или failure traces с cookie.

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

### Действующий scoped доступ PHASE5 (workspace lifecycle — план PHASE7)
Доступ к workspace определяется visibility либо явным WorkspaceMember. Сохранённая workspace role
не даёт неявного project write/private bypass и не заменяет явный ProjectMember.
ORGANIZATION project nonmember — только VIEWER. PRIVATE project — явный ProjectMember.
GUEST всегда read-only независимо от project role. Точная актуальная матрица находится в секции PHASE5.
Авторство продолжает ограничивать изменение/удаление комментария: собственный автор либо org OWNER/ADMIN,
и только при сохранённом project write access. Project MANAGER сам по себе не может менять чужой комментарий.
Notification recipient rules и полное workspace membership management остаются design contract до соответствующих фаз.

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

## Первоначальный session design (история PHASE1; актуальная реализация выше)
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
Auth defaults реализованы выше; Task Engine использует реальные Redis120/min/user + IP limit AUTH_GLOBAL_IP_LIMIT/min. Прочие доменные/AI/WS пределы остаются архитектурным планом, не тарифами.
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
PHASE3 добавляет auth HTTP/browser security tests выше; это не полный penetration test или аудит будущих private-resource ACL.
Перед выпуском: auth/IDOR matrix E2E, cache/WS revocation tests, dependency audit, fuzzing, upload scan,
webhook replay/AI budget tests, DB non-owner grants checks, backups/retention/restore и security review.

Auth tests isolate Redis in unique config-controlled namespaces (TTL cleanup), so integration traffic cannot exhaust browser token buckets. Request headers cannot choose a namespace; no FLUSHDB is used.


## Реально реализованная Task Engine policy — PHASE4

Scope — shared standalone tasks организации, не приватный личный список. `projectId=null`
поддерживается миграцией PHASE4 без скрытого Project/Workspace bootstrap.
Org OWNER не получает private project bypass: detail/child routes проверяют PHASE5 scoped project ACL.
Task/Tag.projectId и TaskTag.projectId стали nullable; ДОПОЛНИТЕЛЬНЫЕ обязательные
FK (organizationId,taskId)/(organizationId,tagId) сохраняют tenant barrier даже при NULL projectId.
Прежние project composite FK остаются; case-insensitive partial UNIQUE защищает standalone tag names.

| Операция standalone | OWNER/ADMIN | MEMBER | GUEST |
|---|---|---|---|
| Читать список/детали/шаги/комментарии/теги | да | да | да |
| Создавать и редактировать задачи/шаги/теги | да | да | нет |
| Удалять задачу | да | только автор | нет |
| Создавать комментарии | да | да | нет |
| Менять/удалять комментарий | да, включая модерацию | только автор | нет |

Роль и actorMemberId берутся из TenantDatabaseService, а не payload. SystemRole.ADMIN
не bypass. Каждый parent lookup включает orgId + deletedAt:null; связанный project дополнительно проверяется по PHASE5 ACL;
каждый child lookup дополнительно taskId. Нет membership403, чужой resource в своей org404.
Suspended membership/deleted user/org блокируются существующим tenant gate.
GUEST UI не показывает write controls, но сервер независимо отклоняет все write methods.

POST/PATCH/DELETE защищены session-bound CSRF + exact Origin. Redis task IP limit проверяется
до session DB lookup; authenticated limit120/min/user, fail closed. BFF не доверяет forwarded IP.
JSON<=64KiB ограничен потоково в BFF и Express parser, Zod strict bounds ниже, SQL parameterized,
comments/plain descriptions рендерятся React escaping без dangerouslySetInnerHTML/Markdown HTML.
Search metacharacters экранированы для literal ILIKE, поля сортировки только allowlist.

Parent FOR UPDATE сериализует metadata/child mutations и удаление; revision увеличивается
каждый раз, stale version409. Audit + outbox атомарны, payload не содержит title/body/PII.
Tag advisory transaction lock сериализует nullable-scope uniqueness без upgrade org SHARE→UPDATE.
Удаление мягкое: дети остаются в БД, но недоступны через удалённого parent; публичного restore/purge нет.
TaskTag detach физически удаляет только связь, это не удаление задачи/комментария.

PG integration проверяет real HTTP RBAC/IDOR/concurrent writes/private-project exclusion/child scope/
soft delete/cursor tampering/tenant FK/audit-outbox/Unicode body caps. Browser проверяет plain-text
XSS, optimistic rollback, unsaved metadata preservation, keyboard/axe. Это не penetration test.
Нет object storage/AV, recurrence worker и realtime; graph engine и project ACL добавлены в PHASE5;
до их фаз соответствующие API не exposed. HSTS/TLS/non-owner DB grants/backup/retention и
production edge limiter остаются обязательными deployment prerequisites.

## Нормативная реализованная project ACL — PHASE5
Эта секция уточняет более раннюю архитектурную матрицу; ни workspace ADMIN, ни org OWNER/ADMIN
не обходят приватный project. Сначала ACTIVE organization membership+undeleted user/org (tenant tx,
FORCE RLS), затем живое workspace (ORGANIZATION либо явный WorkspaceMember), затем project visibility:
PRIVATE → явный ProjectMember; ORGANIZATION → read, nonmember effective VIEWER.
GUEST всегда VIEWER, даже при старом сохранённом MANAGER/CONTRIBUTOR.

| Действие | MANAGER | CONTRIBUTOR | VIEWER / GUEST |
|---|---|---|---|
| Project/board/tasks/children/deps/activity read | да | да | да, только доступный scope |
| Task CRUD, tags/comments/subtasks, drag, dependencies | да | да | нет |
| Metadata/access, columns, members, archive/delete | да | нет | нет |
| Archived task/board/dependency write | нет | нет | нет |
| Manager unarchive/settings | да | нет | нет |

Project/member IDs и роль из URL/клиента не авторитетны. Все старые прямые task detail/child
routes заново проверяют project ACL; скрытая из списка project task не является обходом.
Frontend SSR также получает реальную роль (не доверяет `?role=`). После удаления project ответы404,
даже если child UUID известен. Stale/foreign resource IDs не раскрывают содержимое.
Запись: project lock FIRST → task lock → повторная проверка aggregate/task version. Attach
берёт writable target project lock + standalone task lock, проверяет автора/admin и taskVersion;
дети/теги/комментарии сохраняются, UI явно предупреждает об изменении доступа.
Мягкое удаление задачи удаляет её dependency edges в той же tx. Same-project graph mutation
serializes on project lock; recursive UNION scoped по org/project запрещает self/long/concurrent cycle.
Every board/task change increments project revision; same-version concurrent reorder даёт один200/один409.
Последний эффективный ACTIVE non-GUEST manager не удаляется/не понижается; stale guest не блокирует cleanup.
Audit/outbox атомарны, без title/body/email payload; activity не имитируется. Dispatcher ещё не запущен.
DB indexes покрывают live board/order, live project list, resource activity и dependency graph.
Project listing batches role/counts + done groupBy, без N+1. Max2000 live tasks ограничивает reorder work.
Новые20 PG HTTP регрессий +48 исторических: tenant/role/IDOR, guest, suspension, private workspace,
ACL every child, attach, cycles/races, status mapping, stale pagination, CSRF,120-per-user rate limit,
RLS/transactional audit. Это regression evidence, не внешний pentest и не production certification.


## Реализованный Calendar ACL и безопасность — PHASE6
- Authenticated membership/active user/org verified by TenantDatabaseService transaction; no root tenant query.
- Calendar feed intersects undeleted workspace visibility/membership and projectScope on every source.
  Nonparticipant PRIVATE project absent404 even for organization OWNER. Task deadlines reuse project ACL.
- Writes require non-GUEST writer. Project event/task needs CONTRIBUTOR/MANAGER, nonarchived project;
  organization-shared workspace event creator or org OWNER/ADMIN. VIEWER only reads. Preference target is
  session user only; overposted userId/orgId/ownerMemberId/unknown fields rejected, never used for authority.
- CalendarException tenant composite FK to exactly one Event/Task, original timestamp unique per source,
  positive range checks, FORCE RLS with transaction organization context. Indexes support source/range access.
- Project FOR UPDATE first, then event/task FOR UPDATE, re-read ACL and version; concurrent/stale changes409.
  Source and project revision, redacted AuditLog and OutboxEvent atomic; failure writes none. No dispatch yet.
- Exception edit verifies original occurrence membership in bounded recurrence engine. Exclusions cannot
  resurrect via unrelated metadata edit; moved-in/out independently scoped; source deletion/cancel hides all.
- Strict Zod scope/timezone/UTC/rule bounds and merged final interval/all-day validation, no arbitrary RRULE.
  Explicit62day/1000source/5000exception/20000expanded caps, paginated100(default)/200(max); no silent drop.
- Same CSRF/exact Origin/rate limits/64KiB body policies as other domain controllers. React text, no HTML
  recurrence eval, no client-owned ACL. SMTP/Google/provider secrets not needed or placed in browser.
-16 real HTTP/PG integration scenarios cover ACL/IDOR/RLS/foreign FK/CSRF/version races/stale cursors/caps,
  DST/all-day62day bounds/exception semantics. Browser touch/keyboard/rollback checked separately.
- No full penetration test/physical-device/production least-privilege certification claim; PHASE13/14 remain.


## PHASE7 Team Workspace — реализованная модель
Нормативная матрица и решения: `docs/security/permissions-matrix.md`. Кратко: роли OWNER/ADMIN/MEMBER/GUEST
проверяются на сервере на каждом endpoint и объекте; ADMIN управляет только MEMBER/GUEST и не назначает ADMIN;
OWNER меняется только атомарной передачей; последний владелец/руководитель/админ приватного пространства защищён.
Приглашения: 256-bit токен, в БД SHA-256, fragment-ссылка, TTL 7 дней, одноразовое транзакционное идемпотентное
принятие только подтверждённым совпадающим email, ротация при повторе, Redis-лимиты, отсутствие enumeration.
Удаление/деактивация участника прекращает доступ немедленно (ACTIVE-only tenant gate) и снимает
workspace/project membership. RLS дополнена политикой `invitee_directory`; FORCE RLS сохранена на всех таблицах.
Audit append-only, без email/токенов в metadata. Проверено 15 PG integration + 5 E2E сценариями; это не pentest.

## PHASE8 Notifications & Background Delivery — реализованная модель
- Центр уведомлений: каждая выборка/мутация ограничена `recipientId = membership.id` вызывающего внутри RLS
  tenant-контекста; чужой id → 404 (нельзя отличить от отсутствующего), чужая организация → 403. CSRF+Origin
  на мутациях, лимиты: общий 120/мин/пользователь, read-all 30/мин, настройки 30/час, retry 30/час.
- Ссылки в уведомлениях — только allow-list внутренних путей (`safeNotificationLink`); payload наружу не
  отдаётся; заголовки — без email/секретов; outbox payload — только `{kind}`.
- Комментарий уведомляет только ACTIVE участника, который видит задачу; напоминания строятся через ACL
  календаря от имени получателя; отправка письма повторно проверяет членство, подтверждённый email и настройки.
- Письма: plain-text, только заголовок + название организации + ссылки в приложение; тело комментария/описание
  задачи не отправляются. Лимит `NOTIFICATION_EMAIL_HOURLY_LIMIT`/пользователь/час (Redis); при недоступности
  Redis письмо откладывается ретраем (fail-closed для лимита), in-app доставка не страдает.
- Worker RLS: скоупы `app.worker_scope` действуют только БЕЗ `app.organization_id`; `outbox-dispatcher` —
  SELECT/UPDATE OutboxEvent (без INSERT/DELETE), `reminder-scheduler` — SELECT id живых организаций; прочие
  таблицы без tenant-контекста невидимы (проверено интеграционным тестом). Устанавливает их только код worker.
- Realtime: SSE только для валидной сессии (IP/пользователь лимиты, cap потоков), перепроверка сессии каждые
  `REALTIME_REVALIDATE_MS` и закрытие при отзыве; события без содержимого; канал — userId, без org-широких комнат.
- Логи worker структурированы и content-free (id/type/attempt/code); коды ошибок — машинные (`MAIL_ECONNREFUSED`),
  без текста провайдера и адресов (проверено: адреса/ссылки-токены отсутствуют в логах).
- Остаточные риски: worker-скоупы опираются на тот же app-роль (нет отдельной DB-роли worker — рекомендация
  PHASE13/14); окно «письмо отправлено, но SENT не зафиксирован» при падении процесса → возможен дубль письма
  приглашения (ссылка в предыдущем станет недействительной); SMTP-провайдер не проверен вживую.

## PHASE9 — TASKFLOW AI
- Ключ провайдера только в env API; браузер общается с ИИ лишь через BFF → API. Логи AI — одна content-free JSON-строка на вызов.
- Prompt injection: данные пользователя только JSON внутри `<untrusted_data>` с экранированным `<`; системные правила
  фиксированы; у модели нет инструментов; ответ — строгая схема; ссылки на задачи перепривязываются к доступному контексту.
- Ничего не меняется без явного подтверждения автора предложения; применение — через существующие сервисы и их права.
- Tenant isolation: контекст только через `projectScope`/`accessProject`/`TasksService.find`/`CalendarService.list` под FORCE RLS;
  вложения в модель не передаются; для инсайтов — только агрегаты.
- Лимиты: Redis-лимит генераций в минуту, месячные лимиты тарифа и дневной лимит участника (race-safe), бюджет в USD.
- Матрица прав — `docs/security/permissions-matrix.md` (раздел PHASE9), угрозы — `docs/security/ai-threat-model.md`.
