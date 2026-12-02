# TASKFLOW / Quiet Current

PHASE 2. Тёмная дизайн-система и работоспособный app shell, не готовый SaaS.
Нормативные значения — **только `apps/web/src/app/globals.css`**. Этот документ
описывает решения; не является второй конфигурацией токенов.

## Направление и структура

Рабочая поверхность для ежедневного повторного использования: спокойная компетентность,
читаемость, предсказуемость. Не маркетинговый лендинг. Порядок: навигация → заголовок и
текущий статус → честное пустое состояние и доступный следующий шаг → связанные разделы.
Витрина отдельно: основы → компоненты → взаимодействие. Формы в ней только локальные.

Рассмотрены три направления: плотный монохромный technical; мягкий violet/blue Quiet Current;
высококонтрастный kinetic. Выбран второй: легче держать долгий фокус без агрессивных сигналов.
От первого оставлена ясная навигация; от третьего отказались ради тихого повседневного UI.

### References и сознательное отличие

Референсы — концепции из curated design references, не live-анализ сайтов в этом запуске.

- Linear: постоянная левая ориентация, компактные 44 px строки навигации, минимум шума.
- Attio: размеренная иерархия, разделение тоном, лёгкая типографика и короткие подписи.
- Сознательное отличие: собственный знак из двух встречных потоков, Manrope с кириллицей,
  холодный slate вместо нейтрально-серого, фиолетовое действие и голубой контекст,
  собственная flow-иллюстрация честного empty state вместо фальшивого dashboard.
  Не копировались бренд, логотипы, страницы, тексты, точные сетки или палитры этих сервисов.

## Токены

- `:root`: semantic colors, gradients, motion duration/easing/distance, strokes/focus.
- `@theme inline`: Tailwind 4 aliases этих значений; шрифты, type scale, spacing,
  radii, shadows, responsive breakpoints и layout widths.
- Цвета: deep black → graphite → dark slate, foreground/muted/subtle; primary soft violet,
  contextual electric blue; отдельные success/warning/danger с семантикой и текстом.
- Manrope Variable (SIL OFL, Fontsource): self-hosted, включая Cyrillic, без Google Fonts.
  Mono — только для shortcuts/технических обозначений. Не загружаем внешние аватары.
- Type scale: 12/14/15/18/22/28/36/44 px; основной текст 15, управление 14,
  подписи 12, заголовок страницы 28→36, empty-state display 36→44.
- Шаг 4 px; содержимое 20→32→40 px; sidebar 248 px; topbar 72 px.
- Радиусы 4/8/12/16/24 px; pill только для статуса/аватара. Cards без обводок,
  структурные разделители прямые; поля с прямым контрастным нижним краем.
- Тени для floating overlays; мягкий градиент только поверхности/собственный знак.
- Motion 180 ms, slow token 280 ms; easing cubic-bezier из CSS. Framer читает
  эти же значения через `useSyncExternalStore`; нет отдельной JS-палитры/таймингов.
- `prefers-reduced-motion`: zero duration/distance, CSS animations disabled.
  MotionConfig также использует системную настройку. Контент не ждёт анимации.
- Inline style допустим только для ссылки `var(--token)` (swatches/SVG), не нового значения.
  Геометрия SVG — авторская иллюстрация, не второй набор component layout tokens.

## Компоненты и контракты

`src/components/ui/*.tsx` — shadcn-style public entry points; `primitives.tsx` содержит
единые стили и Radix behavior. Это адаптированные собственные компоненты на основе
shadcn/Radix, не установка неизменённой готовой темы. `components.json` сохранён.

| Компоненты               | Поведение / обязательство вызывающего кода                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Button                   | primary/secondary/ghost/danger, disabled, asChild сохраняет link semantics; нужен обработчик или реальный href |
| Input / Textarea / Label | нативный ввод; обязательны label, связанное описание/ошибка, aria-invalid при ошибке                           |
| Select                   | Radix listbox/combobox, стрелки и Enter; trigger должен иметь label                                            |
| Checkbox / Switch        | native-like keyboard, checked state; обязательна текстовая подпись                                             |
| Badge / Card             | семантика задаётся содержимым; не превращать div в неработающую кнопку                                         |
| Dialog / Sheet           | Radix focus trap, Escape, overlay, title/description, close, focus restoration                                 |
| DropdownMenu             | Radix roving focus, arrows/Enter, реальные onSelect                                                            |
| Tooltip                  | hover + keyboard focus, Escape; не единственный источник обязательной информации                               |
| Tabs                     | roving tabindex, arrow activation, associated tabpanel; адаптивные подписи                                     |
| Avatar                   | fallback initials; демонстрационный DS не выдаётся за пользователя                                             |
| Skeleton                 | aria-hidden; контейнер загрузки обязан иметь status и понятный sr-only текст                                   |
| Toast                    | Radix live announcement, F8 viewport; без автозакрытия, явная кнопка закрытия                                  |
| EmptyState               | заголовок, объяснение, только доступный следующий шаг                                                          |
| Command palette          | cmdk, Ctrl/Meta K, поиск, arrows/Enter/click, Escape, возврат фокуса                                           |
| Motion                   | Framer Motion: active nav layout и демонстрация подтверждения; CSS-token transitions                           |

