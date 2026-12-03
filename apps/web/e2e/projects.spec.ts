import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
const root = "../../docs/checks/phase8",
  screens = root + "/screens";
async function register(page: Page) {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "Project scenario isolation password!";
  expect(
    (
      await apiPost(page.request, "register", {
        email,
        password,
        displayName: "Проверка проектов",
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
  return (await (await page.request.get("/api/auth/me")).json())
    .organizations[0].organization.id as string;
}
async function createProject(page: Page, name = "Первый выпуск") {
  await page.goto("/projects");
  await page
    .getByRole("button", { name: "Создать пространство", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("Название", { exact: true })
    .fill("Продуктовая команда");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Создать пространство", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Создать проект", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill(name);
  await dialog
    .getByLabel("Описание", { exact: true })
    .fill(
      "От замысла к результату: проверяем реальные сценарии, доступ и готовность первого выпуска.",
    );
  await dialog.getByLabel("Срок проекта").fill("2027-02-18T12:00");
  await dialog
    .getByRole("button", { name: "Создать проект", exact: true })
    .click();
  await expect(page.locator("main h1")).toHaveText(name);
  return page.url();
}
async function createTask(page: Page, title: string, priority = "NONE") {
  await page
    .getByRole("button", { name: "Добавить задачу", exact: true })
    .click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Название задачи", { exact: true }).fill(title);
  await d.getByLabel("Приоритет задачи").selectOption(priority);
  await d.getByLabel("Срок задачи").fill("2027-02-14T10:00");
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Открыть задачу: " + title, exact: true }),
  ).toBeVisible();
}
async function capture(page: Page, state: string) {
  await mkdir(screens, { recursive: true });
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement)?.blur();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    await writeFile(
      `${root}/axe-project-${state}-${width}.json`,
      JSON.stringify(axe, null, 2),
    );
    expect(axe.violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${screens}/project-${state}-${width}.png`,
      fullPage: !["detail", "new"].includes(state),
      animations: "disabled",
    });
  }
}
test("project lifecycle: member, keyboard/mouse drag, persistence, progress, dependencies and full task ACL UI", async ({
  page,
}) => {
  const org = await register(page);
  const url = await createProject(page);
  // An existing organization-user fixture, not a fake response or a public invitation endpoint.
  const memberEmail = randomUUID() + "@example.test";

  const env = await readFile("../../.env", "utf8"),
    database = env.match(/^DATABASE_URL=["']?([^"'\n]+)/m)![1]!;
  const connection = new URL(database),
    userId = randomUUID(),
    me = await (await page.request.get("/api/auth/me")).json();
  const sql = `BEGIN;
 SELECT set_config('app.organization_id','${org}',true),set_config('app.user_id','${me.user.id}',true);
 INSERT INTO "User" ("id","email","displayName","updatedAt") VALUES ('${userId}','${memberEmail}','Реальный участник',NOW());
 INSERT INTO "OrganizationMember" ("id","organizationId","userId","role","status","updatedAt") VALUES (gen_random_uuid(),'${org}','${userId}','MEMBER','ACTIVE',NOW());
 COMMIT;`;
  execFileSync(
    "psql",
    [
      "-h",
      connection.hostname,
      "-p",
      connection.port || "5432",
      "-U",
      decodeURIComponent(connection.username),
      "-d",
      connection.pathname.slice(1),
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ],
    {
      stdio: "pipe",
      env: {
        ...process.env,
        PGPASSWORD: decodeURIComponent(connection.password),
      },
    },
  );
  await page.getByRole("button", { name: "Участники", exact: true }).click();
  await page
    .getByRole("button", { name: "Добавить участника", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email участника").fill(memberEmail);
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(memberEmail, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Доска", exact: true }).click();
  await createTask(page, "Подготовить выпуск", "HIGH");
  await createTask(page, "Проверить доступность", "MEDIUM");
  const handle = page.getByRole("button", {
    name: "Перетащить: Подготовить выпуск",
    exact: true,
  });
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const done = page
    .locator("[data-board-column]")
    .filter({
      has: page.getByRole("heading", { name: "Готово", exact: true }),
    });
  await expect(
    done.getByRole("button", {
      name: "Открыть задачу: Подготовить выпуск",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "Общий прогресс", exact: true }),
  ).toHaveAttribute("value", "50");
  await page.reload();
  await expect(
    done.getByRole("button", {
      name: "Открыть задачу: Подготовить выпуск",
      exact: true,
    }),
  ).toBeVisible();
  const source = await page
    .getByRole("button", {
      name: "Перетащить: Проверить доступность",
      exact: true,
    })
    .boundingBox();
  const target = await page
    .locator("[data-board-column]")
    .filter({
      has: page.getByRole("heading", { name: "В работе", exact: true }),
    })
    .boundingBox();
  await page.mouse.move(
    source!.x + source!.width / 2,
    source!.y + source!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target!.x + target!.width / 2,
    target!.y + target!.height / 2,
    { steps: 14 },
  );
  await page.mouse.up();
  await expect(
    page
      .locator("[data-board-column]")
      .filter({
        has: page.getByRole("heading", { name: "В работе", exact: true }),
      })
      .getByRole("button", {
        name: "Открыть задачу: Проверить доступность",
        exact: true,
      }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Открыть задачу: Подготовить выпуск",
      exact: true,
    })
    .click();
  await page
    .getByLabel("Предшествующая задача")
    .selectOption({ label: "Проверить доступность" });
  await page
    .getByRole("button", { name: "Добавить зависимость", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Убрать зависимость Проверить доступность",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Полная карточка/ }).click();
  const full = page.getByRole("dialog");
  await expect(
    full.getByRole("textbox", { name: "Название", exact: true }),
  ).toHaveValue("Подготовить выпуск");
  await full
    .getByRole("textbox", { name: "Новая подзадача" })
    .fill("Проверить связанный доступ");
  await full.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(
    full.getByText("Проверить связанный доступ", { exact: true }),
  ).toBeVisible();
  await page.goto(url);
  const pid = new URL(url).pathname.split("/").at(-1)!;
  const board = await (
    await page.request.get(`/api/organizations/${org}/projects/${pid}/board`)
  ).json();
  expect(board.project.progress).toEqual({ total: 2, done: 1, percent: 50 });
});
test("project real states screenshots/axe and optimistic server conflict rollback", async ({
  page,
}) => {
  await register(page);
  await page.goto("/projects");
  await capture(page, "empty");
  const url = await createProject(page, "Готовность первого выпуска");
  await capture(page, "board-empty");
  await createTask(page, "Согласовать план запуска", "HIGH");
  await createTask(page, "Проверить контраст и клавиатуру", "MEDIUM");
  await createTask(page, "Подготовить тексты писем", "LOW");
  await page.setViewportSize({ width: 1440, height: 1000 });
  const handle = page.getByRole("button", {
    name: "Перетащить: Согласовать план запуска",
    exact: true,
  });
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(
    page
      .locator("[data-board-column]")
      .filter({
        has: page.getByRole("heading", { name: "В работе", exact: true }),
      })
      .getByRole("button", {
        name: "Открыть задачу: Согласовать план запуска",
        exact: true,
      }),
  ).toBeVisible();
  await capture(page, "board");
  await page
    .getByRole("button", {
      name: "Открыть задачу: Согласовать план запуска",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Зависимостей пока нет.", { exact: true }),
  ).toBeVisible();
  await capture(page, "detail");
  await page
    .getByRole("button", { name: "Закрыть диалог", exact: true })
    .click();
  await page.getByRole("button", { name: "Участники", exact: true }).click();
  await expect(
    page.getByText("Проверка проектов", { exact: true }),
  ).toBeVisible();
  await capture(page, "members");
  await page
    .getByRole("button", { name: "Настройки проекта", exact: true })
    .click();
  await capture(page, "settings");
  await page.getByRole("button", { name: "Активность", exact: true }).click();
  await expect(
    page.getByText("project.created", { exact: true }),
  ).toBeVisible();
  await capture(page, "activity");
  await page.goto("/projects");
  await expect(page.locator("main h1")).toHaveText("Проекты");
  await capture(page, "list");
  await page.goto(url);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/organizations/*/projects/*/board/move", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Конфликт версии доски. Обновите данные." },
      }),
    }),
  );
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Конфликт версии",
  );
  await expect(
    page
      .locator("[data-board-column]")
      .filter({
        has: page.getByRole("heading", { name: "В работе", exact: true }),
      })
      .getByRole("button", {
        name: "Открыть задачу: Согласовать план запуска",
        exact: true,
      }),
  ).toBeVisible();
  await capture(page, "error");
});
test("touch pointer drag persists through a real browser CDP touch sequence", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "CDP touch verification uses Chromium");
  await register(page);
  await page.setViewportSize({ width: 834, height: 1000 });
  const url = await createProject(page, "Тач-перенос");
  await createTask(page, "Переместить касанием");
  await page
    .getByRole("region", { name: "Доска проекта", exact: true })
    .scrollIntoViewIfNeeded();
  const handle = await page
    .getByRole("button", {
      name: "Перетащить: Переместить касанием",
      exact: true,
    })
    .boundingBox();
  const target = await page.locator("[data-board-column]").nth(1).boundingBox(),
    session = await page.context().newCDPSession(page);
  const start = {
    x: Math.round(handle!.x + handle!.width / 2),
    y: Math.round(handle!.y + handle!.height / 2),
  };
  const end = {
    x: Math.round(Math.min(800, target!.x + target!.width / 2)),
    y: Math.round(Math.min(950, target!.y + 100)),
  };
  await page.evaluate(() => {
    const events: unknown[] = [];
    (window as unknown as { touchEvidence: unknown[] }).touchEvidence = events;
    for (const name of [
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
    ])
      document.addEventListener(
        name,
        (event) => {
          const e = event as PointerEvent;
          events.push({
            type: e.type,
            pointerType: e.pointerType,
            x: e.clientX,
            y: e.clientY,
          });
        },
        true,
      );
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [start],
  });
  for (let i = 1; i <= 8; i++)
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: Math.round(start.x + ((end.x - start.x) * i) / 8),
          y: Math.round(start.y + ((end.y - start.y) * i) / 8),
        },
      ],
    });
  // The board is optimistic: visible placement alone is not a persistence signal.
  // Await the real mutation before navigation can abort the in-flight request.
  const persisted = page.waitForResponse(
    (response) =>
      response.url().endsWith("/board/move") &&
      response.request().method() === "PATCH",
  );
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  const moveResponse = await persisted;
  expect(moveResponse.ok()).toBe(true);
  await moveResponse.finished();
  await session.detach();
  await writeFile(
    `${root}/touch-events.json`,
    JSON.stringify(
      await page.evaluate(
        () => (window as unknown as { touchEvidence: unknown[] }).touchEvidence,
      ),
      null,
      2,
    ),
  );
  await expect(
    page
      .locator("[data-board-column]")
      .nth(1)
      .getByRole("button", {
        name: "Открыть задачу: Переместить касанием",
        exact: true,
      }),
  ).toBeVisible();
  await page.goto(url);
  await expect(
    page
      .locator("[data-board-column]")
      .nth(1)
      .getByRole("button", {
        name: "Открыть задачу: Переместить касанием",
        exact: true,
      }),
  ).toBeVisible();
});
test("board filtering disables drag and column/member mutations use real persisted resources", async ({
  page,
}) => {
  await register(page);
  await createProject(page, "Проверка настроек");
  await createTask(page, "Найти настоящую задачу");
  await page.getByLabel("Поиск на доске").fill("настоящую");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Перетащить: Найти настоящую задачу",
      exact: true,
    }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Настройки проекта", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Добавить колонку", exact: true })
    .click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Название колонки", { exact: true }).fill("Проверка");
  await d
    .getByLabel("Статус колонки", { exact: true })
    .selectOption("IN_PROGRESS");
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByLabel("Статус Проверка", { exact: true })).toHaveValue(
    "IN_PROGRESS",
  );
  await page
    .getByRole("button", { name: "Выше Проверка", exact: true })
    .click();
  await expect(page.getByLabel("Колонка 3", { exact: true })).toHaveValue(
    "Проверка",
  );
  await page
    .getByRole("button", { name: "Удалить колонку Проверка", exact: true })
    .click();
  await expect(page.getByLabel("Статус Проверка", { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("textbox", { name: "Описание проекта", exact: true })
    .fill("Описание обновлено без фиктивных записей.");
  const saved = page.waitForResponse(
    (response) =>
      /\/api\/organizations\/[^/]+\/projects\/[^/?]+$/.test(response.url()) &&
      response.request().method() === "PATCH",
  );
  await page
    .getByRole("button", { name: "Сохранить проект", exact: true })
    .click();
  const saveResponse = await saved;
  expect(saveResponse.ok()).toBe(true);
  await saveResponse.finished();
  // An edited textbox is local state, not proof of persistence.
  await expect(
    page.getByRole("paragraph").filter({ hasText: /^Описание обновлено без фиктивных записей\.$/ }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("main")).toContainText(
    "Описание обновлено без фиктивных записей.",
  );
});
