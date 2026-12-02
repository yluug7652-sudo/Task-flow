# TASKFLOW — статус разработки

**PHASE 1 — ARCHITECTURE завершена. PHASE 2 НЕ начата.**
PHASE 0 одобрена пользователем; перед следующей фазой нужен новый OK.

## Выполнено
- 31 Prisma model: все 24 сущности §8 + 7 вспомогательных/служебных.
- UUID, FK, tenant-composite keys, индексы, UNIQUE, soft delete и versioned aggregates.
- Architecture migration с CHECK, FORCE RLS на 25 таблицах, 27 policies, audit UPDATE/DELETE trigger.
- Реальный TenantDatabaseService: transaction-local context, active membership/user/org checks, FOR SHARE locks.
- Непривилегированная native app роль; разделение bootstrap/app roles и dedicated shadow DB в Compose/CI.
- 16 доменных Nest module boundaries, DatabaseModule и HealthModule; без фиктивных controllers/services.
- Типизированные AiProvider/BillingAdapter interfaces без provider implementations.
- Shared strict Zod contracts: auth, scopes, роли, pagination/errors, задачи/move/upload,
  org/workspace/project/invites, календарь/recurrence/goals, AI/billing/realtime.
- docs/ARCHITECTURE.md, docs/API.md, docs/SECURITY_MODEL.md; README/env/CI обновлены.

## Реальные проверки
`docs/checks/phase1/results.tsv` и отдельные *.log: install/peers/validate/migrate/diff/generate,
typecheck/lint/test/integration/build/smoke/Redis/deprecations. Unit: 11 shared + 4 API.
Integration: 18 PG-тестов, в том числе cross-tenant isolation/FK, workspace/project edges,
CHECK/UNIQUE, audit immutability, directory, membership denial/suspension/deleted org и pool context reset.
Fresh DB replay обеих миграций + integration проверяется отдельно; migration diff — no differences.
Фикстуры rollback, отдельная committed helper fixture удаляется в finally; постоянных тестовых данных нет.

## Важные границы и риски
- Только /health действительно exposed; весь API catalogue/WS contract — design, не готовые routes.
- Нет auth/session HTTP guards, полного workspace/project ACL, CSRF/rate-limit/security-header middleware,
  CRUD, UI-функций, WS gateway, BullMQ worker, оплаты, AI/email/OAuth/storage integrations.
- RLS не аутентифицирует userId и не заменяет ACL: доверенный сервер обязан передавать verified principal.
- Local app schema owner с FORCE RLS — не production least privilege; нужны отдельные runtime/migrator роли.
- SQL custom constraints/policies нельзя восстановить одним schema db push; использовать migrations.
- Docker отсутствует: проверены native PostgreSQL15.20/Redis7.0.15. Compose18/8 и GitHub CI runtime не проверены.
- No code host: локальный отдельный commit и ZIP; no push/PR. Внешние секреты/paid API не нужны сейчас.
- Browser E2E, production security audit, backups/deployment не выполнялись; не production-ready.

## История и продолжение
PHASE0 evidence лежит в docs/checks/ без подпапки; PHASE1 — docs/checks/phase1/.
Worker ws-Q5GEhA9MDgdVk8hQZY4SF6 сохранён; source /workspace/taskflow, branch feat/phase1.
Следующий этап: PHASE2 — дизайн-система/навигация/адаптивность, ТОЛЬКО после подтверждения.
