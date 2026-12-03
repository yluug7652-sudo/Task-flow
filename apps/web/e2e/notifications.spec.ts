import { test, expect, type Page, type Browser } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
// PHASE8: real browser against real API + real worker (SSE push, outbox delivery), real PostgreSQL/Redis.
const root = "../../docs/checks/phase9",
  screens = root + "/screens";

async function register(page: Page, name: string) {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "Notification browser password!";
  expect((await apiPost(page.request, "register", { email, password, displayName: name })).status()).toBe(202);
  const token = new URLSearchParams(new URL(await mailLink(email, "verify")).hash.slice(1)).get("token");
  expect((await apiPost(page.request, "verify-email", { token })).ok()).toBe(true);
  expect((await apiPost(page.request, "login", { email, password })).ok()).toBe(true);
  const me = await (await page.request.get("/api/auth/me")).json();
  return { email, org: me.organizations[0].organization.id as string };
}
async function mutate(page: Page, path: string, data: unknown, method = "POST") {
  const token = (await (await page.request.get("/api/auth/csrf")).json()).token;
  return page.request.fetch("/api" + path, { method, data, headers: { Origin: "http://127.0.0.1:3000", "X-CSRF-Token": token } });
}
async function member(browser: Browser, ownerPage: Page, org: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const who = await register(page, "Коллега");
  expect((await mutate(ownerPage, `/organizations/${org}/invitations`, { email: who.email, role: "MEMBER" })).status()).toBe(201);
  const link = new URL(await mailLink(who.email, "invitation"));
  const params = new URLSearchParams(link.hash.slice(1));
  expect((await mutate(page, "/invitations/accept", { organizationId: org, token: params.get("token") })).ok()).toBe(true);
  return { context, page, ...who };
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
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    await writeFile(`${root}/axe-notifications-${state}-${width}.json`, JSON.stringify(axe, null, 2));
    expect(axe.violations, state + "@" + width).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state + " no horizontal overflow @" + width).toBe(true);
    await page.screenshot({ path: `${screens}/notifications-${state}-${width}.png`, fullPage: true, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test("live notification center: SSE badge update, read/unread/archive/restore/read-all, keyboard", async ({ page, browser }) => {
  const owner = await register(page, "Автор задачи");
  const colleague = await member(browser, page, owner.org);
  const task = await (await mutate(page, `/organizations/${owner.org}/tasks`, { title: "Подготовить релиз" })).json();
  await page.goto("/notifications");
  await expect(page.locator("main h1")).toHaveText("Уведомления");
  const bell = page.getByTestId("notification-bell");
  // The colleague's invitation acceptance already produced one INVITATION notice for the owner.
  await expect(page.getByText(/Приглашение в организацию принято/).first()).toBeVisible();
  await page.getByRole("button", { name: "Прочитать все" }).click();
  await expect(page.locator("main").getByRole("status")).toContainText("Прочитано: 1");
  await expect(bell).toHaveAttribute("aria-label", "Уведомления: нет непрочитанных");
  await page.getByRole("button", { name: /^Непрочитанные/ }).click();
  await expect(page.getByText("Всё прочитано")).toBeVisible();
  await capture(page, "empty");
  // Colleague comments in another browser context → owner's bell updates WITHOUT reload (SSE).
  for (let i = 0; i < 2; i++) {
    const fresh = await (await colleague.page.request.get(`/api/organizations/${owner.org}/tasks/${task.id}`)).json();
    expect((await mutate(colleague.page, `/organizations/${owner.org}/tasks/${task.id}/comments`, { body: "Проверь чек-лист " + i, version: fresh.version })).status()).toBe(201);
  }
  await expect(bell).toHaveAttribute("aria-label", "Уведомления: 2 непрочитанных", { timeout: 15000 });
  await expect(page.getByText("Есть новые уведомления")).toBeVisible();
  await page.getByRole("button", { name: "Обновить список" }).click();
  const items = page.getByRole("list", { name: "Уведомления: Непрочитанные" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText("Новый комментарий к задаче «Подготовить релиз»");
  await page.getByRole("button", { name: "Все", exact: true }).click();
  await capture(page, "center");
  // Keyboard: focus "Прочитано" on the first item and activate with Enter.
  const first = page.getByRole("list", { name: "Уведомления: Все" }).getByRole("listitem").first();
  const readButton = first.getByRole("button", { name: /^Отметить прочитанным/ });
  await readButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main").getByRole("status")).toHaveText("Отмечено как прочитанное");
  await expect(bell).toHaveAttribute("aria-label", "Уведомления: 1 непрочитанных");
  await first.getByRole("button", { name: /^Отметить непрочитанным/ }).click();
  await expect(bell).toHaveAttribute("aria-label", "Уведомления: 2 непрочитанных");
  await first.getByRole("button", { name: /^В архив/ }).click();
  await expect(page.locator("main").getByRole("status")).toHaveText("Перемещено в архив");
  await page.getByRole("button", { name: "Архив", exact: true }).click();
  const archived = page.getByRole("list", { name: "Уведомления: Архив" }).getByRole("listitem");
  await expect(archived).toHaveCount(1);
  await capture(page, "archive");
  await archived.first().getByRole("button", { name: /^Вернуть из архива/ }).click();
  await expect(page.getByText("Архив пуст")).toBeVisible();
  await page.getByRole("button", { name: "Все", exact: true }).click();
  await page.getByRole("button", { name: "Прочитать все" }).click();
  await expect(bell).toHaveAttribute("aria-label", "Уведомления: нет непрочитанных");
  // The colleague (actor) received nothing about their own comments.
  await colleague.page.goto("/notifications");
  await expect(colleague.page.getByText("Новый комментарий к задаче")).toHaveCount(0);
  await colleague.context.close();
});

test("preferences: save and persist channels, reminders, time zone and quiet hours; SYSTEM in-app locked", async ({ page }) => {
  await register(page, "Настройки");
  await page.goto("/settings");
  await page.getByRole("link", { name: "Настроить уведомления" }).click();
  await expect(page.locator("main h1")).toHaveText("Настройки уведомлений");
  await expect(page.getByRole("switch", { name: "Команда и доступ: В приложении" })).toBeDisabled();
  await capture(page, "preferences");
  await page.getByRole("switch", { name: "Комментарии: Email" }).click();
  await page.getByLabel("Дедлайн задачи").selectOption("120");
  await page.getByLabel("Часовой пояс").selectOption("Europe/Berlin");
  await page.getByRole("switch", { name: "Тихие часы для писем" }).click();
  await page.getByLabel("Начало", { exact: true }).fill("21:30");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Настройки сохранены" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Комментарии: Email" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Дедлайн задачи")).toHaveValue("120");
  await expect(page.getByLabel("Часовой пояс")).toHaveValue("Europe/Berlin");
  await expect(page.getByLabel("Начало", { exact: true })).toHaveValue("21:30");
  const saved = await (await page.request.get("/api/notification-preferences")).json();
  expect(saved.quietHours).toEqual({ enabled: true, start: "21:30", end: "08:00" });
  expect(saved.categories.COMMENT.email).toBe(true);
});

test("delivery status: owner sees queue health; member sees no tab and gets 403 from the API", async ({ page, browser }) => {
  const owner = await register(page, "Владелец доставки");
  const colleague = await member(browser, page, owner.org);
  await page.goto("/workspace");
  await page.getByRole("navigation", { name: "Разделы команды" }).getByRole("link", { name: "Доставка" }).click();
  await expect(page.locator("main h1")).toHaveText("Доставка");
  await expect(page.getByText("Ошибки доставки").first()).toBeVisible();
  await expect(page.getByText("Ошибок нет")).toBeVisible();
  await capture(page, "delivery");
  // Switch the colleague's UI context to the owner's organization (server-validated membership).
  expect((await colleague.page.request.post("/api/context", { data: { organizationId: owner.org }, headers: { Origin: "http://127.0.0.1:3000" } })).ok()).toBe(true);
  await colleague.page.goto("/workspace");
  await expect(colleague.page.getByRole("navigation", { name: "Разделы команды" }).getByRole("link", { name: "Доставка" })).toHaveCount(0);
  expect((await colleague.page.request.get(`/api/organizations/${owner.org}/delivery`)).status()).toBe(403);
  await colleague.page.goto("/workspace/delivery");
  await expect(colleague.page.getByText("Недостаточно прав для этого раздела.")).toBeVisible();
  await colleague.context.close();
});
