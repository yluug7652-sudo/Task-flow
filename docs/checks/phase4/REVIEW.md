# PHASE4 final review

## Evidence and visual review
17-command final results.tsv is authoritative. 47 unit,48 real HTTP/PG integration,
18 Chromium browser scenarios pass.51 saved axe reports +4 overlay scans: zero violations.
Four migrations applied to a newly created isolated PostgreSQL database, all48 integration tests pass.
21 task PNGs personally inspected at full resolution: empty/list/filter/detail/discussion/error/loading
x1440/834/390. Direction stays Quiet Current. Revised icon padding, mobile search/control wrapping,
priority/deadline metadata. Final pass found no blocking visual collisions. Detail Sheet captures are
viewport-sized (independently scrollable); full-page mobile fixed-nav position is capture geometry,
not the actual bottom of a longer page. Existing mobile routing/focus/scroll tests also pass.
Error/loading screenshots deliberately intercept network response in TEST only; fixtures otherwise
created and persisted through real UI/API. No production fake data or conditional demo behavior.

## Self-review / accepted limits
- TenantDatabaseService only, parent/child scoped lookup, nullable-scope mandatory FK migration,
  project-linked tasks fail closed; GUEST read-only; destructive author/admin restrictions.
- Parent lock + aggregate revision, audit/outbox in transaction; no dispatch worker claim.
- Streaming64KiB BFF + API cap; test real8000-character Unicode description and oversized413.
- Async request-generation guards; metadata-dirty guard prevents child refresh discarding drafts;
  optimistic completion reverts on409; network errors require explicit retry.
- No idempotency keys or automatic retry for uncertain non-idempotent mutations. No attachment upload,
  recurrence execution, dependency engine or private personal task claim.
- No Docker/public HTTPS/SMTP/hosted CI/production readiness certification.
- No dependency additions; ephemeral formatting tool Prettier3.10.1, existing versions pinned.

## Initial failures kept honestly
- First integration pagination fixture incorrectly left Gamma TODO (expected exactly one TODO).
  Corrected Gamma to BACKLOG; actual query semantics unchanged.
- First browser error assertion matched Next route-announcer too; scoped alert to main.
- Final size-cap change16→64KiB invalidated old auth oversized fixture20KiB.
  Corrected fixture to70KiB, preserving real413 assertion, plus independent Unicode/API/BFF bounds.
- Retained text logs describe failures. Failure trace archives/storageState/mail/action tokens are NOT delivered.

- Initial clean-extraction browser run exposed a hidden duplicate SSR segment during Next streaming:
  getByText matched visible and hidden empty-state heading. Replaced with accessible getByRole heading
  (hidden segments excluded) rather than arbitrary waits or first(). The error/rollback test now creates
  its own persisted UI fixture, eliminating cross-test dependency when screenshot setup fails.
  Initial delivery text log retained; trace archives remain outside delivery.

- Independent conflict fixture initially matched the deliberately empty loading-search query,
  so existing-data preservation correctly rendered rows instead of an empty-list skeleton.
  Renamed the real fixture to not match, explicitly await empty-result heading before blocking
  the next request. No app behavior or assertions were weakened; initial text log retained.

- With all business browser tests sharing one account, their combined traffic could exhaust
  the real120/min/user quota before final SSR reload. Tests now register/verify/login a separate
  REAL account for each scenario, preserving production limiter unchanged. Added a PG/HTTP
  integration test proving exactly120 successes,429 on121, spoofed forwarding rejected and
  an independent user still200. No quota increase, Redis reset, sleep or retry masking.
