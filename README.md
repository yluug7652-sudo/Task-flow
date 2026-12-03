# TASKFLOW

PHASE 6: реальный календарь и повторы поверх проектов/канбана, Task Engine и Quiet Current UI.
Это **не готовый продукт**. Реализованы задачи/подзадачи/теги/комментарии, проекты/участники/
колонки/прогресс/зависимости, календарь Day/Week/Month/Agenda, повторы и доступный перенос. Следующие модули ещё недоступны.

Дизайн: [DESIGN.md](DESIGN.md) → [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).

## Требования
- Node.js 22 LTS (>=22.12), Corepack, pnpm 12.25.1.
- Docker Engine + Compose v2 либо локальные PostgreSQL и Redis.

## Быстрый старт
```bash
corepack enable
corepack prepare pnpm@12.25.1 --activate
cp .env.example .env
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:deploy
pnpm build
# Three terminals (PHASE8: the background worker delivers mail, reminders and realtime events):
pnpm --filter @taskflow/api start
pnpm start:worker
pnpm --filter @taskflow/web start
```
Web: http://127.0.0.1:3000; API: http://127.0.0.1:4000/health.
Health returns `{"status":"ok","database":"up"}` only after a real SQL query.
Start at http://127.0.0.1:3000/register. Open the real verification link in `.local/mail/*.json`, then log in. This is local file delivery, NOT external email.

## Разработка
```bash
pnpm --filter @taskflow/shared build
pnpm dev  # Next.js dev server + NestJS watch server
pnpm dev:worker  # second terminal, after the first API build: outbox dispatcher + reminders (node --watch)
```
NestJS watch recompiles/restarts the API. PostgreSQL/Redis must already be running.
If shared contracts change, rebuild `@taskflow/shared`.

## Проверки
```bash
pnpm db:generate
pnpm --filter @taskflow/shared build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration  # real PostgreSQL, transactional rollback fixtures
pnpm build
pnpm check:services
pnpm --filter @taskflow/web exec playwright install --with-deps chromium
pnpm test:e2e  # production web, Chromium + axe + screenshots
pnpm db:status
```
Service smoke tests start production builds, check HTTP responses, then stop both server processes.
Use idle default ports 3000/4000; manual ports require editing the smoke test.
Smoke output defaults to `docs/checks/current/`; pass a directory as a positional argument to keep phase evidence. PHASE 2 browser evidence: `docs/checks/phase2`; Chromium only, not full cross-browser or screen-reader certification.

## Миграции
`pnpm db:migrate --name <name>` creates/applies a development migration.
`pnpm db:deploy` applies committed migrations without generating a new one.
Prisma CLI loads root `.env` via `apps/api/prisma.config.ts`.
Prisma 7 uses an explicit `@prisma/adapter-pg` runtime adapter.
The full PHASE 1 schema is documented in docs/ARCHITECTURE.md.
Never use `migrate reset` against data you need.

## Структура
`apps/web` — Next.js; `apps/api` — NestJS/Prisma;
`packages/shared` — Zod contracts; `packages/config` — TS/ESLint;
`infrastructure` — local services; `.github/workflows` — CI;
`scripts` — service smoke; `docs` — status and evidence.

## Окружение и безопасность
Every implemented environment variable is explained in `.env.example`.
Local sample credentials are public examples, not production secrets.
Never commit `.env`, use these credentials in production, or expose DB/Redis ports.
Docker images/CI execution have not been verified on the initial worker: Docker absent.
Native PostgreSQL 15/Redis 7 are used there. API CORS uses one explicit origin.
Auth/CSRF/Redis limits and task/project/calendar RBAC/ACL are implemented. Deployment, backups and full security audit remain later phases.
No AI/billing/OAuth credentials needed. Local file mail needs no key; production requires real SMTP_URL/sender and HTTPS/Secure cookies.

## Продолжение на worker
Worker id: `ws-Q5GEhA9MDgdVk8hQZY4SF6`; source: `/workspace/taskflow`.
After pause/resume, restart native services:
`pg_ctlcluster 15 main start` and `redis-server --daemonize yes --bind 127.0.0.1`.
Then use commands above. The delivered zip excludes dependencies/build caches/local `.env`;
copy `.env.example` again after extraction. Git history is included.

