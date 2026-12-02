# Локальная инфраструктура

Из root: `cp .env.example .env`, затем `docker compose up -d --wait`.
Новый volume: init script создаёт отдельную непривилегированную app роль и disposable shadow DB.
POSTGRES_USER — bootstrap administrator; DATABASE_URL — НЕ его credentials. Runtime откажется от
SUPERUSER/BYPASSRLS. Локальная app роль владеет schema для migrations, но FORCE RLS действует и для owner.
Production требует отдельные non-owner runtime/migrator роли и restricted grants (SECURITY_MODEL.md).

Docker отсутствует на текущем worker: Compose PostgreSQL18/Redis8 не запускался. Тот же init script
успешно выполнен нативно администратором PostgreSQL15; роль taskflow проверена без super/bypass/createdb/createrole.
Redis7 отвечает PONG. Для native после pause: `pg_ctlcluster 15 main start`,
`redis-server --daemonize yes --bind 127.0.0.1`.

Bootstrap script — только для локального нового окружения, не production provisioning.
Он не удаляет данные и не меняет пароль/атрибуты уже существующей роли. Старый volume PHASE0 может
иметь app роль с superuser: нужен администратор и controlled role migration, а не удаление volume.
Никогда не запускайте `docker compose down -v` без намерения удалить локальные данные.
Prisma shadow URL никогда не должен совпадать с production/main DB URL.
Backups, TLS, staging/prod grants и deployment остаются PHASE14.
