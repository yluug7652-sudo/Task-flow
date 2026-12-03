# TASKFLOW — DEVELOPMENT STATUS

## Текущее состояние
PHASE0–6 — завершены (PHASE0–5 одобрены). **PHASE7 — Team Workspace: реализована и проверена**
на ветке `feat/phase7` (ожидает подтверждения пользователя). **PHASE8–14 — pending, не начаты.**
PHASE8 начинается только после отдельного подтверждения.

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
