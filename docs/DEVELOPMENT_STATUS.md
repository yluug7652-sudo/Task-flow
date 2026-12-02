# TASKFLOW — статус разработки

Текущая фаза: **PHASE 0 — инициализация**.

## Реализовано
- pnpm monorepo, Next.js App Router, NestJS, общие TS/ESLint настройки.
- Tailwind CSS и базовая конфигурация shadcn/ui с компонентом Button.
- Prisma 7, адаптер pg, минимальная служебная таблица (не доменная модель).
- Readiness GET /health с реальным SQL-запросом; при ошибке БД — HTTP 503.
- Docker Compose PostgreSQL + Redis, CI workflow, документация.

## Границы
PHASE 1 НЕ начата. Нет domain schema, auth, CRUD, очередей, AI, оплаты.
Redis подготовлен как инфраструктура; приложение пока его не использует.
Стартер-страница не является dashboard. Это не production-ready продукт.

## Проверки
Итоговые команды и результаты — docs/checks/results.tsv; вывод каждой команды — docs/checks/*.log.
Рабочая машина без Docker: PostgreSQL и Redis проверяются нативно.
Workflow CI подготовлен, но не запускался на GitHub (нет подключённого code host).

## Следующий шаг
Остановиться и дождаться подтверждения PHASE 1: архитектура, domain schema, API и security model.

## Совместимость tooling
TypeScript 6.0.3 — последний stable, поддержанный typescript-eslint 8.74.0 (<6.1).
ESLint 10.16.0 с recommended TS + официальными Next core-web-vitals/React Hooks plugins.
Prisma RC 8 не используется. Peer/type/lint проверки не отключены.

## Подтверждённый результат PHASE 0
Все обязательные проверки завершились exit 0, lint без предупреждений.
2 unit-теста пройдены; production HTTP web=200, API=200 с SELECT 1.
При остановленном PostgreSQL API вернул 503 без деталей подключения; после запуска БД восстановился до 200.
Initial migration создана и применена к taskflow; deploy проверен также на пустой taskflow_phase0_verify2.
Redis PING=PONG. Подробности: checks/database-proof.log и checks/health-negative.log.
Предварительные проблемы (peer несовместимость, генерация Prisma после изменения зависимостей,
рабочая директория smoke) исправлены и проверки повторены.
