# TASKFLOW dependency inventory — PHASE 6 (PHASE7–8: без новых зависимостей)

Exact direct versions from package manifests; lockfile records transitive packages.

## package.json

| Package | Version | Kind |
|---|---|---|
| `@eslint/js` | `10.0.1` | devDependencies |
| `@types/node` | `22.20.7` | devDependencies |
| `eslint` | `10.16.0` | devDependencies |
| `typescript` | `6.0.3` | devDependencies |
| `typescript-eslint` | `8.74.0` | devDependencies |

## apps/api/package.json

| Package | Version | Kind |
|---|---|---|
| `@nestjs/common` | `12.6.3` | dependencies |
| `@nestjs/config` | `12.1.1` | dependencies |
| `@nestjs/core` | `12.6.3` | dependencies |
| `@nestjs/platform-express` | `12.6.3` | dependencies |
| `@prisma/adapter-pg` | `7.10.1` | dependencies |
| `@prisma/client` | `7.10.1` | dependencies |
| `@taskflow/shared` | `workspace:*` | dependencies |
| `argon2` | `0.45.2` | dependencies |
| `class-transformer` | `0.5.1` | dependencies |
| `class-validator` | `0.15.1` | dependencies |
| `express` | `5.3.0` | dependencies |
| `nodemailer` | `10.6.2` | dependencies |
| `pg` | `8.23.1` | dependencies |
| `redis` | `6.4.0` | dependencies |
| `reflect-metadata` | `0.2.2` | dependencies |
| `rxjs` | `7.8.2` | dependencies |
| `zod` | `4.6.7` | dependencies |
| `@nestjs/cli` | `12.0.15` | devDependencies |
| `@taskflow/config` | `workspace:*` | devDependencies |
| `@types/express` | `5.0.6` | devDependencies |
| `@types/nodemailer` | `8.0.2` | devDependencies |
| `@types/pg` | `8.23.1` | devDependencies |
| `dotenv` | `18.0.10` | devDependencies |
| `prisma` | `7.10.1` | devDependencies |

## apps/web/package.json

| Package | Version | Kind |
|---|---|---|
| `@fontsource-variable/manrope` | `5.3.0` | dependencies |
| `@taskflow/shared` | `workspace:*` | dependencies |
| `class-variance-authority` | `0.7.1` | dependencies |
| `clsx` | `2.1.1` | dependencies |
| `cmdk` | `1.1.1` | dependencies |
| `framer-motion` | `14.14.0` | dependencies |
| `lucide-react` | `1.86.0` | dependencies |
| `next` | `16.5.0` | dependencies |
| `radix-ui` | `1.8.1` | dependencies |
| `react` | `19.3.1` | dependencies |
| `react-dom` | `19.3.1` | dependencies |
| `tailwind-merge` | `3.7.3` | dependencies |
| `zod` | `4.6.7` | dependencies |
| `@axe-core/playwright` | `4.14.1` | devDependencies |
| `@next/eslint-plugin-next` | `16.5.0` | devDependencies |
| `@playwright/test` | `1.65.2` | devDependencies |
| `@tailwindcss/postcss` | `4.3.5` | devDependencies |
| `@taskflow/config` | `workspace:*` | devDependencies |
| `@testing-library/jest-dom` | `8.0.0` | devDependencies |
| `@testing-library/react` | `16.3.3` | devDependencies |
| `@testing-library/user-event` | `14.6.14` | devDependencies |
| `@types/react` | `19.3.3` | devDependencies |
| `@types/react-dom` | `19.3.0` | devDependencies |
| `@vitejs/plugin-react` | `6.3.1` | devDependencies |
| `axe-core` | `4.14.1` | devDependencies |
| `eslint-plugin-react-hooks` | `7.1.1` | devDependencies |
| `jsdom` | `31.0.1` | devDependencies |
| `tailwindcss` | `4.3.5` | devDependencies |
| `vitest` | `5.1.2` | devDependencies |

## packages/shared/package.json

| Package | Version | Kind |
|---|---|---|
| `@js-temporal/polyfill` | `0.5.1` | dependencies |
| `zod` | `4.6.7` | dependencies |
| `@taskflow/config` | `workspace:*` | devDependencies |

## packages/config/package.json

| Package | Version | Kind |
|---|---|---|

## PHASE8 note
Новых пакетов нет (lockfile не изменён). Оценён `bullmq@6.7.10`: транзитивно `node-abort-controller@3.1.1`
(deprecated) и build-скрипт `msgpackr-extract` — отклонён; очередь реализована на PostgreSQL outbox,
Redis-клиент — существующий `redis@6.4.0` (pub/sub, лимиты).
