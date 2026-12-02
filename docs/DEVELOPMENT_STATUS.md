# TASKFLOW — DEVELOPMENT STATUS

## PHASE 3 завершена: AUTHENTICATION
PHASE0/1/2 ранее одобрены. PHASE4 не начата; требуется отдельное подтверждение.

### Реально реализовано
- Регистрация User+личная Organization+OWNER membership в одной RLS-scoped transaction.
- Email verification обязателен до login; одноразовые purpose-bound hashed tokens24h/30min.
- Login/logout, idle/absolute sessions7/30days, rotate/revoke/own list/revoke others, reset-all.
- Argon2id64MiB/t3/p1, shared strict Zod, Redis rate limits/backoff, anonymous/session-bound CSRF.
- AuthAudit append-only migration, auth events; no client-supplied principal/roles.
- Public auth UI6 routes + защищённый app shell; `/settings` — реальное управление сессиями.
- Real dev file mail + SMTP adapter; внешняя отправка не настроена/не заявляется.

### Доказательства
`docs/checks/phase3/`: frozen install, Prisma validate/generate/deploy/status, fresh DB replay,
typecheck/lint/unit/integration/build, API+DB/web smoke, Redis, Playwright/axe/screens.
Integration:12 auth HTTP/security +18 tenant DB invariants. Unit:11 shared+9 API+13 web.
Browser:15 сценариев, полный lifecycle и regression PHASE2; 36 saved axe scans +4 overlay scans.
Screenshot review отдельно `visual-review.md`. Tests fail on real regressions; no auth bypass route.

### Осталось/ограничения
- PHASE4 Task Engine и последующие бизнес-модули НЕ реализованы.
- Docker отсутствует; native PostgreSQL15.20/Redis7.0.15 проверены. Compose18/8 и hosted CI не выполнялись.
- SMTP/provider credentials и public HTTPS/TLS/edge rate limiting не настроены. Dev file mail только локально.
- Cookies production policy предусмотрена; локальный браузерный путь HTTP, secure deployment не сертифицирован.
- Future private-resource ACL, строгий nonce CSP, grants/backup/retention/MFA/security audit остаются позже.
- Worker сохранён: ws-Q5GEhA9MDgdVk8hQZY4SF6; source /workspace/taskflow, feat/phase3.
