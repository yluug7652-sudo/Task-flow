# PHASE7 Team Workspace — API contract

Все маршруты — Nest REST на loopback; браузер вызывает их через same-origin BFF `/api/<путь>`
(allowlist расширен только перечисленными путями). Общие правила, как в PHASE4–6:

- Аутентификация: проверенная opaque session cookie на КАЖДОМ запросе (`401 UNAUTHENTICATED`).
- Мутации (POST/PATCH/DELETE): точный `Origin` + session-bound `X-CSRF-Token` (`403`).
- Redis-лимиты: `team-ip`/`workspaces-ip`/`invitee-ip` = `AUTH_GLOBAL_IP_LIMIT`/мин ДО поиска сессии,
  120/мин на пользователя; специальные лимиты ниже. Redis недоступен → `503` (fail closed).
- Тело ≤64KiB, strict Zod (`packages/shared/src/team.ts`); лишние поля → `400`.
- `Cache-Control: no-store`, `X-Request-ID`.
- Ошибка: `{ "error": { "code", "requestId", "message", "reason"? } }`. Коды: `VALIDATION_ERROR` 400,
  `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `INVITATION_UNAVAILABLE` 410,
  `RATE_LIMITED` 429 (+`Retry-After`), `INTERNAL_ERROR` 503 (внутренние детали не раскрываются).
  `reason` — стабильный машинный код: `ALREADY_MEMBER`, `SUSPENDED_MEMBER`, `ALREADY_INVITED`,
  `PENDING_LIMIT`, `ROLE_ESCALATION`, `SELF_CHANGE`, `OWNER_PROTECTED`, `RANK`, `LAST_OWNER`,
  `LAST_RESPONSIBLE`, `LAST_ADMIN`, `STALE_VERSION`, `STALE_STATUS`, `NOT_PENDING`, `COOLDOWN`,
  `EXPIRED`, `REVOKED`, `DECLINED`, `USED`, `WRONG_ACCOUNT`, `NOT_FOUND`, `CONFIRMATION`,
  `TARGET_INVALID`, `MEMBER_UNAVAILABLE`, `ROLE_NOT_ALLOWED`, `ARCHIVED`, `WORKSPACE_LIMIT`, `ORGANIZATION_LIMIT`.
- Пагинация: `limit` 1..50 (default 25) + opaque `cursor`, привязанный к tenant/actor/фильтрам
  (подмена → `400`). Ответ `{ data, pageInfo: { hasMore, nextCursor } }`.

## Организация
| Метод/путь | Право | Тело / ответ |
|---|---|---|
| POST /organizations | любой проверенный пользователь; 5/час, ≤20 владений | `{name}` → 201 `{id,name,role:"OWNER",memberId}`; атомарно Organization+OWNER+audit |
| GET /organizations/:org | активный участник | `{id,name,version,createdAt,role,memberId,permissions[],assignableRoles[],counts:{members\|null,workspaces,pendingInvitations\|null}}` |
| PATCH /organizations/:org | organization.manage | `{version,name}` → overview; устаревшая version → 409 `STALE_VERSION`; audit `organization.settings_updated` |
| GET /organizations/:org/audit | audit.read | `?limit&cursor&action=<префикс>` → `{id,action,resourceType,resourceId,metadata,createdAt,actor:{memberId,displayName}\|null}` по убыванию времени |
| GET /organizations/:org/notifications | активный участник | свои последние 20 `{id,kind,title,readAt,createdAt,payload}` (только чтение; центр уведомлений — PHASE8) |

## Участники
| Метод/путь | Право | Тело / ответ |
|---|---|---|
| GET /organizations/:org/members | members.read (не GUEST) | `?q&status&limit&cursor`. OWNER/ADMIN: email, статусы ACTIVE/SUSPENDED (+фильтр REMOVED). MEMBER: только ACTIVE, без email. Элемент `TeamMember` с серверными `actions` |
| GET /organizations/:org/members/:memberId | members.read | `{member, workspaces:[видимые актору], activity:[audit участника, только audit.read]}` |
| PATCH /organizations/:org/members/:memberId | members.manage + ранг | `{role: ADMIN\|MEMBER\|GUEST}`; audit `member.role_changed {from,to}`; уведомление участнику |
| POST …/members/:memberId/deactivate | members.manage + ранг | `{confirm:true}` → SUSPENDED, доступ прекращается немедленно; audit `member.deactivated` |
| POST …/members/:memberId/reactivate | members.manage + ранг | `{confirm:true}` → ACTIVE; audit `member.reactivated` |
| DELETE /organizations/:org/members/:memberId | members.manage + ранг | `{confirm:true}` → REMOVED, удаляются все WorkspaceMember/ProjectMember; audit `member.removed {projectMemberships,workspaceMemberships}` |
| POST /organizations/:org/leave | сам участник | `{confirm:true}`; единственный OWNER → 409 `LAST_OWNER`; audit `member.left` |
| POST /organizations/:org/ownership-transfer | ownership.transfer (OWNER) | `{targetMemberId, confirmName}` (точное название организации); цель ACTIVE ADMIN/MEMBER; атомарно цель→OWNER, актор→ADMIN; audit `ownership.transferred` |

## Приглашения (сторона организации)
| Метод/путь | Право | Тело / ответ |
|---|---|---|
| GET /organizations/:org/invitations | invitations.manage | `?status=PENDING\|ACCEPTED\|EXPIRED\|REVOKED\|DECLINED&limit&cursor` → `TeamInvitation` (EXPIRED включает PENDING с истёкшим сроком) |
| POST /organizations/:org/invitations | members.invite; 20/час на актора, 100/сутки на org | `{email, role}` → 201 `{invitation, delivery:{sent, transport:"file"\|"smtp"}}`. Ответ одинаков для зарегистрированных и незарегистрированных адресов. Токен в ответе отсутствует |
| POST …/invitations/:id/resend | members.invite + роль приглашения ≤ полномочий; 3/час на приглашение, ≥60 с | `{}` → 200 `{invitation, delivery}`; новый токен (старая ссылка мертва), новый срок; audit `invitation.resent` |
| POST …/invitations/:id/revoke | то же | `{}` → 200 `{status:"REVOKED",id,noticeSent}`; audit `invitation.revoked`; письмо-уведомление без ссылки |

## Приглашения (сторона приглашённого, нужна сессия, членство не нужно)
Ссылка письма: `${WEB_ORIGIN}/invite#org=<orgId>&token=<43 символа>` (fragment не попадает в HTTP логи/Referer).
| Метод/путь | Лимит | Тело / ответ |
|---|---|---|
| GET /invitations | 120/мин | свои PENDING приглашения (RLS `invitee_directory` по подтверждённому email), ≤20: `{id,organizationId,organizationName,invitedBy,role,expiresAt,status}` |
| POST /invitations/preview | `INVITATION_TOKEN_IP_LIMIT`/мин/IP (20), 10/мин/user | `{organizationId, token}` или `{organizationId, invitationId}` → `InvitationPreview`; чужой аккаунт по токену → `status:"WRONG_ACCOUNT"` + маска email; неизвестный → 404 общий |
| POST /invitations/accept | те же | → 200 `{status:"ACCEPTED",alreadyProcessed,organizationId,memberId}`; повтор тем же пользователем — идемпотентный 200; 403 `WRONG_ACCOUNT`; 410 `EXPIRED\|REVOKED\|DECLINED\|USED`; 409 `SUSPENDED_MEMBER` |
| POST /invitations/decline | те же | → 200 `{status:"DECLINED",…}`; audit `invitation.declined` (actor null), уведомление пригласившему |

