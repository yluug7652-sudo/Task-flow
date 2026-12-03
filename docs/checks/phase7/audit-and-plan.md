# PHASE7 — аудит исходного состояния и план (выполнено до изменений кода)

## Проверка рабочей копии
- Корень TASKFLOW: `pnpm-workspace.yaml`, `package.json`, `apps/`, `packages/`, `docs/` присутствуют.
- Источник: `taskflow-phase6.zip` (распакован как есть); `.git` есть, ветка `feat/phase6`, рабочее дерево чистое,
  7 коммитов `phase0..phase6`, последний `816a309`. Удалённого репозитория нет — push не выполнялся.
- Работа велась на отдельном worker (Debian 12, Node 22.23.5, pnpm 12.25.1, нативные PostgreSQL 15 и Redis 7;
  Docker отсутствует). Ветка `feat/phase7` создана от `feat/phase6`, история сохранена, destructive git-команды не выполнялись.

## Baseline до изменений (`docs/checks/phase7/baseline/results.tsv`)
validate/generate/deploy/status, shared build, typegen, typecheck, lint, unit, integration (84), build,
Playwright install и E2E (27 тестов) — все exit 0. Существующих падений не обнаружено.
Замечание: E2E PHASE6 писали артефакты в `docs/checks/phase6`; после baseline-прогона файлы PHASE6 восстановлены
`git checkout -- docs/checks/phase6`, а конфиг/спеки E2E переключены на `docs/checks/phase7`.

## Что было реально, частично и отсутствовало
| Область | Состояние до PHASE7 |
|---|---|
| Prisma модели Organization/OrganizationMember/OrganizationInvitation/Workspace/WorkspaceMember | Есть в schema + FORCE RLS + составные FK; приглашения без статуса/жизненного цикла |
| OrganizationsModule, WorkspacesModule, AuditModule, NotificationsModule, QueuesModule, RealtimeModule | Пустые 5-строчные модули без controllers/services |
| `organizations/permissions.ts` | 11 строк: базовые предикаты ролей, использовались только unit-тестом |
| Workspaces API | Только `GET/POST /organizations/:org/workspaces` внутри ProjectsController (prerequisite PHASE5) |
| Регистрация | Создаёт организацию «Личное пространство» + OWNER — это обычная организация, не приватное личное пространство |
| Контекст организации во frontend | Нет глобального переключателя; каждая страница (Задачи/Проекты/Календарь) брала первую организацию и имела свой select |
| Участники/приглашения/роли | Не было API и UI; добавление в проект — только существующих членов организации по email |
| Audit/outbox | AuditLog append-only trigger + OutboxEvent есть; dispatcher отсутствует (PHASE8) |
| Notification | Модель есть, кода нет |
| Почта | AuthMailer (file dev / SMTP) только для verify/reset |
| Web-страница `/workspace` («Команда») | Заглушка «Появится в фазе 7» |
Расхождений между статусом PHASE6 и кодом, блокирующих работу или создающих риск, не найдено.

## План (реализован)
1. **Переиспользование**: существующие модели и enum ролей (без новых таблиц ролей/приглашений/участников),
   TenantDatabaseService, AuthService/AuthLimiter/CSRF, AuditLog+OutboxEvent, Notification, транспорт почты,
   конвенции контроллеров PHASE4–6, UI-примитивы и тёмная дизайн-система.
2. **Миграция** `20261203090000_team_workspace` (обратносовместимая): `MemberStatus.REMOVED`; enum
   `InvitationStatus`, `InvitationDelivery`; `OrganizationInvitation.status/declinedAt/expiredAt/acceptedMemberId/
   lastSentAt/sendCount/deliveryStatus` + CHECK + составной FK + partial UNIQUE одного PENDING на email;
   `OrganizationMember.joinedAt/statusChangedAt`; `Workspace.archivedAt/version`; `Organization.version`;
   индексы; RLS-политика `invitee_directory`. Backfill legacy-строк.
3. **Backend**: OrganizationsModule (overview, создание, настройки, участники, роли, деактивация/удаление/уход,
   передача владения, приглашения, сторона приглашённого, audit viewer, свои уведомления);
   WorkspacesModule (перенос list/create с тем же контрактом + детали/правка/архив/участники);
   общий `recordTeamChange` (audit+outbox), `notifyMember`; архив workspace → проекты/события только чтение.
4. **Frontend**: переключатели организации и пространства в sidebar (HttpOnly preference cookie, полная навигация
   при смене — нет старых данных в кеше/состоянии/URL), страницы Команды (обзор, участники, приглашения,
   пространства, пространство, настройки, журнал), `/invite` и «Мои приглашения», диалоги подтверждения.
5. **Права**: матрица `docs/security/permissions-matrix.md`.
6. **Риски** (и меры): IDOR/cross-tenant (org в каждом where + RLS), эскалация (ранги), последний OWNER (только swap),
   replay/гонки токена (hash, FOR UPDATE, идемпотентность), дубликаты (advisory lock + partial UNIQUE),
   enumeration (одинаковые ответы), brute force (Redis-лимиты), CSRF, утечки токена (fragment, не логируется).
7. **Тесты**: unit (shared + API), реальные PostgreSQL integration через HTTP, Playwright E2E + axe + скриншоты
   1440/834/390, регрессия PHASE0–6 полным набором.
