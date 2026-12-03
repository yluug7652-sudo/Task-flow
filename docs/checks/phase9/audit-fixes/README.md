# PHASE9 FINAL AUDIT FIXES — регрессионные проверки

Окружение: worker Debian 12, Node 22, pnpm 12.25.1, PostgreSQL 15, Redis 7 (нативно), ИИ-провайдер — тест-двойник
`scripts/ai-provider-stub.cjs` (реального ключа нет). Exit codes — из `results.tsv` (записаны `run-checks.sh`, не вручную).

| # | Проверка | Команда | Exit | Фактический результат | Лог | Тестов |
|---|---|---|---|---|---|---|
| 1 | Prisma validate | `pnpm --filter @taskflow/api exec prisma validate` | 0 | схема валидна | `validate.log` | — |
| 2 | Prisma generate | `pnpm db:generate` | 0 | клиент сгенерирован | `generate.log` | — |
| — | Статус миграций dev-БД | `pnpm db:status` | 0 | up to date | `migrate-status.log` | — |
| 3 | Shared build | `pnpm --filter @taskflow/shared build` | 0 | tsc без ошибок | `shared-build.log` | — |
| — | Next typegen | `pnpm --filter @taskflow/web exec next typegen` | 0 | ок | `typegen.log` | — |
| 4 | Typecheck | `pnpm typecheck` | 0 | без ошибок | `typecheck.log` | — |
| 5 | Lint | `pnpm lint` | 0 | без ошибок | `lint.log` | — |
| 6 | Unit | `pnpm test` | 0 | все pass | `unit.log` | 146 (shared 63, API 42, web 41) |
| 7 | PostgreSQL integration | `pnpm test:integration` | 0 | 134 pass, 0 fail | `integration.log` | 134 (11 новых) |
| 8 | Playwright E2E | `pnpm test:e2e` | 0 | 37 passed | `e2e.log` | 37 |
| 9 | Production build | `pnpm build` | 0 | API/worker/web собраны | `build.log` | — |
| 10 | Миграции на чистой БД | `bash /workspace/clean-db9f.sh` | 0 | 9 миграций применены на пустую БД, FORCE RLS на `AIUsage`/`AiSuggestion` | `clean-db-migrate.log` | — |
| 11 | Redis/services smoke | `pnpm check:services …`, `redis-cli ping` | 0 / 0 | API+PostgreSQL, Web 200, worker (outbox tick, redis) PASS; PONG | `smoke.log`, `redis.log` | — |
| 12 | git diff --check | `git diff --check && git diff --check 895b950 -- . ':!docs/checks'` | 0 | clean | `diff-check.log` | — |
| 13 | Секреты | `bash /workspace/secret-scan9f.sh` (diff от `895b950` + новые файлы) | 0 | паттернов нет | `secret-scan.log` | — |

Известные ограничения: реальный внешний LLM не вызывался; строка `curl: (7)` в `smoke.log` — ожидание старта API в цикле
готовности (не ошибка); `grep: … input file is also the output` в `secret-scan.log` — скрипт сканирует каталог, куда пишет
собственный лог (на результат не влияет); E2E перезаписали скриншоты и axe JSON PHASE9 в `docs/checks/phase9/` (новый прогон
тех же сценариев). Скрипты clean-db и secret-scan лежат на worker (`/workspace/*.sh`), их тексты — ниже.

```bash
# clean-db9f.sh: CREATE DATABASE taskflow_phase9fix_clean_<ts>; prisma migrate deploy; prisma migrate status;
#                проверка relrowsecurity/relforcerowsecurity для AIUsage/AiSuggestion; count(_prisma_migrations)
# secret-scan9f.sh: запрет .env/.pem/.key/dump.rdb в индексе; grep приватных ключей, sk-…, sk_live_, AKIA, ghp_, xox, smtp-паролей
#                в diff 895b950 + новых файлах; ссылок-приглашений и тестовых AI-ключей в логах/JSON phase9
```