## Рабочие пространства (WorkspacesModule; GET/POST сохранили контракт PHASE5)
| Метод/путь | Право | Тело / ответ |
|---|---|---|
| GET /organizations/:org/workspaces | видимые (ORGANIZATION или явный member) | `?q&archived=true\|false(default)&limit&cursor` → `TeamWorkspace {id,name,visibility,archivedAt,version,createdAt,role,memberCount,projectCount,canManage}` |
| POST /organizations/:org/workspaces | workspace.create (не GUEST), ≤200 | `{name, visibility?=ORGANIZATION}` → 201; создатель — workspace ADMIN; audit `workspace.created` |
| GET …/workspaces/:id | видимое | `TeamWorkspace`; невидимое/чужое → 404 |
| PATCH …/workspaces/:id | manage* | `{version, name?, visibility?}`; audit `workspace.updated {fields}` |
| POST …/workspaces/:id/archive, /unarchive | manage* | `{version}`; архив = только чтение для проектов/событий; audit `workspace.archived/unarchived` |
| GET …/workspaces/:id/members | members.read + видимость | `{memberId,displayName,email?,organizationRole,role,addedAt,isSelf,allowedRoles}` |
| GET …/workspaces/:id/candidates | manage* | `?q` → ≤20 ACTIVE участников организации вне пространства |
| POST …/workspaces/:id/members | manage* | `{memberId, role}`; только ACTIVE участник ЭТОЙ организации; GUEST → только VIEWER; audit `workspace.member_added` |
| PATCH …/workspaces/:id/members/:memberId | manage* | `{role}`; последний ADMIN приватного → 409 `LAST_ADMIN` |
| DELETE …/workspaces/:id/members/:memberId | manage* или сам участник | удаляет и ProjectMember этого пространства; последний руководитель проекта → 409 |

\*manage = не GUEST и (workspace ADMIN, или org OWNER/ADMIN для видимого им пространства).

Projects API (PHASE5) получил необязательный фильтр `GET …/projects?workspaceId=<uuid>` (внутри того же ACL).