## Версии и совместимость
Версии зафиксированы точно в package.json и pnpm-lock.yaml; снимок npm registry —
`docs/checks/registry-versions.json`. На дату установки Prisma latest указывал RC 8,
поэтому CLI/client/adapter используют стабильную 7.10.1.
Последний стабильный TypeScript, поддержанный typescript-eslint 8.74.0 (<6.1), — 6.0.3,
не несовместимая 7.0.2. `@types/node` — последняя 22.x под runtime Node 22, а не 26.x.
ESLint 10.16.0 использует recommended TS, официальный Next core-web-vitals и React Hooks rules.
Не используем eslint-config-next, т.к. его транзитивные плагины пока требуют ESLint <=9;
так избегаем deprecated ESLint 9 и не отключаем проверки peers или lint.
В PHASE 2 установлены Framer Motion, cmdk, Manrope, Vitest/Testing Library и Playwright/axe.
BullMQ и WebSocket transport остаются будущими фазами. Shared/API unit используют node:test;
web — Vitest/jsdom. Все прямые версии: `docs/DEPENDENCIES.md`.

## PHASE 1: архитектура и важные изменения (история)
- `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/SECURITY_MODEL.md`: design contracts и границы реализации.
- 31 Prisma model, composite tenant FK, FORCE RLS на Organization и 24 tenant-таблицах.
- Только `/health` реально exposed; доменные модули пока без контроллеров.
- Bootstrap DB admin и приложение теперь РАЗНЫЕ роли. Никогда не используйте SUPERUSER/BYPASSRLS в DATABASE_URL.
- Новый локальный Compose volume получает app role/shadow DB из init script; старый volume автоматически
  не переинициализируется. Не удаляйте volume: controlled role migration выполняет DB administrator.
- Prisma migrate dev использует SHADOW_DATABASE_URL (выделенная disposable shadow DB).
- Не `db push`: оно не восстанавливает custom RLS/CHECK/audit trigger; используйте committed migrations.
- `TenantDatabaseService` проверяет active membership внутри RLS-scoped transaction; для private
  workspace/project нужны будущие resource ACL. Auth/CSRF/rate limits ещё не реализованы.
- `docs/checks/phase1` — реальные логи текущей фазы; `docs/checks` без подпапки — исторические PHASE 0.


## PHASE 2: дизайн-система (история)
- `apps/web/src/app/globals.css` — единственный источник токенов.
- `apps/web/src/components/ui/` — shadcn-style компоненты поверх Radix, cmdk, Framer Motion.
- `/` — честное состояние приложения; `/design-system` — интерактивная витрина.
- Sidebar/topbar/mobile drawer/bottom-nav; Ctrl K или ⌘K открывает все разделы.
- Доступны все §6 routes, но без auth/CRUD/API данных. Формы витрины — только local state.
- Только dark theme; self-hosted Manrope, внешние font/avatar requests не нужны.
- `pnpm test` включает web; `pnpm test:e2e` проверяет 1440/834/390, axe, клавиатуру,
  реальные клики, focus restoration и reduced motion. Скриншоты: `docs/checks/phase2/screens`.
- Для чистого checkout: `pnpm install --frozen-lockfile && pnpm db:generate && pnpm build`;
  затем browser install и `pnpm test:e2e`. Typecheck с Next types выполняется после generate/build.


## PHASE 3: authentication workflow
- Public `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/resend-verification`.
- Все app routes требуют verified server session. `/settings`: own session list, rotate, revoke, logout.
- Browser `/api/auth/*` → same-origin Next BFF → private Nest `/auth/*`.
  Direct API expects explicit Origin + CSRF on every POST. No test bypass endpoints.
- Use **127.0.0.1**, not localhost: WEB_ORIGIN must exactly match, without trailing slash/path.
- Development email: private `.local/mail/*.json` (contains real local single-use action links).
  Verification/reset links use fragments; open in browser then explicitly confirm.
  Never commit/serve mail or `.local/e2e-state.json`. ZIP excludes them.
