"use client";
import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import {
  ArrowUpRight,
  ArrowRight,
  MoreHorizontal,
  Copy,
  Keyboard,
  Palette,
  Play,
  RotateCcw,
  Check,
  Component,
  MousePointer2,
  Inbox,
  ChevronDown,
  Search,
} from "lucide-react";
import {
  Button,
  Input,
  Textarea,
  Label,
  Badge,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Checkbox,
  Switch,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Avatar,
  AvatarFallback,
  Skeleton,
  EmptyState,
  useToast,
} from "@/components/ui/primitives";
import { motion, useMotionTokens } from "@/components/ui/motion";
import { useCommandPalette } from "@/components/app-shell";
const sampleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Введите минимум два символа.")
    .max(80, "Не больше 80 символов."),
  description: z.string().max(280, "Не больше 280 символов."),
});
const colors = [
  ["--background", "Deep black"],
  ["--surface", "Graphite"],
  ["--surface-raised", "Dark slate"],
  ["--primary", "Soft violet"],
  ["--accent", "Electric blue"],
  ["--foreground", "Cloud"],
];
function SectionHeader({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-6 flex gap-4">
      <span className="pt-1 font-mono text-xs text-primary">{number}</span>
      <div>
        <h2 className="text-lg font-semibold tracking-tight sm:text-xl">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
    </div>
  );
}
export function DesignSystem() {
  const notify = useToast();
  const openCommand = useCommandPalette();
  const tokens = useMotionTokens();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [format, setFormat] = useState("compact");
  const [checked, setChecked] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formResult, setFormResult] = useState("");
  const [dialog, setDialog] = useState(false);
  const [motionKey, setMotionKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("foundations");
  const [menuAction, setMenuAction] = useState("");
  const reset = () => {
    setName("");
    setDescription("");
    setFormat("compact");
    setChecked(false);
    setEnabled(true);
    setErrors({});
    setFormResult("");
  };
  const selectAction = (value: string) => {
    setMenuAction(value);
    notify(value, "Локальная демонстрация. Данные не менялись.");
  };
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs text-muted">
            <span className="size-1.5 rounded-full bg-primary" />
            TASKFLOW / Quiet Current
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Детали создают ощущение.
          </h1>
          <p className="mt-3 max-w-2xl text-sm text-muted">
            Живая дизайн-система: единый визуальный язык для спокойной,
            сосредоточенной работы.
          </p>
        </div>
        <Badge tone="primary">Дизайн-система · v0.2</Badge>
      </div>
      <div className="surface-gradient flex flex-col justify-between gap-6 rounded-xl p-6 sm:p-8 md:flex-row md:items-center">
        <div>
          <h2 className="text-xl font-medium tracking-tight">
            Тихий интерфейс. Ясная иерархия.
          </h2>
          <p className="mt-2 max-w-lg text-sm text-muted">
            Manrope, прохладные поверхности и один мягкий акцент.
            <br className="hidden sm:block" />
            Каждый компонент говорит на одном языке.
          </p>
        </div>
        <div className="flex shrink-0 gap-2" aria-label="Фирменная палитра">
          {colors.slice(0, 5).map(([token, label]) => (
            <span
              key={token}
              title={label}
              className="size-10 rounded-full sm:size-14"
              style={{ background: `var(${token})` }}
            />
          ))}
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Разделы дизайн-системы">
          <TabsTrigger value="foundations">Основы</TabsTrigger>
          <TabsTrigger value="components">Компоненты</TabsTrigger>
          <TabsTrigger value="interaction">Взаимодействие</TabsTrigger>
        </TabsList>
        <TabsContent value="foundations">
          <div className="space-y-10">
            <section>
              <SectionHeader
                number="01"
                title="Цвет, который помогает ориентироваться"
                description="Нейтральные поверхности — для содержания. Violet — для действия. Blue — для контекста."
              />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {colors.map(([token, label]) => (
                  <div
                    key={token}
                    className="overflow-hidden rounded-lg bg-surface"
                  >
                    <div
                      className="h-24"
                      style={{ background: `var(${token})` }}
                    />
                    <div className="p-3">
                      <p className="text-xs font-semibold">{label}</p>
                      <code className="mt-1 block break-all font-mono text-xs text-muted">
                        {token}
                      </code>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <SectionHeader
                number="02"
                title="Типографика с характером"
                description="Manrope Variable, включая кириллицу. Шрифт хранится локально — без запросов к Google Fonts."
              />
              <Card className="grid gap-8 xl:grid-cols-2">
                <div>
                  <p className="mb-4 text-xs text-subtle">
                    Заголовок / 36–44 / 600
                  </p>
                  <p className="text-3xl font-semibold tracking-tight sm:text-4xl">
                    Важное —<br />
                    на первом плане.
                  </p>
                </div>
                <div className="space-y-5">
                  <div>
                    <p className="mb-2 text-xs text-subtle">
                      Основной текст / 15 / 400
                    </p>
                    <p>
                      Интерфейс не должен требовать внимания к себе. Он помогает
                      видеть следующий шаг и оставаться в потоке.
                    </p>
                  </div>
                  <div>
                    <p className="mb-2 text-xs text-subtle">
                      Подпись / 12 / 500
                    </p>
                    <p className="text-xs font-medium text-muted">
                      Аккуратные детали. Чёткие подписи. Предсказуемое
                      поведение.
                    </p>
                  </div>
                  <p className="font-mono text-sm text-accent">
                    0123456789 / Aa Бб Вв / 4 px grid
                  </p>
                </div>
              </Card>
            </section>
            <section>
              <SectionHeader
                number="03"
                title="Ритм, форма и движение"
                description="Базовый шаг 4 px. Поверхности разделяются тоном, а не декоративными рамками."
              />
              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <Palette
                    size={20}
                    className="mb-4 text-primary"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold">
                    Контролируемая глубина
                  </h3>
                  <p className="mt-2 text-xs text-muted">
                    Радиусы 4 / 8 / 12 / 16 / 24 px. Тени — только для плавающих
                    слоёв.
                  </p>
                </Card>
                <Card>
                  <MousePointer2
                    size={20}
                    className="mb-4 text-accent"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold">
                    Доступность по умолчанию
                  </h3>
                  <p className="mt-2 text-xs text-muted">
                    Видимый фокус, семантика Radix, контраст AA, клавиатура и
                    предсказуемый Escape.
                  </p>
                </Card>
                <Card>
                  <Play
                    size={20}
                    className="mb-4 text-primary"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold">Движение без шума</h3>
                  <p className="mt-2 text-xs text-muted">
                    180 ms, единая easing-кривая. При reduced motion переходы и
                    пульсация отключаются.
                  </p>
                </Card>
              </div>
            </section>
          </div>
        </TabsContent>
        <TabsContent value="components">
          <div className="space-y-10">
            <section>
              <SectionHeader
                number="01"
                title="Действия и состояния"
                description="Кнопки не притворяются функциями продукта: каждое действие здесь — локальная демонстрация."
              />
              <Card>
                <div className="flex flex-wrap gap-3">
                  <Button
                    onClick={() =>
                      notify(
                        "Основное действие",
                        "Демонстрационный клик обработан.",
                      )
                    }
                  >
                    Основное действие
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => notify("Вторичное действие")}
                  >
                    Вторичное
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => notify("Нейтральное действие")}
                  >
                    Без заливки
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() =>
                      notify(
                        "Без удаления",
                        "Это пример оформления. Ничего не удалено.",
                      )
                    }
                  >
                    Опасное действие
                  </Button>
                  <Button disabled>Недоступно</Button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label="Сведения о компоненте"
                        onClick={() =>
                          notify(
                            "Сведения о компоненте",
                            "Button с доступной подсказкой. Локальный пример.",
                          )
                        }
                      >
                        <Component size={18} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      Подсказка доступна мышью и с клавиатуры.
                    </TooltipContent>
                  </Tooltip>
                </div>
                <div className="mt-6 flex flex-wrap gap-2">
                  <Badge>Нейтральный</Badge>
                  <Badge tone="primary">Активный</Badge>
                  <Badge tone="accent">Информация</Badge>
                  <Badge tone="success">Готово</Badge>
                  <Badge tone="warning">Внимание</Badge>
                  <Badge tone="danger">Ошибка</Badge>
                </div>
              </Card>
            </section>
            <section>
              <SectionHeader
                number="02"
                title="Ввод с понятной обратной связью"
                description="Форма проверяется Zod. Значения живут только в памяти вкладки и не отправляются на сервер."
              />
              <div className="grid items-start gap-4 xl:grid-cols-12">
                <Card className="xl:col-span-8">
                  <form
                    aria-label="Демонстрационная форма"
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      const result = sampleSchema.safeParse({
                        name,
                        description,
                      });
                      if (!result.success) {
                        const flat = z.flattenError(result.error).fieldErrors;
                        setErrors({
                          name: flat.name?.[0] ?? "",
                          description: flat.description?.[0] ?? "",
                        });
                        setFormResult("Исправьте отмеченные поля.");
                        return;
                      }
                      setErrors({});
                      setFormResult(
                        `Проверка пройдена: «${result.data.name}». Ничего не сохранено на сервере.`,
                      );
                      notify(
                        "Форма проверена",
                        "Только локальная демонстрация, без сохранения.",
                      );
                    }}
                    className="space-y-5"
                  >
                    <div className="space-y-2">
                      <Label htmlFor="demo-name">Название примера</Label>
                      <Input
                        id="demo-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Например, мой рабочий ритм"
                        maxLength={80}
                        aria-invalid={!!errors.name}
                        aria-describedby={
                          errors.name ? "name-error" : "name-hint"
                        }
                      />
                      {errors.name ? (
                        <p
                          id="name-error"
                          className="text-xs text-danger"
                          role="alert"
                        >
                          {errors.name}
                        </p>
                      ) : (
                        <p id="name-hint" className="text-xs text-muted">
                          От 2 до 80 символов. Это не создание задачи.
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="demo-description">
                        Короткое описание
                      </Label>
                      <Textarea
                        id="demo-description"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Что поможет сосредоточиться?"
                        maxLength={280}
                        aria-invalid={!!errors.description}
                        aria-describedby="description-hint"
                      />
                      <p id="description-hint" className="text-xs text-muted">
                        {description.length} из 280 символов
                        {errors.description ? ` · ${errors.description}` : ""}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="demo-format">Плотность примера</Label>
                      <Select value={format} onValueChange={setFormat}>
                        <SelectTrigger
                          id="demo-format"
                          aria-describedby="format-hint"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="compact">Компактная</SelectItem>
                          <SelectItem value="comfortable">Свободная</SelectItem>
                          <SelectItem value="system">Системная</SelectItem>
                        </SelectContent>
                      </Select>
                      <p id="format-hint" className="text-xs text-muted">
                        Выбор отображается здесь; настройки приложения не
                        меняются.
                      </p>
                    </div>
                    <div className="flex items-center">
                      <Checkbox
                        id="demo-checkbox"
                        checked={checked}
                        onCheckedChange={(v) => setChecked(v === true)}
                      />
                      <Label
                        htmlFor="demo-checkbox"
                        className="cursor-pointer py-3"
                      >
                        Я понимаю, что это демонстрация
                      </Label>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <Label htmlFor="demo-switch">
                          Пример переключателя
                        </Label>
                        <p className="text-xs text-muted">
                          {enabled ? "Включён" : "Выключен"} · только локальное
                          состояние
                        </p>
                      </div>
                      <Switch
                        id="demo-switch"
                        checked={enabled}
                        onCheckedChange={setEnabled}
                      />
                    </div>
                    <div className="flex flex-wrap gap-3 border-t border-border pt-5">
                      <Button type="submit">
                        Проверить форму
                        <Check size={16} aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" onClick={reset}>
                        <RotateCcw size={16} aria-hidden="true" />
                        Сбросить пример
                      </Button>
                    </div>
                    <p
                      className="text-sm text-muted"
                      role="status"
                      aria-label="Результат проверки формы"
                      aria-live="polite"
                    >
                      {formResult}
                    </p>
                  </form>
                </Card>
                <Card className="xl:col-span-4">
                  <CardHeader>
                    <CardTitle>Состояния поля</CardTitle>
                    <CardDescription>
                      Подпись и причина ошибки всегда рядом.
                    </CardDescription>
                  </CardHeader>
                  <div className="space-y-5">
                    <div className="space-y-2">
                      <Label htmlFor="disabled-example">Недоступное поле</Label>
                      <Input
                        id="disabled-example"
                        placeholder="Ожидает подключения"
                        disabled
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="invalid-example">Пример ошибки</Label>
                      <Input
                        id="invalid-example"
                        defaultValue="!"
                        aria-invalid="true"
                        aria-describedby="invalid-help"
                      />
                      <p id="invalid-help" className="text-xs text-danger">
                        Нужно хотя бы два символа.
                      </p>
                    </div>
                    <div className="rounded-md bg-sidebar p-4 text-xs text-muted">
                      Фокус виден на Tab. Ошибка обозначена текстом, а не только
                      цветом.
                    </div>
                  </div>
                </Card>
              </div>
            </section>
            <section>
              <SectionHeader
                number="03"
                title="Поверхности, аватары и ожидание"
                description="Системные состояния остаются полезными даже без реальных данных."
              />
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Avatar + Card</CardTitle>
                    <CardDescription>
                      Образец компонента, не профиль пользователя.
                    </CardDescription>
                  </CardHeader>
                  <div className="flex items-center gap-4">
                    <Avatar aria-label="Демонстрационный аватар DS">
                      <AvatarFallback>DS</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="text-sm font-medium">Образец аватара</p>
                      <p className="text-xs text-muted">
                        Инициалы вместо внешнего изображения
                      </p>
                    </div>
                  </div>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Skeleton</CardTitle>
                    <CardDescription>
                      Переключите демонстрацию загрузки.
                    </CardDescription>
                  </CardHeader>
                  {loading ? (
                    <div
                      role="status"
                      aria-label="Загрузка демонстрационного содержимого"
                      className="space-y-3"
                    >
                      <Skeleton className="h-5 w-3/4" />
                      <Skeleton className="w-full" />
                      <Skeleton className="w-1/2" />
                      <span className="sr-only">
                        Загрузка демонстрационного содержимого
                      </span>
                    </div>
                  ) : (
                    <p className="text-sm text-muted">
                      Содержимое примера доступно. Настоящий запрос не
                      выполняется.
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    className="mt-5"
                    onClick={() => setLoading((v) => !v)}
                  >
                    {loading ? "Завершить загрузку" : "Показать загрузку"}
                  </Button>
                </Card>
                <Card className="md:col-span-2">
                  <EmptyState
                    compact
                    icon={Inbox}
                    title="Место для важного"
                    description="Это образец пустого состояния. В рабочих разделах здесь будут объяснение и следующий доступный шаг."
                  >
                    <Button variant="secondary" onClick={openCommand}>
                      <Search size={16} aria-hidden="true" />
                      Найти раздел
                    </Button>
                  </EmptyState>
                </Card>
              </div>
            </section>
          </div>
        </TabsContent>
        <TabsContent value="interaction">
          <div className="space-y-10">
            <section>
              <SectionHeader
                number="01"
                title="Слои с уважением к фокусу"
                description="Модальные слои удерживают фокус и возвращают его к триггеру. Escape закрывает текущий слой."
              />
              <Card>
                <div className="flex flex-wrap gap-3">
                  <Dialog open={dialog} onOpenChange={setDialog}>
                    <DialogTrigger asChild>
                      <Button>
                        Открыть диалог
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle className="text-xl font-semibold">
                          Один понятный вопрос
                        </DialogTitle>
                        <DialogDescription className="text-sm text-muted">
                          Пример доступного диалога. Никаких изменений за
                          пределами этой страницы.
                        </DialogDescription>
                      </DialogHeader>
                      <p className="text-sm text-muted">
                        Tab перемещает фокус внутри. Escape закрывает диалог и
                        возвращает вас к кнопке.
                      </p>
                      <DialogFooter>
                        <DialogClose asChild>
                          <Button variant="secondary">Отмена</Button>
                        </DialogClose>
                        <Button
                          onClick={() => {
                            setDialog(false);
                            notify(
                              "Подтверждение принято",
                              "Это демонстрация диалога.",
                            );
                          }}
                        >
                          Подтвердить пример
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                  <Sheet>
                    <SheetTrigger asChild>
                      <Button variant="secondary">
                        Боковая панель
                        <ArrowRight size={16} aria-hidden="true" />
                      </Button>
                    </SheetTrigger>
                    <SheetContent>
                      <div className="space-y-6 pt-3">
                        <div className="space-y-2 pr-10">
                          <SheetTitle className="text-xl font-semibold">
                            Чуть больше контекста
                          </SheetTitle>
                          <SheetDescription className="text-sm text-muted">
                            Панель для дополнительных деталей, без потери
                            текущего места.
                          </SheetDescription>
                        </div>
                        <Card className="bg-raised">
                          <p className="text-sm text-muted">
                            Это демонстрационный слой. В будущих фазах он сможет
                            показывать детали задачи.
                          </p>
                        </Card>
                        <SheetClose asChild>
                          <Button variant="secondary">
                            Вернуться к витрине
                          </Button>
                        </SheetClose>
                      </div>
                    </SheetContent>
                  </Sheet>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="secondary">
                        Меню действий
                        <ChevronDown size={16} aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuLabel>
                        Демонстрационные действия
                      </DropdownMenuLabel>
                      <DropdownMenuItem
                        onSelect={() => selectAction("Выбран первый пункт")}
                      >
                        <Copy size={16} aria-hidden="true" />
                        Первый пункт
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => selectAction("Выбран второй пункт")}
                      >
                        <MoreHorizontal size={16} aria-hidden="true" />
                        Второй пункт
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => selectAction("Выбран справочный пункт")}
                      >
                        <Keyboard size={16} aria-hidden="true" />
                        Сведения о клавиатуре
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      notify(
                        "Всё под контролем",
                        "Пример уведомления. Закройте его кнопкой или клавишей Escape после фокусировки через F8.",
                      )
                    }
                  >
                    Показать toast
                  </Button>
                  <Button variant="ghost" onClick={openCommand}>
                    <Search size={16} aria-hidden="true" />
                    Command palette<kbd className="font-mono text-xs">⌘K</kbd>
                  </Button>
                </div>
                {menuAction && (
                  <p
                    role="status"
                    aria-label="Выбор пункта меню"
                    className="mt-5 text-sm text-muted"
                  >
                    {menuAction}. Данные не менялись.
                  </p>
                )}
              </Card>
            </section>
            <section>
              <SectionHeader
                number="02"
                title="Движение с назначением"
                description="Framer Motion использует CSS-токены. Reduced motion убирает сдвиг и длительность."
              />
              <Card>
                <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
                  <div key={motionKey} className="flex items-center gap-4">
                    <motion.div
                      data-testid="motion-sample"
                      initial={{ opacity: 1, x: -tokens.distance }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{
                        duration: tokens.duration,
                        ease: tokens.ease,
                      }}
                      className="flex size-14 items-center justify-center rounded-md bg-primary-tint text-primary"
                    >
                      <Check size={24} aria-hidden="true" />
                    </motion.div>
                    <div>
                      <h3 className="text-sm font-semibold">
                        Подтверждение, а не украшение
                      </h3>
                      <p className="mt-1 text-xs text-muted">
                        180 ms · ease-out · без зацикленных эффектов
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => setMotionKey((v) => v + 1)}
                  >
                    <Play size={16} aria-hidden="true" />
                    Повторить анимацию
                  </Button>
                </div>
              </Card>
            </section>
            <section>
              <SectionHeader
                number="03"
                title="Клавиатура — полноценный способ работы"
                description="Все действия доступны без мыши. Порядок фокуса следует порядку содержимого."
              />
              <Card className="grid gap-5 sm:grid-cols-2">
                {[
                  ["Tab / Shift Tab", "Переход между элементами"],
                  ["⌘K / Ctrl K", "Найти любой раздел"],
                  ["↑ ↓ / Enter", "Выбрать пункт меню или поиска"],
                  ["Escape", "Закрыть текущий слой"],
                ].map(([key, text]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-4 border-b border-border py-3"
                  >
                    <p className="text-xs text-muted">{text}</p>
                    <kbd className="shrink-0 rounded-xs bg-raised px-2 py-1 font-mono text-xs">
                      {key}
                    </kbd>
                  </div>
                ))}
              </Card>
            </section>
          </div>
        </TabsContent>
      </Tabs>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-subtle">
        <p>Это витрина компонентов, не рабочие настройки и не CRUD.</p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-muted hover:bg-surface hover:text-primary"
        >
          Вернуться к обзору
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