Dialog/Sheet с Trigger восстанавливают фокус через Radix. Программные слои shell
запоминают инициатор явно, включая оба mobile-menu controls. Если инициатор размонтирован,
command palette возвращает фокус к main. На одном уровне нет nested interactive controls.
`data-disabled="false"` cmdk НЕ считается disabled; это проверено реальным кликом.
Toast не утверждает сохранение данных, оплату или изменение задачи.

## Responsive и accessibility

- Desktop ≥1024: постоянный sidebar с прокруткой длинной навигации, sticky topbar,
  ширина чтения ограничена, empty state split-grid на wide desktop ≥1280.
- Tablet 768–1023: полная ширина контента, drawer, five-item mobile navigation,
  внутренние grid-компоненты переходят на 2–3 колонки по месту.
- Mobile <768: одна колонка, меньше display-title/illustration, компактные tabs,
  bottom navigation с safe-area, main bottom padding не даёт закрыть последний элемент.
  Длинные tabs/popups имеют локальную прокрутку, не горизонтальный page overflow.
- Поддерживается только продуманная dark theme. Неработающего light-theme toggle нет.
- Skip link, main landmark, ru language, правильные headings, focus-visible 2 px,
  native links/buttons, описания ошибок не только цветом. Основные controls ≥44 px;
  checkbox glyph 24 px, с отдельной связанной кликабельной подписью.
- AA текст проверен axe в Chromium на 1440/834/390 и явными token contrast pairs.
  Это не полная WCAG-сертификация и не ручная проверка screen reader.
- Все route placeholders публичны и содержат только общее объяснение. `/admin`
  не выдаёт административных данных; будущий сервер обязан проверять реальные права.

## Навигация и границы фаз

`src/lib/navigation.ts` — единый статический каталог разделов, не список бизнес-данных.
В нём все §6 модули плюс AI, витрина, billing/integrations/admin. Все href отвечают.
«Проекты» — доменный модуль TASKFLOW из §6 спецификации; URL `/projects`, модель/API Project не переименовываются.
Обзор/задачи — фаза 4; проекты/канбан — 5; календарь — 6; команда — 7;
уведомления — 8; AI — 9; аналитика — 10; billing — 11; admin — 12; integrations — 14.
Настройки профиля/безопасности начинаются с 3.
**Goals в спецификации не имеет отдельной фазы**: предварительно отнесены к 10,
интеграции — к 14; это sequencing decisions, а не цитаты MASTER_PROMPT.

Нет входа, регистрации, профиля, настоящих задач/диаграмм/счётчиков/платежей.
Demo form: Zod, local React state, no HTTP, no persistence; переключатель плотности
меняет только свой select-value и прямо сообщает, что это не настройка приложения.

## Проверки и visual review