- Production: MAIL_TRANSPORT=smtp, SMTP_URL from provider secret manager, MAIL_FROM verified sender,
  WEB_ORIGIN=https://your-app, AUTH_COOKIE_SECURE=true; API refuses insecure/file-mail production startup.
  SMTP TLS transport is implemented, NOT live-provider verified; no production deployment claim.
- Redis required; auth fails closed if unavailable. Behind BFF IP counters conservatively share loopback;
  do not enable untrusted proxy headers; see SECURITY_MODEL deployment limitations before public launch.
- Tests require idle3000/4000/4100. Integration starts real API4100. Playwright starts API4000+web3000,
  authenticates a real test identity through real file email, then runs auth + all previous UI regressions.
  Test subprocess raises IP/member limits only (production defaults unchanged); email10/15min limit tested.
- Auth integration fixtures soft-delete/revoke; immutable audit intentionally remains in dev DB.
  Test filenames/data are not production mocks. No password, raw session token or mail content in report artifacts.

Auth tests isolate Redis in unique config-controlled namespaces (TTL cleanup), so integration traffic cannot exhaust browser token buckets. Request headers cannot choose a namespace; no FLUSHDB is used.


## PHASE4: Task Engine (история; PHASE5 расширяет scoped доступ)
`/tasks`: real shared organization tasks, quick create, detail sheet, status/priority/deadline,
subtasks, tags, comments, search/filter/sort/keyset pagination, soft delete, audit/revision conflicts.
POST/PATCH/DELETE are CSRF protected; API contract: docs/API.md, access matrix: SECURITY_MODEL.md.
Standalone tasks do NOT require creating a dummy Project; project-linked tasks now use the PHASE5 scoped ACL on every detail/child route.
No seed/demo records in app. Tests create clearly isolated actual fixtures through auth/API/UI.
47 unit +48 PG integration +18 Playwright; logs/screens under docs/checks/phase4.
No new dependency required. JSON body cap64KiB. API ports integration4100(auth) +4200(tasks).
Attachments → PHASE14 secure storage/scan; dependencies implemented in PHASE5; recurrence rules implemented in PHASE6 as virtual occurrences + persisted exceptions;
execution/reminders → PHASE8. No fake delivery or generated task copies.

## PHASE5: проекты и канбан
`/projects` — реальный список и создание; сначала явно создайте пространство.
`/kanban` — выбор проекта; `/projects/{id}?org={org}` — его каноническая доска.
Одна доска на проект, до20 колонок и2000 активных задач. API pages25/default50/max.
MANAGER/CONTRIBUTOR/VIEWER; приватный проект требует явного участия, без OWNER bypass.
Участник добавляется по точному email уже существующего пользователя организации; внешний invite→PHASE7.
Мышь/тач: ручка карточки. Клавиатура: Space→стрелки→Enter, Escape отменяет.
При фильтре/неручной сортировке/неполной странице drag отключён; перенос доступен в карточке.
Порядок хранится сервером, stale version409 откатывает оптимистичный UI. Загрузите остальные страницы
или обновите доску после400 stale cursor. Сортировка по названию/приоритету/сроку — загруженные записи.
Зависимости только внутри проекта; циклы проверяются транзакционно. Связанная полная карточка
поддерживает прежние шаги/теги/обсуждения; project role проверяется заново сервером.
Прогресс считает все живые задачи, не только загруженную/отфильтрованную страницу.
WebSocket/outbox dispatcher ещё нет: обновление вручную, realtime delivery→PHASE8.
68 PG integration,54 unit и22 browser сценария — финальные логи `docs/checks/phase5/`.
Новые direct dependencies не нужны. Все5 миграций реально применены; отдельная clean ZIP replay проверка.
Интеграции используют4100/4200/4300, browser/smoke —3000/4000. Все тесты создают уникальные реальные
fixtures. Browser member prerequisite использует runtime PG role + transaction-local tenant context;
это test-only setup, не публичный endpoint/обход RLS, и не требует DB superuser.


