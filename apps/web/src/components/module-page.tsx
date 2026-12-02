"use client";
import Link from "next/link";
import {
  Component,
  ArrowUpRight,
  ArrowRight,
  Command,
  Check,
  Layers3,
} from "lucide-react";
import { Button, Badge } from "@/components/ui/primitives";
import { useCommandPalette } from "@/components/app-shell";
import { allNavigation, extraNavigation } from "@/lib/navigation";

export function FlowIllustration() {
  return (
    <svg
      viewBox="0 0 360 240"
      className="h-auto w-full max-w-96"
      fill="none"
      aria-hidden="true"
    >
      <ellipse cx="180" cy="201" rx="112" ry="12" fill="var(--sidebar)" />
      <path
        d="M20 128h75q20 0 34-20l30-42q10-14 30-14h130M30 157h82q20 0 34-20l30-42q10-14 30-14h132"
        stroke="var(--border)"
        strokeWidth="1"
      />
      <path
        d="M23 186h99q22 0 37-21l30-42q11-14 30-14h118"
        stroke="var(--border)"
        strokeWidth="1"
        strokeDasharray="4 7"
      />
      <g transform="translate(112 62) rotate(-9 70 58)">
        <rect width="140" height="116" rx="16" fill="var(--surface-raised)" />
        <rect
          x="9"
          y="10"
          width="122"
          height="96"
          rx="10"
          fill="var(--sidebar)"
        />
      </g>
      <g transform="translate(130 73) rotate(4 70 58)">
        <rect width="140" height="116" rx="16" fill="var(--surface-hover)" />
        <rect
          x="1"
          y="1"
          width="138"
          height="114"
          rx="16"
          fill="var(--surface-raised)"
        />
        <rect
          x="20"
          y="24"
          width="34"
          height="34"
          rx="9"
          fill="var(--primary-tint)"
        />
        <path
          d="m30 41 6 6 11-13"
          stroke="var(--primary)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20 77h80M20 90h52"
          stroke="var(--control-edge)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
      <circle cx="96" cy="83" r="6" fill="var(--accent-tint)" />
      <circle cx="96" cy="83" r="2" fill="var(--accent)" />
      <circle cx="291" cy="163" r="9" fill="var(--primary-tint)" />
      <path
        d="M287 163h8M291 159v8"
        stroke="var(--primary)"
        strokeLinecap="round"
      />
    </svg>
  );
}
export function ModulePage({ href = "/" }: { href?: string }) {
  const openCommand = useCommandPalette();
  const item = allNavigation.find((v) => v.href === href) ?? allNavigation[0]!;
  const isHome = href === "/";
  const Icon = item.icon;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs text-muted">
            <span className="size-1.5 rounded-full bg-primary" />
            <span>Рабочая среда · Ранняя версия</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {isHome ? "Обзор пространства" : item.label}
          </h1>
          <p className="mt-3 max-w-2xl text-sm text-muted">
            {isHome
              ? "Стартовая точка для задач, команды и вашего рабочего ритма."
              : item.summary}
          </p>
        </div>
        <Badge tone="primary">PHASE 5 · Проекты и канбан</Badge>
      </div>
      <section
        aria-labelledby="empty-title"
        className="surface-gradient relative overflow-hidden rounded-xl"
      >
        <div className="grid items-center gap-2 p-6 sm:p-10 xl:grid-cols-12 xl:p-12">
          <div className="relative z-1 space-y-5 xl:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full bg-raised px-3 py-1.5 text-xs text-muted">
              <Icon size={14} className="text-primary" aria-hidden="true" />
              {isHome
                ? "Всё начинается с основы"
                : `Появится в фазе ${item.phase}`}
            </div>
            <h2
              id="empty-title"
              className="max-w-lg text-3xl font-medium tracking-tight sm:text-4xl"
            >
              {isHome ? (
                <>
                  Начните с задачи.
                  <br />
                  Двигайтесь в своём ритме.
                </>
              ) : (
                <>
                  У этого раздела
                  <br />
                  всё впереди.
                </>
              )}
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-muted">
              {isHome
                ? "Задачи, подзадачи, теги и комментарии уже работают. Календарь, совместные проекты и сводная аналитика появятся на следующих этапах."
                : `Раздел «${item.label}» появится в фазе ${item.phase}. Здесь пока нет подключённых данных и действий. Мы не подменяем будущую функциональность демонстрационными записями.`}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button asChild>
                <Link
                  href={isHome ? "/tasks" : "/design-system"}
                  prefetch={false}
                >
                  <Component size={16} aria-hidden="true" />
                  {isHome ? "Открыть задачи" : "Изучить компоненты"}
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </Button>
              <Button variant="ghost" onClick={openCommand}>
                <Command size={16} aria-hidden="true" />
                Перейти к разделу
              </Button>
            </div>
          </div>
          <div className="relative flex items-center justify-center py-0 sm:py-4 xl:col-span-5">
            <div className="flow-glow absolute inset-0" />
            <div className="relative w-full max-w-56 sm:max-w-80 xl:max-w-96">
              <FlowIllustration />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 border-t border-border bg-sidebar px-6 py-5 sm:grid-cols-3 sm:px-10 xl:px-12">
          {[
            {
              step: "01",
              title: "Архитектура и интерфейс",
              detail: "Единая основа",
              done: true,
            },
            {
              step: "02",
              title: "Вход и безопасность",
              detail: "Сессии под контролем",
              done: true,
            },
            {
              step: "03",
              title: "Задачи и рабочий ритм",
              detail: "Создавайте и завершайте",
              done: true,
            },
          ].map((v, i) => (
            <div key={v.step} className="flex items-center gap-3">
              <span
                className={
                  i === 2
                    ? "flex size-8 items-center justify-center rounded-sm bg-primary-tint font-mono text-xs text-primary"
                    : "flex size-8 items-center justify-center rounded-sm bg-surface font-mono text-xs text-subtle"
                }
              >
                {v.done ? (
                  <Check size={15} aria-label="Подготовлено" />
                ) : (
                  v.step
                )}
              </span>
              <div>
                <p
                  className={
                    i === 2
                      ? "text-sm font-medium text-foreground"
                      : "text-sm font-medium text-muted"
                  }
                >
                  {v.title}
                </p>
                <p className="text-xs text-subtle">{v.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section aria-labelledby="explore-title">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="explore-title" className="text-lg font-semibold">
            {href === "/settings"
              ? "Настройки и подключения"
              : "Пока формируется главное"}
          </h2>
          <span className="hidden text-xs text-subtle sm:inline">
            Без вымышленных данных
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {(href === "/settings"
            ? extraNavigation
            : [
                {
                  href: "/design-system",
                  label: "Одна система. Все детали.",
                  summary: "Компоненты, состояния и токены в живой витрине.",
                  icon: Component,
                  phase: 2,
                },
                {
                  href: "/workspace",
                  label: "Место для команды",
                  summary: "Совместная работа появится в фазе 7.",
                  icon: Layers3,
                  phase: 7,
                },
                {
                  href: "/settings",
                  label: "Безопасность — сначала",
                  summary:
                    "Управляйте активными сессиями и доступом к аккаунту.",
                  icon: Check,
                  phase: 3,
                },
              ]
          ).map((link) => (
            <Link
              prefetch={false}
              key={link.href}
              href={link.href}
              className="state group rounded-lg bg-surface p-5 hover:bg-raised"
            >
              <div className="mb-5 flex items-center justify-between">
                <link.icon
                  size={20}
                  className={link.phase <= 3 ? "text-primary" : "text-muted"}
                  aria-hidden="true"
                />
                <ArrowUpRight
                  size={16}
                  className="text-subtle group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
              <h3 className="text-sm font-semibold">{link.label}</h3>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {link.summary}
              </p>
            </Link>
          ))}
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-subtle">
        <span>
          TASKFLOW <span className="px-2">/</span> Спокойный интерфейс.
          Осознанные действия.
        </span>
        <Link
          prefetch={false}
          href="/design-system"
          className="state inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-muted hover:bg-surface hover:text-primary"
        >
          Внутри дизайн-системы
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
