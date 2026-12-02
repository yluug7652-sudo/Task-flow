# TASKFLOW

PHASE 0: рабочая техническая основа SaaS, **не готовый продукт**.
Архитектура и бизнес-модули намеренно не реализованы до подтверждения PHASE 1.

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
pnpm build
pnpm check:services
pnpm db:status
```
Service smoke tests start production builds, check HTTP responses, then stop both server processes.
Use idle default ports 3000/4000; manual ports require editing the smoke test.
Output is saved under `docs/checks/`. Full UI/browser QA is not claimed.

## Миграции
`pnpm db:migrate --name <name>` creates/applies a development migration.
`pnpm db:deploy` applies committed migrations without generating a new one.
Prisma CLI loads root `.env` via `apps/api/prisma.config.ts`.
Prisma 7 uses an explicit `@prisma/adapter-pg` runtime adapter.
The only initial table is infrastructure metadata; business schema is PHASE 1.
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
Framer Motion, BullMQ, WebSocket и Playwright не установлены до соответствующих фаз:
в PHASE 0 для них ещё нет потребителей. Базовые unit-тесты используют node:test.