## PHASE6: календарь и повторения
`/calendar`: Day/Week/Month/Agenda; real events + Task.dueAt deadlines, project-filtered access,
UTC storage/IANA display and saved user TZ. Create event after explicit workspace creation in Projects.
Click a task deadline to configure recurrence or edit/complete/skip an occurrence. Existing normal task
editor remains canonical for task CRUD; recurring instances are virtual, not new Task rows.
Daily/weekly ISO weekday/monthly/yearly supported structured subset; interval1..52, count1..1000 OR until.
Monthly31/yearlyFeb29 skip invalid dates. DST gaps shift forward, overlaps choose earlier instant.
Timed events retain actual duration; all-day events retain local calendar-day span across DST.
One occurrence move/edit creates exception; schedule/rule/TZ series changes reset incompatible exceptions.
TZ-only series changes preserve stored UTC instants; submitted UTC timestamps are authoritative.
Mouse/touch handle or Space→arrows(days/hours)→Enter, Escape cancel; precise edit form also available.
Mobile month shows real per-day counts leading to full day; parameters collapse accessibly; week scrolls
inside its region. Keyboard focus returns after refetch/rollback. View calendar in your TZ, series editing
uses the series TZ. No Google sync, reminders delivery/outbox dispatch→PHASE8. PHASE7 not started.
New stable dependency @js-temporal/polyfill0.5.1 (jsbi4.3.2); Next serverExternalPackages preserves supported
CommonJS package loading, preventing Turbopack JSBI interop failure; actual browser functions verified.
Evidence `docs/checks/phase6/`:91 unit/84 PG integration/27 browser,102 zero-violation axe,114 source PNG.


## PHASE7 — Team Workspace
Раздел «Команда» (`/workspace`): участники, приглашения, рабочие пространства, настройки и журнал аудита;
переключатели организации и пространства — в боковой панели; приглашения принимаются по ссылке `/invite#…`
или в «Мои приглашения» (`/invitations`). Новые необязательные переменные `.env`:
`INVITATION_TTL_SECONDS` (по умолчанию 604800) и `INVITATION_TOKEN_IP_LIMIT` (20/мин).
После обновления: `pnpm db:deploy` (миграция `20261203090000_team_workspace`). В dev письма-приглашения
пишутся в `.local/mail` (не публикуйте каталог: в ссылках есть токены). Статус: `docs/DEVELOPMENT_STATUS.md`.

## PHASE8 — уведомления и фоновая доставка
- Отдельный процесс `pnpm start:worker` (dev: `pnpm dev:worker`): outbox-dispatcher (письма-приглашения,
  письма-уведомления, realtime-события) и планировщик напоминаний; health: `http://127.0.0.1:4010/health`.
  Без worker приглашения и уведомления сохраняются, но письма и напоминания не уходят (`deliveryStatus=PENDING`).
- Центр уведомлений `/notifications`, колокольчик с live-счётчиком (SSE через `/api/realtime`), настройки
  `/settings/notifications`, состояние доставки для OWNER/ADMIN — «Команда → Доставка».
- После обновления: `pnpm db:deploy` (миграция `20261204090000_notifications_delivery`). Новые необязательные
  переменные — в `.env.example` (секция PHASE8: OUTBOX_*, REMINDER_*, NOTIFICATION_EMAIL_HOURLY_LIMIT, REALTIME_*, WORKER_HEALTH_PORT).
- `pnpm test:integration` теперь запускает файлы последовательно (`--test-concurrency=1`): тесты PHASE8 сами
  поднимают процессы worker (в т.ч. с намеренно сломанным SMTP) и не должны конкурировать за общий outbox.

## PHASE9 — TASKFLOW AI
- Раздел `/ai` (план дня, задачи из текста, разбивка на подзадачи, приоритеты, умное расписание, ассистент проекта,
  инсайты) и `/settings/ai` (вкл/выкл для организации, лимиты, расход). Любое изменение — только после выбора
  действий и подтверждения в диалоге.
- После обновления: `pnpm db:deploy` (миграция `20261205090000_taskflow_ai`).
- Без ключа (`AI_PROVIDER=none`, по умолчанию) работают функции на правилах. Для модели задайте в `.env` API:
  `AI_PROVIDER=openai-compatible`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` (секция PHASE9 в `.env.example`).
  Ключ никогда не попадает в браузер и логи.
- Тесты используют локальный тест-двойник провайдера `scripts/ai-provider-stub.cjs` (поднимается integration-тестом
  и Playwright автоматически); реальный внешний провайдер в этой среде не проверялся.