Команды: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm test:e2e`.
Browser setup: `pnpm --filter @taskflow/web exec playwright install --with-deps chromium`.
E2E запускает production Next server; нужны свободные 3000 и собранный web.
CI включает unit + PG integration + browser/axe после build.
Evidence: `docs/checks/phase2/`, screenshots в подпапке `screens`.

Реальный первый review выявил: одинаковая тяжесть h1/empty-title (иерархия) и слишком
длинный mobile empty-state (плотность); уменьшены page h1 и mobile illustration.
Витрина: mobile tabs/длинные секционные заголовки и overlap swatches ухудшали сканирование;
уменьшены mobile labels, настроен spacing, убрана декоративная обводка.
Дополнительный axe overlay pass обнаружил cmdk data-disabled selector:
исправлен и добавлен pointer-selection regression. Accessible label поисковой кнопки
согласован с видимым текстом, shortcut вынесен отдельно.

Контрольная visual-проверка: direction соответствует рабочему UI, не костюму; один
violet action color; текст и иерархия сохраняются в grayscale; нет паттерна под текстом,
decorative stroked rounded cards, tracking-caps labels повсюду, вымышленных метрик.
Иллюстрация объясняет empty state; цветовые swatches объясняют токены, а не украшение.
Длинные подписи, mobile wrapping и фиксированная навигация просмотрены на PNG.
В full-page PNG fixed bottom bar рисуется у края первого viewport, не внизу всего
длинного документа — это поведение browser screenshot, не позиционирование bar в потоке.
Дополнительно сохранены viewport PNG обзора.

### Fixed sidebar на длинной странице

Sidebar использует `position: fixed; top: 0; bottom: 0`: его высота намеренно равна
**viewport**, а не всему документу. В full-page PNG браузер рисует fixed-слой один раз
на высоте исходного viewport (1000 px), поэтому ниже видно только фон документа.
Это артефакт full-page capture, а не обрыв sidebar при прокрутке.
Отдельный Playwright regression проверяет top=0, bottom=innerHeight до и после
прокрутки длинной витрины, видимость нижней справки и сохраняет bottom viewport PNG.
Измерения: `docs/checks/phase2/sidebar-geometry.json`.


## PHASE 3 authentication extension
Quiet Current сохранён. Content structure: public login → register/email confirmation → workspace;
recovery/reset — отдельная короткая ветка; sessions — действующая часть Settings.
1440 split identity/form, 834/390 — focused centered single column. Не landing page и не новая тема.
Все значения из globals.css; auth orbit — производная прежнего flow signature, без нового цвета.
После первого review выровнен tablet form по центру, исправлен font shorthand, перекрывавший token typography.
Error/success/pending states, password visibility и возврат ко входу работают, без внешних font requests.


## PHASE4 Task Engine extension / visual review
Direction unchanged: Quiet Current, existing tokens/Manrope/components. Content structure:
organization + heading → search/filter controls → quick create → task rows → detail sheet →
metadata → tags → steps → discussion → explicit soft-delete confirmation.
List priorities/deadlines remain visible in mobile metadata; no fake metrics/dashboard charts.
Filters collapse; child pages load explicitly; comments preserve plain text. Real empty/loading/error
states and optimistic completion rollback. Unsaved metadata blocks child mutations and prompts on close.

First review weaknesses: search icon overlapped text (unlayered control padding won over utility),
badge/button text wrapped, mobile search lost useful width. Fixed explicit token-derived input
padding, no-wrap controls and full mobile search row; second review confirmed hierarchy/density.
Task sheet uses token-derived width168 spacing units, fills mobile, independent scroll.
Drawer screenshots use viewport capture: full-page screenshot at scrolled body offsets fixed layers
and even exposes normally offscreen skip link. Geometry is fixed top0 in the actual viewport.
Error/loading captures are deterministic TEST-only network failure/delay interception; production
does not mock API. Task rows shown in screenshots were created through real UI and persisted in PG.

## PHASE5 Projects / Kanban extension and visual review
Same Quiet Current CSS variables/tokens, no new design library or duplicated raw colors.
Real project rows/progress, project summary, tab-like section navigation, board columns/cards,
membership roles, settings/column controls, content-free actual activity and task/dependency sheet.
Native progress named for screen readers. Responsive filter grids prevent compressed mobile/tablet search;
board scrolls horizontally inside labelled keyboard-focusable region, not the document.
Pointer capture unifies mouse/touch; dedicated44px drag handle has touch-action:none. Keyboard:
Space/Enter pickup, arrows column/place, Enter commit, Escape cancel; live region announces placement.
Focus restored after persistence/rollback; sheet/dialog trap/focus behavior inherited from Radix primitives.
Filtered/partially loaded/nonmanual views disable drag with explicit text; card has precise move select.
Screenshot capture resets window scroll before full-page output: otherwise Chromium places sticky/fixed
topbar/sidebar at the pre-capture scroll offset; that was a capture artifact, not page layout.
9 real project states ×1440/834/390 saved, axe WCAG2/2.1 AA scans; browser includes keyboard, mouse and
real Chromium CDP touch pointer sequence + persisted reload. Full keyboard/screen-reader and cross-browser
certification remain out of scope. Visual review recorded in docs/checks/phase5/visual-review.md.


## PHASE6 Calendar extension / visual review
Quiet Current tokens/Manrope unchanged. Workflow: heading/actions → organization/TZ/project/date parameters →
period + Day/Week/Month/Agenda → real events/deadlines → occurrence/series editor. No invented busy-time blocks,
counts or calendar appointments. Event violet, task deadline contextual blue, text also identifies kind.

Desktop month seven-day grid; mobile month compact REAL counts navigate to the full selected day. Week horizontally
scrolls in labelled focusable region; day hourly timeline and agenda remain full-width. Mobile parameters collapse
behind real aria-expanded control to keep the calendar above fold. New entry form explicitly requires workspace.

First visual review found mobile dialog width exceeded viewport and reserved drag column split Russian titles into
fragments. Fixed responsive min(viewport,token width) dialog, overlaid44px handle and full-width title below time.
Second pass replaced mostly-offscreen mobile month with compact count cells and moved parameter forms into disclosure.
Dialogs retain focus trap and dirty-close confirmation; form TZ accepts validated IANA only (invalid typing cannot
crash render). DnD mouse/touch pointer capture and keyboard Space/Enter, arrows day/hour, Enter commit/Escape cancel;
live announcements and focus after actual refetch/rollback. Precise time form remains alternative.

24 calendar PNG=8 states×1440/834/390; axe screenshots+interaction paths checked in Chromium. Full-page fixed bottom
nav/viewport-height sidebar capture artifacts same as earlier phases; not a production positioning fault.
