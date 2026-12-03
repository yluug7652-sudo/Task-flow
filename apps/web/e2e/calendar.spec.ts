import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
const root = "../../docs/checks/phase7",
  screens = root + "/screens";
const date = new Date().toISOString().slice(0, 10);
const nextDate = (day: string, n: number) => {
  const d = new Date(day + "T12:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
async function mutate(
  page: Page,
  path: string,
  data: unknown,
  method = "POST",
) {
  const token = (await (await page.request.get("/api/auth/csrf")).json()).token;
  return page.request.fetch("/api" + path, {
    method,
    data,
    headers: { Origin: "http://127.0.0.1:3000", "X-CSRF-Token": token },
  });
}
async function register(page: Page) {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "Calendar scenario isolation password!";
  expect(
    (
      await apiPost(page.request, "register", {
        email,
        password,
        displayName: "Проверка календаря",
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
  const org = (await (await page.request.get("/api/auth/me")).json())
    .organizations[0].organization.id as string;
  const workspace = await mutate(page, `/organizations/${org}/workspaces`, {
    name: "Команда календаря",
  });
  expect(workspace.ok(), await workspace.text()).toBe(true);
  return { org, workspace: (await workspace.json()).id as string };
}
async function ready(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Календарь", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Часовой пояс", { exact: true })).toBeEnabled();
  await expect(
    page.getByRole("status", { name: "Загрузка календаря" }),
  ).toHaveCount(0);
}
async function createEvent(
  page: Page,
  title = "Редакционная встреча",
  recurring = true,
) {
  await page
    .getByRole("button", { name: "Создать событие", exact: true })
    .click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Название события").fill(title);
  await d
    .getByLabel("Описание события")
    .fill(
      "Планируем выпуск и проверяем сроки команды. Изменения действительно сохраняются.",
    );
  await d.getByLabel("Начало события").fill(date + "T10:00");
  await d.getByLabel("Конец события").fill(date + "T11:00");
  if (recurring) {
    await d.getByLabel("Повторение", { exact: true }).selectOption("DAILY");
    await d.getByLabel("Количество вхождений").fill("4");
  }
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await expect(
      page.getByRole("button", {
        name: "События и дедлайны за " + date + ": 1",
        exact: true,
      }),
    ).toBeVisible();
  } else {
    await expect(
      page
        .getByRole("button", { name: "Открыть событие: " + title, exact: true })
        .first(),
    ).toBeVisible();
  }
}
async function capture(page: Page, state: string, dialog = false) {
  await expect(
    page.getByRole("status", { name: "Загрузка календаря" }),
  ).toHaveCount(0);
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
      `${root}/axe-calendar-${state}-${width}.json`,
      JSON.stringify(axe, null, 2),
    );
    expect(axe.violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${screens}/calendar-${state}-${width}.png`,
      fullPage: !dialog,
      animations: "disabled",
    });
  }
}
test("calendar lifecycle: recurrence, one occurrence edit, keyboard/mouse move and persisted timezone", async ({
  page,
}) => {
  const { org } = await register(page);
  await page.setViewportSize({ width: 1440, height: 2000 });
  await page.goto("/calendar");
  await ready(page);
  await createEvent(page);
  await expect(
    page.getByRole("button", {
      name: "Открыть событие: Редакционная встреча",
      exact: true,
    }),
  ).toHaveCount(4);
  await page
    .getByRole("button", {
      name: "Открыть событие: Редакционная встреча",
      exact: true,
    })
    .first()
    .click();
  const d = page.getByRole("dialog");
  await expect(d.getByLabel("Область изменения")).toHaveValue("OCCURRENCE");
  await d.getByLabel("Название события").fill("Особая встреча");
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Открыть событие: Особая встреча",
      exact: true,
    }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", {
      name: "Открыть событие: Редакционная встреча",
      exact: true,
    }),
  ).toHaveCount(3);
  const handle = page.getByRole("button", {
    name: "Переместить: Особая встреча",
    exact: true,
  });
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(handle).toBeEnabled();
  await expect(handle).toBeFocused();
  await page.reload();
  await ready(page);
  await page
    .getByRole("button", {
      name: "Открыть событие: Особая встреча",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("Начало события"),
  ).toHaveValue(nextDate(date, 1) + "T11:00");
  await page.getByRole("button", { name: "Закрыть диалог" }).click();
  const src = await page
      .getByRole("button", { name: "Переместить: Особая встреча", exact: true })
      .boundingBox(),
    target = await page
      .locator(`[data-calendar-day="${nextDate(date, 2)}"]`)
      .boundingBox();
  expect(src).toBeTruthy();
  expect(target).toBeTruthy();
  await page.mouse.move(src!.x + src!.width / 2, src!.y + src!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    target!.x + target!.width / 2,
    target!.y + target!.height - 12,
    { steps: 12 },
  );
  await page.mouse.up();
  await expect(
    page.getByRole("button", {
      name: "Переместить: Особая встреча",
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByLabel("Часовой пояс", { exact: true })
    .selectOption("Europe/Berlin");
  await expect(page.getByLabel("Часовой пояс", { exact: true })).toBeEnabled();
  await page.reload();
  await ready(page);
  await expect(page.getByLabel("Часовой пояс", { exact: true })).toHaveValue(
    "Europe/Berlin",
  );
  const q = new URLSearchParams({
      from: date + "T00:00:00.000Z",
      to: nextDate(date, 10) + "T00:00:00.000Z",
      timeZone: "Europe/Berlin",
    }),
    feed = await (
      await page.request.get(`/api/organizations/${org}/calendar/items?` + q)
    ).json();
  const special = feed.data.find(
    (i: { title: string }) => i.title === "Особая встреча",
  );
  expect(special.startsAt).toBe(nextDate(date, 2) + "T11:00:00.000Z");
  expect(special.isException).toBe(true);
});
test("calendar responsive real empty/month/week/day/agenda/editor/error states and axe", async ({
  page,
}) => {
  const { org } = await register(page);
  await page.setViewportSize({ width: 1440, height: 2000 });
  await page.goto("/calendar");
  await ready(page);
  await page.getByRole("button", { name: "Повестка", exact: true }).click();
  await capture(page, "empty");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await createEvent(page);
  await page.getByRole("button", { name: "Месяц", exact: true }).click();
  await capture(page, "month");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await capture(page, "week");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "День", exact: true }).click();
  await capture(page, "day");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Повестка", exact: true }).click();
  await capture(page, "agenda");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole("button", {
      name: "Открыть событие: Редакционная встреча",
      exact: true,
    })
    .first()
    .click();
  await capture(page, "detail", true);
  await page.getByRole("button", { name: "Закрыть диалог" }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole("button", { name: "Создать событие", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("Повторение", { exact: true })
    .selectOption("WEEKLY");
  await capture(page, "new", true);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Закрыть диалог" }).click();
  await page.route(`**/api/organizations/${org}/calendar/items?**`, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        message: "Проверяем восстановление после ошибки сети",
      }),
    }),
  );
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Проверяем восстановление",
  );
  await expect(
    page.getByRole("heading", { name: "Впереди — свободное время" }),
  ).toHaveCount(0);
  await capture(page, "error");
  await page.unroute(`**/api/organizations/${org}/calendar/items?**`);
  await page.getByRole("button", { name: "Повторить загрузку" }).click();
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
});
test("recurring task deadlines: real source task, per-occurrence completion and skip without changing series", async ({
  page,
}) => {
  const { org } = await register(page),
    task = await mutate(page, `/organizations/${org}/tasks`, {
      title: "Ежедневная проверка",
      dueAt: date + "T14:00:00.000Z",
      priority: "HIGH",
    });
  expect(task.ok(), await task.text()).toBe(true);
  await page.goto("/calendar");
  await ready(page);
  await page
    .getByRole("button", {
      name: "Открыть дедлайн: Ежедневная проверка",
      exact: true,
    })
    .click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Повторение", { exact: true }).selectOption("DAILY");
  await d.getByLabel("Количество вхождений").fill("3");
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Открыть дедлайн: Ежедневная проверка",
      exact: true,
    }),
  ).toHaveCount(3);
  await page
    .getByRole("button", {
      name: "Открыть дедлайн: Ежедневная проверка",
      exact: true,
    })
    .first()
    .click();
  d = page.getByRole("dialog");
  await d.getByLabel("Статус вхождения").selectOption("DONE");
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByText("Задача · изменено · выполнено", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Открыть дедлайн: Ежедневная проверка",
      exact: true,
    })
    .last()
    .click();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Пропустить вхождение", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(
    page.getByRole("button", {
      name: "Открыть дедлайн: Ежедневная проверка",
      exact: true,
    }),
  ).toHaveCount(2);
  const tasks = await (
    await page.request.get(`/api/organizations/${org}/tasks`)
  ).json();
  expect(
    tasks.data.find((t: { title: string }) => t.title === "Ежедневная проверка")
      .status,
  ).toBe("TODO");
});
test("calendar actual Chromium touch persistence and optimistic409 rollback", async ({
  page,
}) => {
  const { org } = await register(page);
  await page.setViewportSize({ width: 1440, height: 2000 });
  await page.goto("/calendar");
  await ready(page);
  await createEvent(page, "Проверка touch", false);
  const handle = page.getByRole("button", {
    name: "Переместить: Проверка touch",
    exact: true,
  });
  await handle.scrollIntoViewIfNeeded();
  const src = await handle.boundingBox(),
    target = await page
      .locator(`[data-calendar-day="${nextDate(date, 1)}"]`)
      .boundingBox();
  expect(src).toBeTruthy();
  expect(target).toBeTruthy();
  await page.evaluate(() => {
    (window as unknown as { touchEvidence: string[] }).touchEvidence = [];
    document.addEventListener(
      "pointerdown",
      (e) =>
        (window as unknown as { touchEvidence: string[] }).touchEvidence.push(
          e.pointerType,
        ),
      { capture: true },
    );
  });
  const cdp = await page.context().newCDPSession(page),
    x = src!.x + src!.width / 2,
    y = src!.y + src!.height / 2,
    tx = Math.min(target!.x + target!.width / 2, 1430),
    ty = Math.min(target!.y + target!.height - 12, 1950);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (let n = 1; n <= 10; n++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + ((tx - x) * n) / 10, y: y + ((ty - y) * n) / 10 }],
    });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
  await expect(handle).toBeEnabled();
  const evidence = await page.evaluate(
    () => (window as unknown as { touchEvidence: string[] }).touchEvidence,
  );
  expect(evidence).toContain("touch");
  await mkdir(root, { recursive: true });
  await writeFile(
    root + "/calendar-touch-events.json",
    JSON.stringify(evidence),
  );
  await page.reload();
  await ready(page);
  await page
    .getByRole("button", {
      name: "Открыть событие: Проверка touch",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("Начало события"),
  ).toHaveValue(nextDate(date, 1) + "T10:00");
  await page.getByRole("button", { name: "Закрыть диалог" }).click();
  const feed = await (
      await page.request.get(
        `/api/organizations/${org}/calendar/items?from=${date}T00:00:00.000Z&to=${nextDate(date, 10)}T00:00:00.000Z&timeZone=UTC`,
      )
    ).json(),
    i = feed.data.find((v: { title: string }) => v.title === "Проверка touch");
  expect(
    (
      await mutate(
        page,
        `/organizations/${org}/calendar/events/${i.id}`,
        { version: i.version, scope: "SERIES", title: "Проверка touch" },
        "PATCH",
      )
    ).ok(),
  ).toBe(true);
  const before = await handle.locator("..").innerText();
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("main [role=alert]")).toContainText(
    "Перемещение отменено",
  );
  expect(await handle.locator("..").innerText()).toBe(before);
});

test("mobile month opens real day; filters and invalid timezone edits remain recoverable", async ({
  page,
}) => {
  await register(page);
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto("/calendar");
  await ready(page);
  await createEvent(page, "Мобильная встреча", false);
  await page
    .getByRole("button", {
      name: "События и дедлайны за " + date + ": 1",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "День", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", {
      name: "Открыть событие: Мобильная встреча",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Параметры календаря · UTC", exact: true })
    .click();
  await expect(page.getByLabel("Часовой пояс", { exact: true })).toBeVisible();
  await page
    .getByLabel("Часовой пояс", { exact: true })
    .selectOption("Asia/Tokyo");
  await expect(page.getByLabel("Часовой пояс", { exact: true })).toBeEnabled();
  await page
    .getByRole("button", {
      name: "Параметры календаря · Asia/Tokyo",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Открыть событие: Мобильная встреча",
      exact: true,
    })
    .click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Часовой пояс события").fill("Invalid/Zone");
  await d.getByLabel("Название события").click();
  await expect(d.getByRole("alert")).toContainText("корректный");
  await d.getByLabel("Часовой пояс события").fill("UTC");
  await d.getByLabel("Название события").click();
  await d.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(d).toHaveCount(0);
});
