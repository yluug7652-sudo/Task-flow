import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Button,
  Input,
  Label,
  Textarea,
  Checkbox,
  Switch,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  ToastProvider,
  useToast,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  Avatar,
  AvatarFallback,
  Skeleton,
  EmptyState,
  Badge,
  Card,
} from "./primitives";
import { DesignSystem } from "@/components/design-system";
vi.mock("@/components/app-shell", () => ({ useCommandPalette: () => vi.fn() }));
vi.mock("@/components/ui/motion", () => ({
  useMotionTokens: () => ({ duration: 0, distance: 0, ease: [0, 0, 1, 1] }),
  motion: {
    div: ({
      children,
      ...props
    }: React.PropsWithChildren<Record<string, unknown>>) => {
      const clean = { ...props };
      delete clean.initial;
      delete clean.animate;
      delete clean.transition;
      return <div {...clean}>{children}</div>;
    },
  },
}));
describe("UI contracts", () => {
  it("Button handles click and disabled buttons do not", async () => {
    const user = userEvent.setup();
    const click = vi.fn();
    render(
      <>
        <Button onClick={click}>Действие</Button>
        <Button disabled onClick={click}>
          Отключено
        </Button>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Действие" }));
    await user.click(screen.getByRole("button", { name: "Отключено" }));
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("Button asChild remains a link", () => {
    render(
      <Button asChild>
        <a href="/tasks">Задачи</a>
      </Button>,
    );
    expect(screen.getByRole("link", { name: "Задачи" })).toHaveAttribute(
      "href",
      "/tasks",
    );
  });
  it("fields expose labels, error description and disabled state", () => {
    render(
      <>
        <Label htmlFor="field">Название</Label>
        <Input id="field" aria-invalid aria-describedby="error" />
        <p id="error">Нужно название</p>
        <Label htmlFor="notes">Описание</Label>
        <Textarea id="notes" disabled />
      </>,
    );
    expect(
      screen.getByRole("textbox", { name: "Название" }),
    ).toHaveAccessibleDescription("Нужно название");
    expect(screen.getByRole("textbox", { name: "Описание" })).toBeDisabled();
  });
  it("checkbox responds to Space", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Checkbox id="check" />
        <Label htmlFor="check">Согласие</Label>
      </>,
    );
    screen.getByRole("checkbox").focus();
    await user.keyboard(" ");
    expect(screen.getByRole("checkbox")).toBeChecked();
  });
  it("switch exposes checked state and keyboard behavior", async () => {
    const user = userEvent.setup();
    render(<Switch aria-label="Пример" />);
    screen.getByRole("switch").focus();
    await user.keyboard(" ");
    expect(screen.getByRole("switch")).toBeChecked();
  });
  it("dialog traps focus and returns it on Escape", async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Открыть</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Пример</DialogTitle>
          <DialogDescription>Описание</DialogDescription>
          <Button>Внутри</Button>
        </DialogContent>
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: "Открыть" }));
    expect(screen.getByRole("dialog", { name: "Пример" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Открыть" })).toHaveFocus();
  });
  it("tabs respond to arrow keys", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="one">
        <TabsList aria-label="Разделы">
          <TabsTrigger value="one">Первый</TabsTrigger>
          <TabsTrigger value="two">Второй</TabsTrigger>
        </TabsList>
        <TabsContent value="one">Один</TabsContent>
        <TabsContent value="two">Два</TabsContent>
      </Tabs>,
    );
    screen.getByRole("tab", { name: "Первый" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Второй" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Два");
  });
  it("select supports keyboard selection", async () => {
    const user = userEvent.setup();
    render(
      <Select defaultValue="one">
        <SelectTrigger aria-label="Формат">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="one">Первый</SelectItem>
          <SelectItem value="two">Второй</SelectItem>
        </SelectContent>
      </Select>,
    );
    screen.getByRole("combobox").focus();
    await user.keyboard("{Enter}{ArrowDown}{Enter}");
    expect(screen.getByRole("combobox")).toHaveTextContent("Второй");
  });
  it("dropdown executes real handler", async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Меню</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={select}>Пункт</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "Меню" }));
    await user.click(screen.getByRole("menuitem", { name: "Пункт" }));
    expect(select).toHaveBeenCalledOnce();
  });
  it("tooltip is available on keyboard focus", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button>Справка</Button>
          </TooltipTrigger>
          <TooltipContent>Подсказка</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    await user.tab();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Подсказка");
  });
  it("toast announces local result and can be dismissed", async () => {
    const user = userEvent.setup();
    function Example() {
      const notify = useToast();
      return (
        <Button onClick={() => notify("Готово", "Локальный пример")}>
          Показать
        </Button>
      );
    }
    render(
      <ToastProvider>
        <Example />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Показать" }));
    expect(await screen.findByText("Локальный пример")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Закрыть уведомление" }),
    );
    expect(screen.queryByText("Локальный пример")).not.toBeInTheDocument();
  });
  it("passive primitives render accessible content", () => {
    render(
      <Card>
        <Badge>Статус</Badge>
        <Avatar aria-label="Образец">
          <AvatarFallback>DS</AvatarFallback>
        </Avatar>
        <Skeleton data-testid="skeleton" />
        <EmptyState title="Нет данных" description="Честное пустое состояние" />
      </Card>,
    );
    expect(screen.getByRole("heading", { name: "Нет данных" })).toBeVisible();
    expect(screen.getByTestId("skeleton")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText("DS")).toBeVisible();
  });
  it("Zod form rejects blank and accepts valid values without a request", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <ToastProvider>
          <DesignSystem />
        </ToastProvider>
      </TooltipProvider>,
    );
    await user.click(screen.getByRole("tab", { name: "Компоненты" }));
    await user.click(screen.getByRole("button", { name: "Проверить форму" }));
    expect(screen.getByRole("alert")).toHaveTextContent("минимум два");
    await user.type(
      screen.getByRole("textbox", { name: "Название примера" }),
      "Рабочий ритм",
    );
    await user.click(screen.getByRole("button", { name: "Проверить форму" }));
    expect(
      screen.getByRole("status", { name: "Результат проверки формы" }),
    ).toHaveTextContent("Ничего не сохранено на сервере");
    await user.click(screen.getByRole("button", { name: "Сбросить пример" }));
    expect(
      screen.getByRole("textbox", { name: "Название примера" }),
    ).toHaveValue("");
  });
});
