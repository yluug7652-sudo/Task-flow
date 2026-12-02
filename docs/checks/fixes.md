# Исправления во время проверки

- Latest Prisma — RC: выбран stable 7.10.1 для CLI/client/adapter.
- TS 7 не поддержан typescript-eslint: выбран последний совместимый 6.0.3. ESLint 10 оставлен; устаревшие транзитивные плагины eslint-config-next заменены прямыми официальными Next/React Hooks plugins, без отключения recommended правил.
- pnpm 12 требует allowBuilds вместо устаревшего onlyBuiltDependencies: одобрены только Prisma/engines.
- После изменения @types/node клиент Prisma был повторно сгенерирован, Nest build повторён успешно.
- Smoke запускал Next из root вместо apps/web: исправлен cwd; сохранён предыдущий сбой в *fixed-cwd-failure.log.
- Предварительный lint warning устранён (именованный PostCSS config).
- Конечные результаты — results.tsv, отдельные *.log; первоначальный migrate dev — migrate.log.
