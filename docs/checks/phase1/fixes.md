# Проверки и исправления PHASE1

- Все модели Prisma валидировались до создания migration; SQL CHECK/RLS/trigger дописаны ДО deploy.
- Prisma pg adapter 7.10.1 возвращает P2039 для CHECK/RLS/trigger errors: negative tests теперь
  проверяют точный SQLSTATE (42501/23514/55000), а не предположительный старый Prisma error code.
  Первоначальный failed output сохранён в integration-initial-expectation-failures.log / error-shapes.log.
- migrate dev --create-only создаёт пустую migration даже без изменений; этот не применённый пустой
  draft удалён. Read-only migrate diff --exit-code подтвердил No difference detected; в history только
  initial infrastructure + architecture, без пустой migration.
- Docker POSTGRES_USER обычно superuser: теперь bootstrap admin отделён от app role. Native role
  реально NOSUPERUSER/NOBYPASSRLS/NOCREATEDB/NOCREATEROLE, API дополнительно проверяет это при старте.
- Нет business endpoints/псевдоуспехов: module boundaries, adapters и route catalogue честно отмечены как design.
