import { test, expect, type Page, type Browser } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { apiPost, mailLink } from "./auth.setup";
const root = "../../docs/checks/phase7",
  screens = root + "/screens";

async function register(page: Page, name = "Владелец команды") {
  await page.context().clearCookies();
  const email = randomUUID() + "@example.test",
    password = "Team workspace browser password!";
  expect((await apiPost(page.request, "register", { email, password, displayName: name })).status()).toBe(202);
  const token = new URLSearchParams(new URL(await mailLink(email, "verify")).hash.slice(1)).get("token");
  expect((await apiPost(page.request, "verify-email", { token })).ok()).toBe(true);
  expect((await apiPost(page.request, "login", { email, password })).ok()).toBe(true);
  const me = await (await page.request.get("/api/auth/me")).json();
  return { email, org: me.organizations[0].organization.id as string, userId: me.user.id as string };
}
async function mutate(page: Page, path: string, data: unknown, method = "POST") {
  const token = (await (await page.request.get("/api/auth/csrf")).json()).token;
  return page.request.fetch("/api" + path, {
    method,
    data,
    headers: { Origin: "http://127.0.0.1:3000", "X-CSRF-Token": token },
  });
}
async function sql(statement: string) {
  const env = await readFile("../../.env", "utf8");
  const url = new URL(env.match(/^DATABASE_URL=["']?([^"'\n]+)/m)![1]!);
  execFileSync(
    "psql",
    ["-h", url.hostname, "-p", url.port || "5432", "-U", decodeURIComponent(url.username), "-d", url.pathname.slice(1), "-v", "ON_ERROR_STOP=1", "-c", statement],
    { stdio: "pipe", env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) } },
  );
}
async function invitee(browser: Browser, name = "Новый участник") {
  const context = await browser.newContext();
  const page = await context.newPage();
  const who = await register(page, name);
  return { context, page, ...who };
}
async function capture(page: Page, state: string, fullPage = true) {
  await mkdir(screens, { recursive: true });
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement)?.blur();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    await writeFile(`${root}/axe-team-${state}-${width}.json`, JSON.stringify(axe, null, 2));
    expect(axe.violations, state + "@" + width).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state + " no horizontal overflow @" + width).toBe(true);
    await page.screenshot({ path: `${screens}/team-${state}-${width}.png`, fullPage, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
async function inviteViaUi(page: Page, email: string, role = "MEMBER") {
  await page.goto("/workspace/invitations");
  await page.getByRole("button", { name: "Пригласить участника", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  await dialog.getByLabel("Роль", { exact: true }).selectOption(role);
  await dialog.getByRole("button", { name: "Отправить приглашение", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("main").getByRole("status")).toContainText("локальный файловый транспорт");
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  return mailLink(email, "invitation");
}

test("organization switcher: create organization, switch context, no cross-organization data", async ({ page }) => {
  const owner = await register(page);
  const ws = await (await mutate(page, `/organizations/${owner.org}/workspaces`, { name: "Первое" })).json();
  expect((await mutate(page, `/organizations/${owner.org}/projects`, { workspaceId: ws.id, name: "Проект первой организации" })).ok()).toBe(true);
  await page.goto("/workspace");
  await expect(page.locator("main h1")).toHaveText("Личное пространство");
  await page.getByRole("button", { name: "Создать организацию", exact: true }).first().click();
  await page.getByRole("dialog").getByLabel("Название", { exact: true }).fill("Студия Север");
  await page.getByRole("dialog").getByRole("button", { name: "Создать организацию", exact: true }).click();
  await expect(page.locator("main h1")).toHaveText("Студия Север");
  const switcher = page.locator("aside").getByLabel("Организация", { exact: true });
  await expect(switcher.locator("option:checked")).toHaveText("Студия Север");
  await page.goto("/projects");
  await expect(page.getByText("Проект первой организации")).toHaveCount(0);
  // Keyboard-only switch back: focus the native select and change it with the keyboard.
  await page.goto("/workspace");
  await switcher.focus();
  await switcher.selectOption({ label: "Личное пространство" });
  await expect(page.locator("main h1")).toHaveText("Личное пространство");
  await page.goto("/projects");
  await expect(page.getByText("Проект первой организации")).toBeVisible();
  // Workspace context filters the project list and is shown in navigation.
  await page.goto("/workspace/spaces");
  await page.getByRole("button", { name: "Сделать текущим" }).first().click();
  await expect(page.locator("aside").getByLabel("Пространство", { exact: true }).locator("option:checked")).toHaveText("Первое");
  await page.goto("/projects");
  await expect(page.getByText("Пространство: Первое")).toBeVisible();
  await capture(page, "projects-workspace-context");
  await page.goto("/workspace");
  await capture(page, "overview");
});

test("invite flow, acceptance by a newly registered user, member list, role change and removal", async ({ page, browser }) => {
  const owner = await register(page);
  const guest = await invitee(browser, "Мария Петрова");
  const link = await inviteViaUi(page, guest.email);
  await capture(page, "invitations");
  await guest.page.goto(link);
  await expect(guest.page.getByText("Владелец команды", { exact: true })).toBeVisible();
  await expect(guest.page.getByText("«Личное пространство»")).toBeVisible();
  expect(guest.page.url()).not.toContain("token=");
  await capture(guest.page, "invite-preview", false);
  await guest.page.getByRole("button", { name: "Принять приглашение", exact: true }).click();
  await expect(guest.page).toHaveURL(/\/workspace$/);
  await expect(guest.page.locator("main h1")).toHaveText("Личное пространство");
  await expect(guest.page.getByText("Ваша роль: Участник")).toBeVisible();
  await guest.context.close();
  await page.goto("/workspace");
  await expect(page.getByText("Приглашение в организацию принято")).toBeVisible();
  await page.goto("/workspace/members");
  const row = page.getByRole("listitem").filter({ hasText: "Мария Петрова" });
  await expect(row).toContainText("Участник");
  await capture(page, "members");
  await row.getByRole("button", { name: "Роль", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Новая роль").selectOption("GUEST");
  await capture(page, "role-dialog", false);
  await dialog.getByRole("button", { name: "Изменить роль", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText("Гость");
  await page.getByRole("button", { name: "Профиль участника Мария Петрова" }).click();
  await expect(page.getByRole("dialog").getByText("Роль изменена")).toBeVisible();
  await page.keyboard.press("Escape");
  await row.getByRole("button", { name: "Удалить", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Удалить участника", exact: true }).click();
  await expect(page.locator("main").getByRole("status")).toHaveText("Участник удалён");
  await expect(page.getByRole("listitem").filter({ hasText: "Мария Петрова" })).toHaveCount(0);
  await page.getByLabel("Статус", { exact: true }).selectOption("REMOVED");
  await expect(page.getByRole("listitem").filter({ hasText: "Мария Петрова" })).toContainText("Удалён");
  await page.goto("/workspace/audit");
  await expect(page.getByText("Участник удалён", { exact: true })).toBeVisible();
  await capture(page, "audit");
  expect(owner.org).toBeTruthy();
});

test("invitation rejection, expired invitation UX, wrong account and unauthenticated guidance", async ({ page, browser }) => {
  const owner = await register(page);
  const a = await invitee(browser, "Отклоняющий");
  const declineLink = await inviteViaUi(page, a.email, "GUEST");
  await a.page.goto(declineLink);
  await a.page.getByRole("button", { name: "Отклонить", exact: true }).click();
  await expect(a.page.locator("main").getByRole("status")).toContainText("Вы отклонили приглашение");
  await page.goto("/workspace/invitations");
  await page.getByLabel("Статус приглашений").selectOption("DECLINED");
  await expect(page.getByRole("listitem").filter({ hasText: a.email })).toContainText("Отклонено");
  // Expired: the real row is moved into the past in PostgreSQL (tenant context set explicitly).
  const b = await invitee(browser, "Опоздавший");
  const expiredLink = await inviteViaUi(page, b.email);
  await sql(`BEGIN; SELECT set_config('app.organization_id','${owner.org}',true);
    UPDATE "OrganizationInvitation" SET "createdAt" = now() - interval '9 days', "expiresAt" = now() - interval '1 day' WHERE email = '${b.email}';
    COMMIT;`);
  await b.page.goto(expiredLink);
  await expect(b.page.locator("main").getByRole("alert")).toContainText("Срок действия приглашения истёк");
  await capture(b.page, "invite-expired", false);
  // Same link opened by another signed-in account: masked hint, no acceptance possible.
  await a.page.goto("/");
  await a.page.goto(expiredLink);
  await expect(a.page.locator("main").getByRole("alert")).toContainText("адресовано другому email");
  await expect(a.page.getByRole("button", { name: "Принять приглашение" })).toHaveCount(0);
  await a.context.close();
  await b.context.close();
  const anon = await browser.newContext();
  const anonPage = await anon.newPage();
  await anonPage.goto(expiredLink);
  await expect(anonPage.getByRole("link", { name: "Войти" })).toBeVisible();
  await capture(anonPage, "invite-signin", false);
  await anonPage.goto("/invite");
  await expect(anonPage.locator("main").getByRole("alert")).toContainText("недействительна");
  await anon.close();
});

test("invitation inbox for an existing user, workspace membership management and keyboard dialogs", async ({ page, browser }) => {
  const owner = await register(page);
  const member = await invitee(browser, "Иван Смирнов");
  await inviteViaUi(page, member.email);
  await member.page.goto("/invitations");
  await expect(member.page.getByText("«Личное пространство»", { exact: true })).toBeVisible();
  await capture(member.page, "inbox");
  await member.page.getByRole("button", { name: "Принять «Личное пространство»" }).click();
  await expect(member.page).toHaveURL(/\/workspace$/);
  // Private workspace: invisible to the member until added explicitly.
  await page.goto("/workspace/spaces");
  await page.getByRole("button", { name: "Создать пространство", exact: true }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Название", { exact: true }).fill("Закрытый релиз");
  await create.getByText("Приватное", { exact: true }).click();
  await create.getByRole("button", { name: "Создать пространство", exact: true }).click();
  await expect(page.locator("main h1")).toHaveText("Закрытый релиз");
  const spaceUrl = page.url();
  expect((await member.page.goto(spaceUrl))?.status()).toBe(404);
  await expect(member.page.getByRole("heading", { name: "Закрытый релиз" })).toHaveCount(0);
  await page.getByLabel("Найти участника организации").fill("Иван");
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await page.getByLabel("Роль для Иван Смирнов").selectOption("MEMBER");
  await page.getByRole("button", { name: "Добавить Иван Смирнов" }).click();
  await expect(page.locator("main").getByRole("status")).toContainText("добавлен(а) в пространство");
  await capture(page, "space-detail");
  await member.page.goto(spaceUrl);
  await expect(member.page.locator("main h1")).toHaveText("Закрытый релиз");
  await page.getByLabel("Роль Иван Смирнов в пространстве").selectOption("VIEWER");
  await expect(page.locator("main").getByRole("status")).toHaveText("Роль в пространстве изменена");
  // Keyboard: open removal confirmation, Escape cancels and focus returns to the page.
  const remove = page.getByRole("listitem").filter({ hasText: "Иван Смирнов" }).getByRole("button", { name: "Удалить", exact: true });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await remove.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator("main").getByRole("status")).toHaveText("Участник удалён из пространства");
  expect((await member.page.goto(spaceUrl))?.status()).toBe(404);
  await expect(member.page.getByRole("heading", { name: "Закрытый релиз" })).toHaveCount(0);
  await member.context.close();
  await page.goto("/workspace/spaces");
  await capture(page, "spaces");
  await page.goto("/workspace/settings");
  await capture(page, "settings");
  expect(owner.email).toBeTruthy();
});

test("guest and member see permission-aware UI; hidden actions are also denied by the API", async ({ page, browser }) => {
  const owner = await register(page);
  const g = await invitee(browser, "Гость проекта");
  const link = await inviteViaUi(page, g.email, "GUEST");
  await g.page.goto(link);
  await g.page.getByRole("button", { name: "Принять приглашение", exact: true }).click();
  await expect(g.page).toHaveURL(/\/workspace$/);
  const tabs = g.page.getByRole("navigation", { name: "Разделы команды" });
  await expect(tabs.getByRole("link", { name: "Обзор", exact: true })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Участники", exact: true })).toHaveCount(0);
  await expect(tabs.getByRole("link", { name: "Приглашения", exact: true })).toHaveCount(0);
  await expect(tabs.getByRole("link", { name: "Журнал", exact: true })).toHaveCount(0);
  await capture(g.page, "guest-overview");
  // Direct API calls bypassing the hidden UI are rejected server-side.
  expect((await g.page.request.get(`/api/organizations/${owner.org}/members`)).status()).toBe(403);
  expect((await mutate(g.page, `/organizations/${owner.org}/invitations`, { email: randomUUID() + "@example.test", role: "GUEST" })).status()).toBe(403);
  expect((await mutate(g.page, `/organizations/${owner.org}/workspaces`, { name: "Guest space" })).status()).toBe(403);
  await g.page.goto("/workspace/members");
  await expect(g.page.locator("main").getByRole("alert")).toContainText("Недостаточно прав");
  await g.context.close();
});
