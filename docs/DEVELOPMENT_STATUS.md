# TASKFLOW — DEVELOPMENT STATUS

## PHASE4 — TASK ENGINE
PHASE0/1/2/3 ранее одобрены. PHASE5 НЕ начата, требуется отдельное подтверждение.

### Реализовано
- Standalone shared organization tasks; nullable projectId без фиктивных projects/workspaces.
- Real REST list/create/detail/update/soft-delete; title/description/status/priority/deadline.
- Subtask CRUD/status, case-insensitive organization tags attach/filter/detach, comment CRUD.
- Zod strict validation, keyset pagination25/default50/max, search/filter/sort, bounded children.
- Tenant RLS + ACTIVE membership + server RBAC + parent/child scoped IDOR checks.
- Aggregate version + parent locks, concurrent conflict409, transactional AuditLog/OutboxEvent.
- Accessible real UI list/quick-create/detail sheet; empty/loading/error/retry/draft guard,
  optimistic completion rollback, desktop/tablet/mobile. No mock records in production.
- PHASE3 authentication retained. Native PG/Redis; migration actually applied.

### Проверки и доказательства
`docs/checks/phase4/`: final commands/results.tsv, unit47 (16 shared+12 API+19 web),
PG integration48 (12 auth+18 tasks+18 existing invariants), browser18 (15 previous+3 tasks).
Axe51 saved reports +4 overlay scans;21 new task screenshots, visual review recorded.
Fresh database replay and clean extraction verification accompany delivery.

### Отложено/не проверено
- PHASE5 projects/Kanban + project ACL/dependencies; PHASE6 recurrence rules/timezones;
  PHASE8 recurrence execution/notifications/outbox dispatch. No task scheduling worker yet.
- Attachments require private storage, magic-byte validation/quarantine/scan; planned PHASE14
  before public deployment, not implemented as unsafe local upload.
- Docker absent: PostgreSQL15.20/Redis7.0.15 tested natively; Compose18/8 and hosted CI unverified.
- No live SMTP/public HTTPS, production DB grants/edge limiter/backup/security audit certification.
- Current tasks are org-shared, NOT private personal tasks. Future project-linked tasks are
  excluded fail-closed until PHASE5 scoped access implementation.
- Retained worker ws-Q5GEhA9MDgdVk8hQZY4SF6, /workspace/taskflow, feat/phase4.
