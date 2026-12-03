# PHASE8 — аудит исходного состояния и план

## Аудит (ветка `feat/phase7`, коммит `021e428`, рабочее дерево чистое)
- Baseline до изменений (`docs/checks/phase8/baseline/results.tsv`): install, db:status, shared build, typecheck,
  lint, unit (shared 50, API 21, web 32), PostgreSQL integration (99), build — все exit 0. E2E baseline не
  перезапускался отдельно: код идентичен финальному прогону PHASE7 (32/32, `docs/checks/phase7/results.tsv`),
  а повторный прогон перезаписал бы артефакты phase7.
- Уже было: модель `Notification` (kind, readAt, payload), `OutboxEvent` (availableAt, publishedAt, attempts,
  lastErrorCode) — события пишут Tasks/Projects/Calendar/Team атомарно с изменением, но **никто их не читал**;
  `UserSettings` (timeZone, emailNotifications, inAppNotifications, preferences JSON) без UI; почтовый
  транспорт `deliverMail` (файл/SMTP); Redis (node-redis) для лимитов; shared-движок календаря с DST.
- Пусто: `NotificationsModule`, `QueuesModule`, `RealtimeModule` — заглушки; страница `/notifications` —
  ModulePage «Появится в фазе 8»; worker-процесса нет; приглашения отправлялись синхронно из запроса.
- Задачи: в текущем API нет поля исполнителя (assignee) — назначение задач не реализовано в PHASE4–5, поэтому
  категория ASSIGNMENT зарезервирована, но не эмитируется (не выдумываем функциональность).
- Pre-existing drift (не PHASE8): `prisma migrate diff` показывает переименования FK CalendarException и
  TaskTag из прежних фаз; миграция PHASE8 их сознательно не трогает.
- BullMQ: в ARCHITECTURE был запланирован, но не установлен. Проверка установки на worker: `bullmq@6.7.10`
  тянет `node-abort-controller@3.1.1` (deprecated) и требует build-скрипт `msgpackr-extract`; правило проекта
  «без deprecated пакетов» (проверка `deprecations` в каждой фазе) нарушилось бы. Установка откачена (lockfile
  не изменён). Решение: очередь на PostgreSQL (transactional outbox + SKIP LOCKED), Redis — pub/sub и лимиты.

## План (выполнен)
1. Переиспользовать: Notification, OutboxEvent, UserSettings, deliverMail, TenantDatabaseService, TeamHttp,
   AuthLimiter/CSRF, CalendarService.list (ACL + повторения + исключения), shared Temporal-движок, дизайн-систему.
2. Миграция `20261204090000_notifications_delivery` (аддитивная): Notification.archivedAt/dedupeKey/inApp/email
   (+partial UNIQUE dedupe, индекс центра), OutboxEvent lease/dead-letter, OrganizationInvitation.deliveryVersion,
   таблицы ScheduledReminder и NotificationDelivery (FORCE RLS), worker-политики RLS только для claim.
3. Backend: центр уведомлений, настройки, SSE realtime, outbox-dispatcher (retry/backoff/DLQ/lease),
   обработчики (приглашения через outbox, письма-уведомления с тихими часами и лимитом), планировщик
   напоминаний, delivery-health для админов, отдельный worker-процесс.
4. Frontend: колокольчик с live-счётчиком, центр уведомлений, настройки, вкладка «Доставка».
5. Тесты: unit (DST/тихие часы/backoff/диспетчер), PostgreSQL integration (дубли, ретраи, DLQ, DST, отмена,
   изоляция, Redis down, lease, 2 воркера), E2E (SSE в браузере, UI-сценарии, axe, 1440/834/390), регрессия.
