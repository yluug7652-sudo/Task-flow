import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
const root = "../../docs/checks/phase9",
  screens = root + "/screens";
// Real account per scenario: do not spend another test's production120/min/user budget.
test.beforeEach(async ({ page }) => {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "Task scenario isolation password!";
  expect(
    (
      await apiPost(page.request, "register", {
        email,
        password,
        displayName: "Browser review",
      })
    ).status(),
  ).toBe(202);
  const token = new URLSearchParams(
    new URL(await mailLink(email, "verify")).hash.slice(1),
  ).get("token");
  expect((await apiPost(page.request, "verify-email", { token })).ok()).toBe(
    true,
  );
  expect((await apiPost(page.request, "login", { email, password })).ok()).toBe(
    true,
  );
});
async function create(page: import("@playwright/test").Page, title: string) {
  await page
    .getByRole("textbox", { name: "Название новой задачи" })
    .fill(title);
  await page
    .getByRole("button", { name: "Создать задачу", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Название", exact: true }),
  ).toHaveValue(title);
}
test("task lifecycle: create/edit/status/priority/deadline/tag/subtask/comment/search/delete persists", async ({
  page,
}) => {
  const title = "Проверить задачу " + randomUUID().slice(0, 8);
  await page.goto("/tasks");
  const me = await (await page.request.get("/api/auth/me")).json();
  const org = me.organizations[0].organization.id;
  const oversized = await page.request.post(`/api/organizations/${org}/tasks`, {
    data: { title: "oversized", description: "x".repeat(70000) },
  });
  expect(oversized.status()).toBe(413);
  await create(page, title);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: "Описание", exact: true })
    .fill("Настоящее описание, сохранённое через API");
  await expect(
    dialog.getByRole("button", { name: "Добавить тег" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Закрыть диалог" }).click();
  await expect(
    dialog.getByText(
      "Есть несохранённые изменения. Сохраните их или закройте без сохранения.",
      { exact: true },
    ),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Продолжить редактирование" })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Описание", exact: true }),
  ).toHaveValue("Настоящее описание, сохранённое через API");
  await dialog
    .getByRole("combobox", { name: "Статус", exact: true })
    .selectOption("IN_PROGRESS");
  await dialog
    .getByRole("combobox", { name: "Приоритет", exact: true })
    .selectOption("HIGH");
  await dialog
    .getByLabel("Срок выполнения", { exact: true })
    .fill("2027-01-15T15:30");
  await dialog.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(
    dialog.getByRole("button", { name: "Сохранить изменения" }),
  ).toBeEnabled();
  await dialog.getByRole("textbox", { name: "Новый тег" }).fill("Релиз");
  await dialog.getByRole("button", { name: "Добавить тег" }).click();
  await expect(
    dialog.getByRole("button", { name: "Убрать тег Релиз" }),
  ).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Новая подзадача" })
    .fill("Проверить результат");
  await dialog.getByRole("button", { name: "Добавить шаг" }).click();
  await dialog
    .getByRole("button", {
      name: "Завершить подзадачу: Проверить результат",
      exact: true,
    })
    .click();
  await expect(
    dialog.getByRole("button", {
      name: "Вернуть подзадачу: Проверить результат",
      exact: true,
    }),
  ).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Новый комментарий" })
    .fill("<img src=x onerror=alert(1)> Обычный текст");
  await dialog.getByRole("button", { name: "Отправить комментарий" }).click();
  await expect(
    dialog.getByText("<img src=x onerror=alert(1)> Обычный текст", {
      exact: true,
    }),
  ).toBeVisible();
  expect(await dialog.locator("img").count()).toBe(0);
  await dialog.getByRole("button", { name: "Изменить комментарий" }).click();
  const edit = dialog.getByRole("form", { name: "Изменение записи" });
  await edit
    .getByRole("textbox", { name: "Новый текст" })
    .fill("Уточнение сохранено");
  await edit.getByRole("button", { name: "Сохранить текст" }).click();
  await expect(
    dialog.getByText("Уточнение сохранено", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть диалог" }).click();
  await page.reload();
  await page.getByRole("button").filter({ hasText: title }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Описание", exact: true }),
  ).toHaveValue("Настоящее описание, сохранённое через API");
  await expect(
    dialog.getByRole("combobox", { name: "Приоритет", exact: true }),
  ).toHaveValue("HIGH");
  await expect(
    dialog.getByText("Уточнение сохранено", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Удалить комментарий" }).click();
  await expect(
    dialog.getByText("Уточнение сохранено", { exact: true }),
  ).toHaveCount(0);
  await dialog
    .getByRole("button", {
      name: "Удалить подзадачу Проверить результат",
      exact: true,
    })
    .click();
  await expect(
    dialog.getByRole("button", {
      name: "Вернуть подзадачу: Проверить результат",
      exact: true,
    }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Убрать тег Релиз" }).click();
  await expect(
    dialog.getByRole("button", { name: "Убрать тег Релиз" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Закрыть диалог" }).click();
  await page.getByRole("textbox", { name: "Поиск задач" }).fill(title);
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await expect(page.getByText("Показано 1", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Завершить: " + title, exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Вернуть к выполнению: " + title,
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button").filter({ hasText: title }).click();
  await dialog
    .getByRole("button", { name: "Удалить задачу", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Подтвердить удаление" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Ничего не найдено", { exact: true }),
  ).toBeVisible();
});
test("task screenshots/a11y: actual empty, populated, detail and filter states at desktop/tablet/mobile", async ({
  page,
}) => {
  await mkdir(screens, { recursive: true });
  await page.goto("/tasks");
  await expect(
    page.getByRole("heading", { name: "Пока ни одной задачи", exact: true }),
  ).toBeVisible();
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: `${screens}/task-empty-${width}.png`,
      fullPage: true,
    });
  }
  const titles = [
    "Подготовить план первого выпуска",
    "Проверить доступность интерфейса",
    "Согласовать тексты писем",
  ];
  for (const [index, title] of titles.entries()) {
    await create(page, title);
    const d = page.getByRole("dialog");
    await d
      .getByRole("textbox", { name: "Описание", exact: true })
      .fill(
        index === 0
          ? "Определить готовность основных сценариев и зафиксировать критерии проверки."
          : "Сохранённая задача для проверки рабочего сценария.",
      );
    await d
      .getByRole("combobox", { name: "Статус", exact: true })
      .selectOption(
        index === 0 ? "IN_PROGRESS" : index === 2 ? "DONE" : "TODO",
      );
    await d
      .getByRole("combobox", { name: "Приоритет", exact: true })
      .selectOption(index === 0 ? "HIGH" : index === 1 ? "MEDIUM" : "LOW");
    await d
      .getByLabel("Срок выполнения", { exact: true })
      .fill("2027-01-" + (15 + index) + "T10:00");
    await d.getByRole("button", { name: "Сохранить изменения" }).click();
    await expect(
      d.getByRole("button", { name: "Сохранить изменения" }),
    ).toBeEnabled();
    if (index === 0) {
      await d.getByRole("textbox", { name: "Новый тег" }).fill("Релиз");
      await d.getByRole("button", { name: "Добавить тег" }).click();
      await expect(
        d.getByRole("button", { name: "Убрать тег Релиз" }),
      ).toBeVisible();
      await d
        .getByRole("textbox", { name: "Новая подзадача" })
        .fill("Описать критерии приёмки");
      await d.getByRole("button", { name: "Добавить шаг" }).click();
      await expect(
        d.getByText("Описать критерии приёмки", { exact: true }),
      ).toBeVisible();
      await d
        .getByRole("textbox", { name: "Новый комментарий" })
        .fill("Проверяем основной путь на desktop, tablet и mobile.");
      await d.getByRole("button", { name: "Отправить комментарий" }).click();
      await expect(
        d.getByText("Проверяем основной путь на desktop, tablet и mobile.", {
          exact: true,
        }),
      ).toBeVisible();
    }
    await d.getByRole("button", { name: "Закрыть диалог" }).click();
  }
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/tasks");
    await page.evaluate(() => document.fonts.ready);
    for (const state of ["list", "filters", "detail"]) {
      if (state === "filters")
        await page
          .getByRole("button", { name: "Фильтры", exact: true })
          .click();
      if (state === "detail")
        await page.getByRole("button").filter({ hasText: titles[0] }).click();
      if (state === "detail")
        await expect(
          page.getByRole("textbox", { name: "Описание", exact: true }),
        ).toBeVisible();
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      await writeFile(
        `${root}/axe-task-${state}-${width}.json`,
        JSON.stringify(axe, null, 2),
      );
      expect(axe.violations).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `${screens}/task-${state}-${width}.png`,
        fullPage: state !== "detail",
        animations: "disabled",
      });
      if (state === "detail") {
        await page
          .getByRole("heading", { name: /Комментарии/ })
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `${screens}/task-discussion-${width}.png`,
          animations: "disabled",
        });
        await page.getByRole("button", { name: "Закрыть диалог" }).click();
      }
    }
  }
});
test("task UI error/retry and optimistic conflict rollback remain explicit", async ({
  page,
}) => {
  await page.goto("/tasks");
  // Independent real UI fixture: this scenario must not rely on screenshot-test data.
  const conflictTitle = "Конфликт версии " + randomUUID().slice(0, 8);
  await create(page, conflictTitle);
  await page.getByRole("button", { name: "Закрыть диалог" }).click();
  await page.route("**/api/organizations/*/tasks?**", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Проверка недоступности сервиса" },
      }),
    }),
  );
  await page.getByRole("textbox", { name: "Поиск задач" }).fill("проверка");
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Проверка недоступности сервиса",
  );
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    await writeFile(
      `${root}/axe-task-error-${width}.json`,
      JSON.stringify(axe, null, 2),
    );
    expect(axe.violations).toEqual([]);
    await page.screenshot({
      path: `${screens}/task-error-${width}.png`,
      fullPage: true,
    });
  }
  await page.unroute("**/api/organizations/*/tasks?**");
  await page.getByRole("button", { name: "Повторить загрузку" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Ничего не найдено", exact: true }),
  ).toBeVisible();
  let release!: () => void;
  const barrier = new Promise<void>((ok) => {
    release = ok;
  });
  await page.route("**/api/organizations/*/tasks?**", async (route) => {
    await barrier;
    await route.continue();
  });
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await expect(
    page
      .locator("main")
      .getByRole("status")
      .filter({ hasText: "Загрузка задач…" }),
  ).toBeVisible();
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    await writeFile(
      `${root}/axe-task-loading-${width}.json`,
      JSON.stringify(axe, null, 2),
    );
    expect(axe.violations).toEqual([]);
    await page.screenshot({
      path: `${screens}/task-loading-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
  release();
  await expect(
    page
      .locator("main")
      .getByRole("status")
      .filter({ hasText: "Загрузка задач…" }),
  ).toHaveCount(0);
  await page.unroute("**/api/organizations/*/tasks?**");
  await page.goto("/tasks");
  const complete = page.getByRole("button", {
    name: "Завершить: " + conflictTitle,
    exact: true,
  });
  await page.route("**/api/organizations/*/tasks/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: "Задача изменилась. Обновите данные и повторите.",
            },
          }),
        })
      : route.continue(),
  );
  await complete.click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Задача изменилась",
  );
  await expect(complete).toBeEnabled();
});
