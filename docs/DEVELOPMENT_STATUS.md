# TASKFLOW — DEVELOPMENT STATUS

## PHASE5 — PROJECTS AND KANBAN
PHASE0/1/2/3/4 одобрены. PHASE5 завершена; PHASE6 НЕ начата, нужно отдельное подтверждение.

### Реализовано
- Real project CRUD, description/deadline/privacy/archive, server-computed task progress/activity.
- Explicit workspace list/create prerequisite; one canonical board/project; columns/status/order.
- MANAGER/CONTRIBUTOR/VIEWER, no private-project OWNER/ADMIN bypass, GUEST read-only.
- Existing org user membership by exact email; last-effective-manager guard.
- All direct project-linked task/child routes enforce project ACL, task/project revision and lock order.
- Real paginated board + search/priority filter + labelled loaded-only sorting + accessible mouse/touch/
  keyboard drag; server order, optimistic rollback/conflict409, reload persistence.
- Same-project dependency graph, recursive cycle detection serialized under project lock.
- Standalone attach preserves children/comments/tags; explicit access-change warning.
- Tenant FORCE RLS, scoped FK/IDOR, CSRF/strict shared Zod/Redis limits/atomic audit+outbox.
- Module/UI integrated with previous4 phases. No mock production data and no new dependency.
- Migration20261202210000_projects_kanban actually applied (5 migrations total); native PG/Redis.

### Проверки
docs/checks/phase5/results.tsv and per-command logs: install, Prisma validate/generate/deploy/status,
typecheck/lint,54 unit (18 shared+12 API+24 web),68 PG integration (20 new+48 historical),
production builds, API health live DB query/web HTTP smoke,22 Playwright scenarios.
78 saved axe reports,90 total source PNGs (27 new projects). Screens personally reviewed/refined.
Fresh empty DB migration replay + integration, then clean ZIP extraction install/build/full suite verified.

### Ограничения / не проверено
- 1 board/project,20 columns,2000 live tasks; pages25/default50/max. Partial/filter/sorted view drag
  disabled; card move and page loading remain available. Stale page cursor400 requires refresh.
- Project member must already exist in organization; full invitations/workspace lifecycle→PHASE7.
- No realtime WebSocket or outbox dispatcher: explicit refresh now; delivery/notifications→PHASE8.
- PHASE6 recurrence/calendar/timezones not started. Attachment upload/private storage/AV→PHASE14.
- Docker absent: PostgreSQL15.20/Redis7.0.15 native checks; Compose PostgreSQL18/Redis8 and hosted CI
  not executed here. No external SMTP, public HTTPS, production deployment/backup/pentest certification.
- Standalone tasks remain shared organization records, not private personal tasks.
- Retained worker ws-Q5GEhA9MDgdVk8hQZY4SF6, /workspace/taskflow, feat/phase5.
