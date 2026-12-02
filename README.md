# TASKFLOW

PHASE 2: дизайн-система и app shell поверх архитектурного фундамента, **не готовый продукт**.
Навигация и `/design-system` работают; бизнес-функции показывают честные пустые состояния.
PHASE 3 (аутентификация) НЕ начата и требует отдельного подтверждения.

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
# Two terminals:
pnpm --filter @taskflow/api start
pnpm --filter @taskflow/web start
```
Web: http://127.0.0.1:3000; API: http://127.0.0.1:4000/health.
Health returns `{"status":"ok","database":"up"}` only after a real SQL query.
No sign-up, user data or external paid services exist at this phase.

## Разработка
```bash
pnpm --filter @taskflow/shared build
pnpm dev  # Next.js dev server + NestJS watch server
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
Production auth, RBAC, rate limits, deploy, backups and security audit belong to later phases.
No AI/email/billing/OAuth credentials are needed now.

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

## PHASE 1: архитектура и важные изменения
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


## PHASE 2: дизайн-система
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
