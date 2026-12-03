import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
// PHASE9: real browser → Next BFF → real API (PostgreSQL/Redis). The external LLM is the local
// OpenAI-compatible TEST DOUBLE started by playwright.config.ts (scripts/ai-provider-stub.cjs).
const root = "../../docs/checks/phase9",
  screens = root + "/screens";
const stub = "http://127.0.0.1:4599";

async function register(page: Page, name: string) {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "AI assistant browser password!";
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
    await writeFile(`${root}/axe-ai-${state}-${width}.json`, JSON.stringify(axe, null, 2));
    expect(axe.violations, state + "@" + width).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state + " no horizontal overflow @" + width).toBe(true);
    await page.screenshot({ path: `${screens}/ai-${state}-${width}.png`, fullPage: true, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
const stubMode = (mode: string) => fetch(stub + "/__control", { method: "POST", body: JSON.stringify({ mode, delayMs: 0 }) });
const utcDate = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test("AI workspace: daily plan, text → task, breakdown, priorities, insights — all confirmation-gated", async ({ page }) => {
  await stubMode("ok");
  const owner = await register(page, "Планировщик");
  const ws = await (await mutate(page, `/organizations/${owner.org}/workspaces`, { name: "Фокус", visibility: "ORGANIZATION" })).json();
  const tomorrow = utcDate(1);
  const release = await (
    await mutate(page, `/organizations/${owner.org}/tasks`, { title: "Подготовить релиз", priority: "URGENT", dueAt: `${tomorrow}T15:00:00.000Z` })
  ).json();
  await mutate(page, `/organizations/${owner.org}/tasks`, { title: "Обновить документацию", dueAt: new Date(Date.now() + 3 * 86400000).toISOString() });
  await page.goto("/ai");
  await expect(page.locator("main h1")).toHaveText("AI-ассистент");
  await expect(page.getByTestId("ai-provider-state")).toHaveText("Подключена · stub-model-1");
  await capture(page, "overview");

  // Daily plan (rules) → confirm → real calendar events.
  await page.getByLabel("Дата").fill(tomorrow);
  await page.getByLabel("Календарь пространства").selectOption(ws.id);
  await page.getByRole("button", { name: "Составить план" }).click();
  const plan = page.getByTestId("ai-suggestion");
  await expect(plan).toContainText("Расчёт по правилам");
  await expect(plan.getByRole("checkbox")).toHaveCount(2);
  await expect(plan.getByRole("textbox").first()).toHaveValue("Фокус: Подготовить релиз");
  await capture(page, "daily-plan");
  await plan.getByRole("button", { name: "Применить выбранное (2)" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("создать событий в календаре: 2");
  await capture(page, "confirm");
  await dialog.getByRole("button", { name: "Применить 2 изменения" }).click();
  await expect(plan.getByRole("status")).toContainText("Применено изменений: 2");
  await expect(plan.getByRole("link", { name: "Открыть календарь" })).toBeVisible();
  const items = await (
    await page.request.get(`/api/organizations/${owner.org}/calendar/items?from=${tomorrow}T00:00:00.000Z&to=${tomorrow}T23:59:00.000Z&timeZone=UTC`)
  ).json();
  expect(items.data.filter((i: { source: string }) => i.source === "EVENT").map((i: { title: string }) => i.title).sort()).toEqual([
    "Фокус: Обновить документацию",
    "Фокус: Подготовить релиз",
  ]);

  // Text → task via the model; edit the title before applying.
  await page.getByRole("tab", { name: "Задачи из текста" }).click();
  await page.getByLabel("Опишите задачу своими словами").fill("Позвонить подрядчику завтра в 11:00, срочно");
  await page.getByRole("button", { name: "Разобрать текст" }).click();
  const parsed = page.getByTestId("ai-suggestion");
  await expect(parsed).toContainText("Модель · stub-model-1");
  await parsed.getByRole("textbox").fill("Позвонить подрядчику по смете");
  await capture(page, "text");
  await parsed.getByRole("button", { name: "Применить выбранное (1)" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Применить 1 изменение" }).click();
  await expect(parsed.getByRole("status")).toContainText("Применено изменений: 1");
  const list = await (await page.request.get(`/api/organizations/${owner.org}/tasks?q=${encodeURIComponent("по смете")}`)).json();
  expect(list.data.map((t: { title: string; priority: string }) => [t.title, t.priority])).toEqual([["Позвонить подрядчику по смете", "HIGH"]]);

  // Breakdown: provider error state first, then success + partial apply.
  await page.reload();
  await page.getByRole("tab", { name: "Разбивка на подзадачи" }).click();
  await page.getByLabel("Задача").selectOption(release.id);
  await stubMode("fail-always");
  await page.getByRole("button", { name: "Предложить подзадачи" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Сервис модели сейчас недоступен");
  await capture(page, "error");
  await stubMode("ok");
  await page.getByRole("button", { name: "Предложить подзадачи" }).click();
  const br = page.getByTestId("ai-suggestion");
  await expect(br.getByRole("checkbox")).toHaveCount(3);
  await capture(page, "breakdown");
  await br.getByRole("checkbox", { name: "Выбрать: Проверить результат" }).click();
  await br.getByRole("button", { name: "Применить выбранное (2)" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Применить 2 изменения" }).click();
  await expect(br.getByRole("status")).toContainText("Применено изменений: 2");
  const detail = await (await page.request.get(`/api/organizations/${owner.org}/tasks/${release.id}`)).json();
  expect(detail.counts.subtasks).toBe(2);

  // Priorities (rules): keyboard navigation between tabs, then dismiss.
  await page.getByRole("tab", { name: "Разбивка на подзадачи" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Приоритеты" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Предложить приоритеты" }).click();
  const pr = page.getByTestId("ai-suggestion");
  await expect(pr).toContainText("Предлагаем повысить приоритет");
  await capture(page, "priorities");
  await pr.getByRole("button", { name: "Отклонить" }).click();
  await expect(pr).toContainText("Отклонено");

  // Insights (rules metrics only for the user's own tasks).
  await page.getByRole("tab", { name: "Инсайты продуктивности" }).click();
  await page.getByRole("button", { name: "Показать метрики" }).click();
  await expect(page.getByTestId("ai-insights")).toContainText("Создано");
  await page.getByRole("button", { name: "Сформулировать выводы" }).click();
  await expect(page.getByTestId("ai-suggestion")).toContainText("Завершено 0");
  await capture(page, "insights");
});

test("AI settings: owner toggles AI with confirmation; member is read-only and gets 403", async ({ page, browser }) => {
  const owner = await register(page, "Владелец ИИ");
  await page.goto("/settings");
  await page.getByRole("link", { name: "Настройки ИИ" }).click();
  await expect(page.locator("main h1")).toHaveText("Настройки ИИ");
  await capture(page, "settings");
  await page.getByRole("switch", { name: "ИИ-функции в организации" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Выключить" }).click();
  await expect(page.getByRole("status").filter({ hasText: "ИИ-функции выключены" })).toBeVisible();
  await page.goto("/ai");
  await expect(page.getByTestId("ai-provider-state")).toHaveText("Отключено в организации");
  await expect(page.getByRole("button", { name: "Составить план" })).toBeDisabled();
  await capture(page, "disabled");
  // Server-side enforcement, not only UI.
  const blocked = await mutate(page, `/organizations/${owner.org}/ai/priorities`, {});
  expect(blocked.status()).toBe(403);
  expect((await blocked.json()).error.reason).toBe("AI_DISABLED");
  await page.goto("/settings/ai");
  await page.getByRole("switch", { name: "ИИ-функции в организации" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Включить" }).click();
  await expect(page.getByRole("status").filter({ hasText: "ИИ-функции включены" })).toBeVisible();
  // A member sees the state but cannot change it; usage report is owner/admin only.
  const context = await browser.newContext();
  const memberPage = await context.newPage();
  const member = await register(memberPage, "Участник");
  expect((await mutate(page, `/organizations/${owner.org}/invitations`, { email: member.email, role: "MEMBER" })).status()).toBe(201);
  const params = new URLSearchParams(new URL(await mailLink(member.email, "invitation")).hash.slice(1));
  expect((await mutate(memberPage, "/invitations/accept", { organizationId: owner.org, token: params.get("token") })).ok()).toBe(true);
  expect((await memberPage.request.post("/api/context", { data: { organizationId: owner.org }, headers: { Origin: "http://127.0.0.1:3000" } })).ok()).toBe(true);
  await memberPage.goto("/settings/ai");
  await expect(memberPage.getByRole("switch", { name: "ИИ-функции в организации" })).toBeDisabled();
  await expect(memberPage.getByText("Менять настройку могут владелец и администраторы.")).toBeVisible();
  expect((await memberPage.request.get(`/api/organizations/${owner.org}/ai/usage`)).status()).toBe(403);
  await context.close();
});
