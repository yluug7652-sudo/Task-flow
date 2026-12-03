import { writeFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs/promises";
const routes = [
  "/",
  "/tasks",
  "/projects",
  "/kanban",
  "/calendar",
  "/goals",
  "/workspace",
  "/notifications",
  "/analytics",
  "/ai",
  "/settings",
  "/settings/billing",
  "/settings/integrations",
  "/admin",
  "/design-system",
];
const screenshots = "../../docs/checks/phase9/screens";
test("all routes answer, have real headings, no invented product records", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const route of routes) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(
      page.locator("main").getByRole("heading", { level: 1 }),
    ).toBeVisible();
    if (
      ![
        "/",
        "/tasks",
        "/projects",
        "/kanban",
        "/calendar",
        "/design-system",
        "/settings",
        "/workspace",
        "/notifications",
        "/ai",
      ].includes(route)
    )
      await expect(page.getByText(/Появится в фазе/)).toBeVisible();
  }
  expect(errors).toEqual([]);
});
for (const width of [1440, 834, 390]) {
  test(`responsive screenshots and axe at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await fs.mkdir(screenshots, { recursive: true });
    for (const [route, name] of [
      ["/", "overview"],
      ["/tasks", "tasks"],
      ["/design-system", "design-system"],
    ]) {
      await page.goto(route!);
      await page.evaluate(() => document.fonts.ready);
      await expect(
        page.locator("main").getByRole("heading", { level: 1 }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const a11y = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      await fs.writeFile(
        `../../docs/checks/phase9/axe-${name}-${width}.json`,
        JSON.stringify(a11y, null, 2),
      );
      expect(a11y.violations).toEqual([]);
      await page.screenshot({
        path: `${screenshots}/${name}-${width}.png`,
        fullPage: true,
        animations: "disabled",
      });
      if (name === "overview")
        await page.screenshot({
          path: `${screenshots}/${name}-viewport-${width}.png`,
          animations: "disabled",
        });
    }
    await page.goto("/design-system");
    for (const [tab, name] of [
      ["Компоненты", "components"],
      ["Взаимодействие", "interaction"],
    ]) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      await fs.writeFile(
        `../../docs/checks/phase9/axe-${name}-${width}.json`,
        JSON.stringify(result, null, 2),
      );
      expect(result.violations).toEqual([]);
      await page.screenshot({
        path: `${screenshots}/${name}-${width}.png`,
        fullPage: true,
        animations: "disabled",
      });
      if (name === "overview")
        await page.screenshot({
          path: `${screenshots}/${name}-viewport-${width}.png`,
          animations: "disabled",
        });
    }
  });
}
test("command palette filters, routes and restores focus; keyboard tabs work", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("dialog", { name: "Быстрый переход" }),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page
    .getByRole("combobox", { name: "Найти раздел" })
    .fill("Дизайн-система");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/design-system");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const trigger = page.getByRole("banner").getByRole("button", {
    name: "Найти раздел",
    exact: true,
  });
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.getByRole("tab", { name: "Основы", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Компоненты", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Найти раздел", exact: true })
    .click();
  await page.getByRole("combobox", { name: "Найти раздел" }).fill("Задачи");
  await page.getByRole("option", { name: /^Задачи/ }).click();
  await expect(page).toHaveURL("/tasks");
});
test("showcase form, select, checkbox, switch, skeleton, layers and toast really interact", async ({
  page,
}) => {
  await page.goto("/design-system");
  await page.getByRole("tab", { name: "Компоненты", exact: true }).click();
  await page.getByRole("button", { name: "Проверить форму" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "минимум два",
  );
  await page
    .getByRole("textbox", { name: "Название примера" })
    .fill("Рабочий ритм");
  await page
    .getByRole("textbox", { name: "Короткое описание" })
    .fill("Только пример");
  await page.getByRole("combobox", { name: "Плотность примера" }).click();
  await page.getByRole("option", { name: "Свободная" }).click();
  await expect(
    page.getByRole("combobox", { name: "Плотность примера" }),
  ).toContainText("Свободная");
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("checkbox")).toBeChecked();
  await page.getByRole("switch").uncheck();
  await expect(page.getByRole("switch")).not.toBeChecked();
  await page.getByRole("button", { name: "Проверить форму" }).click();
  await expect(
    page.getByRole("status", { name: "Результат проверки формы" }),
  ).toContainText("Ничего не сохранено на сервере");
  await page.getByRole("button", { name: "Закрыть уведомление" }).click();
  await page.getByRole("button", { name: "Показать загрузку" }).click();
  await expect(
    page.getByRole("status", {
      name: "Загрузка демонстрационного содержимого",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Завершить загрузку" }).click();
  await page.getByRole("tab", { name: "Взаимодействие", exact: true }).click();
  const dialogTrigger = page.getByRole("button", { name: "Открыть диалог" });
  await dialogTrigger.click();
  await expect(
    page.getByRole("dialog", { name: "Один понятный вопрос" }),
  ).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.contains(document.activeElement)),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialogTrigger).toBeFocused();
  await page.getByRole("button", { name: "Боковая панель" }).click();
  await expect(
    page.getByRole("dialog", { name: "Чуть больше контекста" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Вернуться к витрине" }).click();
  await page.getByRole("button", { name: "Меню действий" }).click();
  await page.getByRole("menuitem", { name: "Первый пункт" }).click();
  await expect(
    page.getByRole("status", { name: "Выбор пункта меню" }),
  ).toContainText("Выбран первый пункт");
  await page.getByRole("button", { name: "Закрыть уведомление" }).click();
  await page.getByRole("button", { name: "Показать toast" }).click();
  await expect(page.getByText("Всё под контролем")).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});
test("mobile drawer routes and closes, bottom navigation is reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Ещё разделы" }).click();
  const menu = page.getByRole("dialog", { name: "Меню TASKFLOW" });
  await expect(menu).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
  await menu.getByRole("link", { name: "Календарь", exact: true }).click();
  await expect(page).toHaveURL("/calendar");
  await expect(menu).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Мобильная навигация" })
    .getByRole("link", { name: "Задачи", exact: true })
    .click();
  await expect(page).toHaveURL("/tasks");
  const trigger = page.getByRole("button", { name: "Открыть меню" });
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
test("reduced motion disables CSS animation and Framer transforms", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/design-system");
  await page.getByRole("tab", { name: "Взаимодействие", exact: true }).click();
  await page.getByRole("button", { name: "Повторить анимацию" }).click();
  const transform = await page
    .getByTestId("motion-sample")
    .evaluate((el) => getComputedStyle(el).transform);
  expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(transform);
  await page.getByRole("tab", { name: "Компоненты", exact: true }).click();
  await page.getByRole("button", { name: "Показать загрузку" }).click();
  expect(
    await page
      .locator(".skeleton")
      .first()
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("none");
});

test("Проекты naming and fixed sidebar remain correct on a long page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/projects");
  await expect(
    page.locator("main").getByRole("heading", { level: 1 }),
  ).toHaveText("Проекты");
  await expect(page).toHaveTitle("Проекты · TASKFLOW");
  await expect(page.locator("main")).toContainText(
    "Объединяйте задачи общей целью.",
  );
  const sidebar = page.getByRole("complementary");
  await expect(
    sidebar.getByRole("link", { name: "Проекты", exact: true }),
  ).toHaveAttribute("href", "/projects");
  await expect(page.getByText("Jobs", { exact: true })).toHaveCount(0);
  await page.screenshot({
    path: `${screenshots}/projects-1440.png`,
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Найти раздел", exact: true })
    .click();
  await page.getByRole("combobox", { name: "Найти раздел" }).fill("Проекты");
  await page.getByRole("option", { name: /^Проекты/ }).click();
  await expect(page).toHaveURL("/projects");
  await page.goto("/design-system");
  const measure = () =>
    sidebar.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        position: getComputedStyle(el).position,
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        viewport: innerHeight,
        scrollY,
        documentHeight: document.documentElement.scrollHeight,
      };
    });
  const before = await measure();
  expect(before.documentHeight).toBeGreaterThan(before.viewport);
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
  const after = await measure();
  expect(after.scrollY).toBeGreaterThan(0);
  for (const result of [before, after]) {
    expect(result.position).toBe("fixed");
    expect(result.top).toBe(0);
    expect(result.bottom).toBe(result.viewport);
    expect(result.height).toBe(result.viewport);
  }
  await expect(
    sidebar.getByRole("button", { name: "О текущей версии" }),
  ).toBeInViewport();
  await expect(sidebar.getByText("PHASE 9", { exact: false })).toBeVisible();
  await sidebar.getByRole("button", { name: "О текущей версии" }).click();
  await expect(
    page.getByText("PHASE 5 — проекты, доступ и канбан"),
  ).toBeVisible();
  await expect(
    page.getByText("Вход и безопасность появятся в фазе 3."),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await fs.writeFile(
    "../../docs/checks/phase9/sidebar-geometry.json",
    JSON.stringify({ before, after }, null, 2),
  );
  await page.screenshot({
    path: `${screenshots}/sidebar-bottom-1440.png`,
    animations: "disabled",
  });
});

test("account security screen is responsive and accessible", async ({
  page,
}) => {
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/settings");
    await page.evaluate(() => document.fonts.ready);
    await expect(
      page.getByRole("heading", { name: "Активные сессии" }),
    ).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    await writeFile(
      "../../docs/checks/phase9/axe-settings-" + width + ".json",
      JSON.stringify(axe, null, 2),
    );
    expect(axe.violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: "../../docs/checks/phase9/screens/settings-" + width + ".png",
      fullPage: true,
    });
  }
});
