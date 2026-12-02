# TASKFLOW — DEVELOPMENT STATUS

## PHASE6 — CALENDAR
PHASE0–5 одобрены. PHASE6 завершена; PHASE7 НЕ начата, нужно отдельное подтверждение.

### Реализовано
- Real CalendarModule events REST, shared strict Zod and timezone/recurrence engine.
- Actual task deadlines and project-linked source ACL, owner/admin nonproject event policy, GUEST read only.
- DAILY/WEEKLY ISO weekdays/MONTHLY/YEARLY structured subset, interval/count/until; canonical JSON rule.
- Virtual event/task instances with tenant-scoped CalendarException overrides/skips and source versioning.
- Single-occurrence edits vs whole-series schedule edits; moved-in/out exceptions, completion distinct from template.
- UTC persistence, IANA UserSettings timezone, compatible DST; all-day local-day span through spring/fall.
- Day/Week/Month/Agenda, create/edit/skip/delete, jump date/filter, mouse/touch/keyboard drag with rollback/focus.
- Accessible mobile real-count month → full day, contained week scroll, collapsible parameters.
- Six migrations;20261202223000_calendar actually applied on native PG.33 Prisma models.
- Existing authentication/task/projects preserved; atomic audit/outbox, RLS/FKs/IDOR/CSRF/Redis limits.

### Проверки
`docs/checks/phase6/results.tsv`:19 real commands, all exit0: install, validate/generate/deploy/status,
typegen/shared build, typecheck/lint,91 unit(47 shared+12 API+32 web),84 PG integration(16 calendar+68 old),
web/API production builds, API DB-health+web smoke, Redis PONG,27 Playwright(5 new calendar), dependency checks.
102 saved axe reports no violations;114 source PNG (24 new calendar), personally reviewed/refined.
Clean ZIP extraction full replay uses new empty database and all six migrations, independently installed dependencies.

### Ограничения / не проверено
- Calendar query <=62days; page100/default200/max; <=1000 relevant sources,5000 exceptions,20000 expanded
  items (engine10000/source). Explicit400, not silent truncation; stale cursor400 requires refresh.
- Workspace/project selectors expose first50; API feed still covers accessible sources within explicit bounds.
- No arbitrary RRULE/BYSETPOS or this-and-future split. Series schedule changes reset old exceptions.
- No generated task copies or scheduler, reminder delivery/realtime/outbox dispatcher→PHASE8.
- No Google Calendar sync; full workspace/invites→PHASE7; secure attachments→PHASE14.
- Native PostgreSQL15.20/Redis7.0.15 tested. Docker absent: Compose PG18/Redis8 and hosted CI unverified.
  External SMTP/public HTTPS/deployment/backups/full security audit/physical devices unverified; no production claim.
- Prior project board bounds20 columns/2000 tasks; partial/filter/sorted drag disabled; standalone tasks org-shared.
- Worker ws-Q5GEhA9MDgdVk8hQZY4SF6, /workspace/taskflow, feat/phase6 retained; restart native services after pause.
