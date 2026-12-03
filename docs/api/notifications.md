# PHASE8 Notifications & Background Delivery API

Все маршруты — через same-origin BFF `/api/...` (cookie-сессия, CSRF + Origin для мутаций, `Cache-Control: no-store`,
единый error envelope `{ error: { code, message, requestId, reason? } }`). Права проверяет только сервер.

## Центр уведомлений (только свои: `recipientId` = членство вызывающего)
| Метод | Путь | Тело / query | Ответ |
|---|---|---|---|
| GET | `/organizations/:org/notifications` | `filter=all\|unread\|archived`, `limit≤50`, `cursor` | `{ data: NotificationItem[], pageInfo, unread, capped }` |
| GET | `/organizations/:org/notifications/unread-count` | — | `{ unread, capped }` (cap 100 → «99+») |
| POST | `/organizations/:org/notifications/:id/read\|unread\|archive\|restore` | `{}` | `{ notification, unread, capped }` |
| POST | `/organizations/:org/notifications/read-all` | `{ before?: ISO }` | `{ updated, unread, capped }` (30/мин/пользователь) |

`NotificationItem = { id, kind, title, link, readAt, archivedAt, createdAt }`; `link` — только внутренние пути
(`safeNotificationLink`), payload наружу не отдаётся. Чужой id (другой участник / другой tenant) → 404,
нет членства → 403. Повторный read/archive идемпотентен (исходный timestamp сохраняется); archive отмечает прочитанным.

## Настройки (уровень пользователя, `UserSettings`)
| GET | `/notification-preferences` | — | `NotificationPreferences` |
|---|---|---|---|
| PATCH | `/notification-preferences` | полный strict-объект | сохранённые настройки (30/час; AuthAudit `notification.preferences_updated`) |

`{ inAppEnabled, emailEnabled, timeZone (IANA), categories: {ASSIGNMENT,COMMENT,REMINDER,INVITATION,SYSTEM: {inApp,email}},
reminders: { enabled, taskLeadMinutes ∈ 15/30/60/120/1440, eventLeadMinutes ∈ 5/10/15/30/60/1440 },
quietHours: { enabled, start "HH:mm", end "HH:mm" } }`. SYSTEM in-app принудительно `true`.

## Realtime
`GET /realtime/stream` (API) ← `GET /api/realtime` (BFF, стриминг). Server-Sent Events: `ready`,
`notification.created`, `notification.updated`, `membership.changed`, `session.ended`; heartbeat каждые 25 с.
Payload без содержимого: `{ type, organizationId, notificationId?, occurredAt }` — клиент перечитывает данные
через REST. 401 без сессии; `REALTIME_IP_LIMIT` (по умолчанию 600) подключений/мин на IP (за BFF — адрес web-сервера) и `REALTIME_USER_LIMIT` (30) на пользователя; ≤ `REALTIME_MAX_STREAMS_PER_USER`
одновременных потоков на процесс; сессия перепроверяется каждые `REALTIME_REVALIDATE_MS`, при отзыве — `session.ended` и закрытие.

## Доставка (OWNER/ADMIN своей организации)
| GET | `/organizations/:org/delivery` | `{ queue:{pending,retrying,deadLettered,published24h}, email24h:{sent,failed,skipped}, reminders:{scheduled}, deadLetters[≤20], canRetry }` |
|---|---|---|
| POST | `/organizations/:org/delivery/:eventId/retry` | `{ id, requeued }`; только dead-letter; audit `outbox.retried`; 30/час |

`deadLetters[]` = `{ id, eventType, attempts, lastErrorCode, createdAt, deadLetteredAt }` — без адресов и содержимого.

## Изменения контрактов PHASE7
- `POST /organizations/:org/invitations` и `.../:id/resend` → `{ invitation, delivery: { queued: true, transport } }`
  (раньше `{ sent }`): письмо отправляет worker после commit; `invitation.deliveryStatus` = PENDING → SENT/FAILED.
- `POST .../invitations/:id/revoke` → `{ status, id, noticeQueued: true }` (раньше `noticeSent`).
- `GET /organizations/:org/notifications` перенесён в NotificationsModule (тот же путь, расширенный ответ).

## Outbox-события, которые обрабатывает worker
| eventType | Обработчик |
|---|---|
| `invitation.created`, `invitation.resent` | генерирует одноразовый токен (в БД только хеш), письмо, `deliveryStatus=SENT`; fence по `deliveryVersion` |
| `invitation.revoked` | письмо об отзыве (ledger-ключ `invitation:<id>:revoked`) |
| `notification.created` | SSE-push получателю; email по настройкам (перепроверка, тихие часы → отсрочка, лимит/час → SKIPPED) |
| `member.*` | SSE `membership.changed` участнику + перепланирование напоминаний |
| `task.*`, `project.task.*`, `calendar.*`, `project.calendar.*` | немедленное перепланирование напоминаний организации |
| прочие | подтверждаются без действий (`no-handler`) |
