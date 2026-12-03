"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useState,
  useRef,
  useCallback,
  createContext,
  useContext,
} from "react";
import { MotionConfig } from "framer-motion";
import {
  Search,
  Menu,
  Command as CommandIcon,
  ArrowUpRight,
  HelpCircle,
  ChevronRight,
  Layers3,
  MoreHorizontal,
  Check,
} from "lucide-react";
import { allNavigation, navigation } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  Button,
  Badge,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  TooltipProvider,
  ToastProvider,
} from "@/components/ui/primitives";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { motion, useMotionTokens } from "@/components/ui/motion";
import {
  ContextSwitcher,
  type ShellContext,
} from "@/components/team/context-switcher";
import { NotificationBell } from "@/components/notifications/notification-bell";

const NavigationContext = createContext<() => void>(() => {});
export function useCommandPalette() {
  return useContext(NavigationContext);
}
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "brand-gradient inline-flex size-9 shrink-0 items-center justify-center rounded-sm text-primary-foreground",
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M5 7h10l-4 5H5M9 17h10l-4-5H9"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
function Sidebar({
  onNavigate,
  context,
}: {
  onNavigate?: () => void;
  context?: ShellContext;
}) {
  const pathname = usePathname();
  const tokens = useMotionTokens();
  const [help, setHelp] = useState(false);
  const helpTrigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Link
        prefetch={false}
        href="/"
        onClick={onNavigate}
        aria-label="TASKFLOW — обзор"
        className="flex h-topbar shrink-0 items-center gap-3 px-6"
      >
        <BrandMark />
        <span className="text-sm font-extrabold tracking-brand">TASKFLOW</span>
      </Link>
      {context ? (
        <ContextSwitcher context={context} onNavigate={onNavigate} />
      ) : (
        <div className="mx-4 mb-6 flex items-center gap-3 rounded-md bg-surface px-3 py-3">
          <Layers3 className="text-muted" size={18} aria-hidden="true" />
          <p className="text-sm font-medium">Рабочая среда</p>
        </div>
      )}
      <nav
        aria-label="Основная навигация"
        className="min-h-0 flex-1 overflow-y-auto px-3"
      >
        {["Обзор", "Работа", "Пространство", "Инструменты"].map((group) => (
          <div key={group} className="mb-5">
            <p className="mb-2 px-3 text-xs text-subtle">{group}</p>
            <div className="space-y-1">
              {navigation
                .filter((item) => item.group === group)
                .map((item) => (
                  <Link
                    prefetch={false}
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={
                      pathname === item.href ||
                      (item.href !== "/" &&
                        pathname.startsWith(item.href + "/"))
                        ? "page"
                        : undefined
                    }
                    className={cn(
                      "state relative flex min-h-11 items-center gap-3 rounded-sm px-3 text-sm",
                      pathname === item.href ||
                        (item.href !== "/" &&
                          pathname.startsWith(item.href + "/"))
                        ? "text-primary"
                        : "text-muted hover:bg-surface hover:text-foreground",
                    )}
                  >
                    {(pathname === item.href ||
                      (item.href !== "/" &&
                        pathname.startsWith(item.href + "/"))) && (
                      <motion.span
                        layoutId={
                          onNavigate ? "mobile-active" : "desktop-active"
                        }
                        transition={{
                          duration: tokens.duration,
                          ease: tokens.ease,
                        }}
                        className="absolute inset-0 rounded-sm bg-primary-tint"
                      />
                    )}
                    <item.icon
                      size={18}
                      className="relative"
                      aria-hidden="true"
                    />
                    <span className="relative">{item.label}</span>
                    {(pathname === item.href ||
                      (item.href !== "/" &&
                        pathname.startsWith(item.href + "/"))) && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-3 left-0 top-3 w-0.5 bg-primary"
                      />
                    )}
                    {item.href === "/design-system" && (
                      <span
                        className="relative ml-auto size-1.5 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                    )}
                  </Link>
                ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="shrink-0 border-t border-border p-4">
        <Button
          variant="ghost"
          ref={helpTrigger}
          className="w-full justify-start"
          onClick={() => setHelp(true)}
        >
          <HelpCircle size={18} aria-hidden="true" />О текущей версии
          <ArrowUpRight size={14} className="ml-auto" aria-hidden="true" />
        </Button>
        <p className="px-3 pt-2 text-xs text-subtle">
          Версия 0.9 <span className="px-1">·</span> PHASE 9
        </p>
      </div>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            helpTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">
              Основа для будущей работы
            </DialogTitle>
            <DialogDescription className="text-sm text-muted">
              Доступны задачи, подзадачи, теги, комментарии и управление
              сессиями. Остальные модули ещё в разработке.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3 text-sm">
            {[
              "PHASE 0 — окружение подготовлено",
              "PHASE 1 — архитектура подготовлена",
              "PHASE 2 — интерфейс и компоненты",
              "PHASE 3 — вход и управление сессиями",
              "PHASE 4 — задачи, подзадачи и обсуждения",
              "PHASE 5 — проекты, доступ и канбан",
              "PHASE 6 — календарь, повторы и часовые пояса",
              "PHASE 7 — команды, приглашения и роли",
              "PHASE 8 — уведомления, напоминания и фоновая доставка",
              "PHASE 9 — AI-ассистент с подтверждением действий",
            ].map((text) => (
              <li className="flex items-center gap-3" key={text}>
                <Check size={16} className="text-primary" aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm text-muted">
            Регистрация, подтверждение почты и восстановление пароля работают.
            Задачи, проекты, участники и приглашения сохраняются в базе.
            Уведомления приходят в реальном времени, напоминания и письма
            отправляет фоновый обработчик. AI-ассистент предлагает план дня,
            подзадачи и приоритеты — изменения только после вашего подтверждения.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
export function AppShell({
  children,
  context,
}: React.PropsWithChildren<{ context?: ShellContext }>) {
  const pathname = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    menuTrigger.current = event.currentTarget;
    setMenu(true);
  };
  const [command, setCommand] = useState(false);
  const commandTrigger = useRef<HTMLElement | null>(null);
  const openCommand = useCallback(() => {
    commandTrigger.current = document.activeElement as HTMLElement;
    setCommand(true);
  }, []);
  const current =
    allNavigation.find((item) => item.href === pathname) ??
    allNavigation.find(
      (item) => item.href !== "/" && pathname.startsWith(item.href + "/"),
    );
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!command)
          commandTrigger.current = document.activeElement as HTMLElement;
        setCommand((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [command]);
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={250}>
        <ToastProvider>
          <NavigationContext.Provider value={openCommand}>
            <a
              href="#main-content"
              className="fixed left-4 top-4 z-80 -translate-y-24 rounded-sm bg-primary px-4 py-3 text-sm text-primary-foreground focus:translate-y-0"
            >
              К содержимому
            </a>
            <aside className="fixed inset-y-0 left-0 z-30 hidden w-sidebar bg-sidebar lg:block">
              <Sidebar context={context} />
            </aside>
            <div className="min-h-dvh lg:pl-sidebar">
              <header className="sticky top-0 z-20 flex h-topbar items-center justify-between gap-3 border-b border-border bg-background px-4 sm:px-8 xl:px-10">
                <div className="flex min-w-0 items-center gap-3">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Открыть меню"
                    className="lg:hidden"
                    onClick={openMenu}
                    aria-haspopup="dialog"
                    aria-expanded={menu}
                    aria-controls="mobile-navigation"
                  >
                    <Menu size={20} />
                  </Button>
                  <div className="hidden items-center gap-3 text-sm text-subtle sm:flex">
                    <span>TASKFLOW</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </div>
                  <span className="truncate text-sm font-medium">
                    {current?.label ?? "Страница"}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <Button
                    variant="ghost"
                    onClick={openCommand}
                    aria-label="Найти раздел"
                    className="gap-3 px-3"
                  >
                    <Search size={18} aria-hidden="true" />
                    <span className="hidden text-muted md:inline">
                      Найти раздел
                    </span>
                  </Button>
                  <kbd
                    aria-hidden="true"
                    className="hidden rounded-xs bg-raised px-1.5 py-0.5 font-mono text-xs text-subtle md:inline"
                  >
                    ⌘ K
                  </kbd>
                  <span className="hidden h-5 w-px bg-border sm:block" />
                  <NotificationBell
                    organizationId={context?.currentOrgId ?? null}
                  />
                  <Badge tone="primary" className="hidden sm:inline-flex">
                    PHASE 9
                  </Badge>
                  <BrandMark className="size-8 lg:hidden" />
                </div>
              </header>
              <main
                id="main-content"
                tabIndex={-1}
                className="mx-auto max-w-content px-5 pb-28 pt-8 outline-none sm:px-8 sm:pt-10 lg:pb-10 xl:px-10"
              >
                {children}
              </main>
            </div>
            <nav
              aria-label="Мобильная навигация"
              className="mobile-safe fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-border bg-sidebar px-2 pt-2 lg:hidden"
            >
              {[
                navigation[0]!,
                navigation[1]!,
                navigation[4]!,
                navigation[7]!,
              ].map((item) => (
                <Link
                  prefetch={false}
                  key={item.href}
                  href={item.href}
                  aria-current={
                    pathname === item.href ||
                    (item.href !== "/" && pathname.startsWith(item.href + "/"))
                      ? "page"
                      : undefined
                  }
                  className={cn(
                    "mobile-nav-link state flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-sm px-1 text-xs",
                    pathname === item.href ||
                      (item.href !== "/" &&
                        pathname.startsWith(item.href + "/"))
                      ? "bg-primary-tint text-primary"
                      : "text-muted hover:bg-surface",
                  )}
                >
                  <item.icon size={19} aria-hidden="true" />
                  {item.label === "Уведомления" ? "Входящие" : item.label}
                </Link>
              ))}
              <Button
                variant="ghost"
                aria-label="Ещё разделы"
                className="min-h-14 flex-1 flex-col gap-1 px-1 text-xs"
                onClick={openMenu}
                aria-haspopup="dialog"
                aria-expanded={menu}
                aria-controls="mobile-navigation"
              >
                <MoreHorizontal size={20} aria-hidden="true" />
                Ещё
              </Button>
            </nav>
            <Sheet open={menu} onOpenChange={setMenu}>
              <SheetContent
                id="mobile-navigation"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  menuTrigger.current?.focus();
                }}
                side="left"
                className="flex flex-col bg-sidebar p-0"
              >
                <SheetTitle className="sr-only">Меню TASKFLOW</SheetTitle>
                <SheetDescription className="sr-only">
                  Все разделы приложения
                </SheetDescription>
                <Sidebar context={context} onNavigate={() => setMenu(false)} />
              </SheetContent>
            </Sheet>
            <Dialog open={command} onOpenChange={setCommand}>
              <DialogContent
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  const target = commandTrigger.current;
                  if (target?.isConnected) target.focus();
                  else document.getElementById("main-content")?.focus();
                }}
                className="p-3 pt-5"
              >
                <DialogTitle className="sr-only">Быстрый переход</DialogTitle>
                <DialogDescription className="sr-only">
                  Найдите раздел. Стрелки для выбора, Enter для перехода, Escape
                  для закрытия.
                </DialogDescription>
                <Command label="Найти раздел">
                  <CommandInput
                    aria-label="Найти раздел"
                    placeholder="Куда перейдём?"
                  />
                  <CommandList label="Разделы TASKFLOW">
                    <CommandEmpty className="p-8 text-center text-sm text-muted">
                      Раздел не найден. Попробуйте другое название.
                    </CommandEmpty>
                    <CommandGroup heading="Разделы">
                      {allNavigation.map((item) => (
                        <CommandItem
                          key={item.href}
                          value={item.label}
                          onSelect={() => {
                            setCommand(false);
                            router.push(item.href);
                          }}
                        >
                          <span className="flex items-center gap-3">
                            <item.icon size={18} aria-hidden="true" />
                            {item.label}
                          </span>
                          <span className="text-xs text-muted">
                            {item.phase <= 9
                              ? "Доступно"
                              : `Фаза ${item.phase}`}
                          </span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
                <div className="flex items-center gap-2 border-t border-border px-3 pt-3 text-xs text-subtle">
                  <CommandIcon size={14} aria-hidden="true" />
                  Навигация без лишних движений
                </div>
              </DialogContent>
            </Dialog>
          </NavigationContext.Provider>
        </ToastProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}
