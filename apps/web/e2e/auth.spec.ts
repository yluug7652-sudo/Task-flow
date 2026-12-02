import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { mailLink, apiPost } from "./auth.setup";
test("full browser lifecycle: register → verify email → login → reset → new login → revoke session", async ({
  page,
  browser,
}) => {
  const email = randomUUID() + "@example.test",
    password = "A meaningful secure phrase!",
    next = password + " new";
  await page.goto("/tasks");
  await expect(page).toHaveURL(/\/login$/);
  await page
    .getByRole("link", { name: "Создать аккаунт", exact: true })
    .click();
  await page.getByLabel("Ваше имя").fill("Анна");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("письмо");
  await mkdir("../../docs/checks/phase3/screens", { recursive: true });
  await page.screenshot({
    path: "../../docs/checks/phase3/screens/register-success-1280.png",
    fullPage: true,
  });
  await page.goto(await mailLink(email, "verify"));
  await page
    .getByRole("button", { name: "Подтвердить email", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Email подтверждён");
  await page.getByRole("link", { name: "Перейти ко входу" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL("/");
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "taskflow_session",
  );
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
  await page.goto("/settings");
  await expect(page.getByText("Текущая сессия", { exact: true })).toBeVisible();
  // Second independent browser session, signed in with the real form.
  const other = await browser.newContext(),
    second = await other.newPage();
  await second.goto("/login");
  await second.getByLabel("Email", { exact: true }).fill(email);
  await second.getByLabel("Пароль", { exact: true }).fill(password);
  await second.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(second).toHaveURL("/");
  await page
    .getByRole("button", { name: "Выйти из других сессий", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Сессии обновлены");
  await second.goto("/tasks");
  await expect(second).toHaveURL(/\/login$/);
  await other.close();
  await page.getByRole("button", { name: "Обновить текущую сессию" }).click();
  await expect(page.getByRole("status")).toContainText("Сессия обновлена");
  const rotated = (await page.context().cookies()).find(
    (c) => c.name === "taskflow_session",
  );
  expect(rotated?.value).not.toBe(cookie?.value);
  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Отправить ссылку" }).click();
  await expect(page.getByRole("status")).toContainText("письмо");
  const resetLink = await mailLink(email, "reset");
  await page.goto(resetLink);
  await page.getByLabel("Пароль", { exact: true }).fill(next);
  await page.getByRole("button", { name: "Изменить пароль" }).click();
  await expect(page.getByRole("status")).toContainText("Пароль изменён");
  expect(page.url()).not.toContain("#");
  await page.goto("/tasks");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await page.getByLabel("Пароль", { exact: true }).fill(next);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL("/");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Выйти из аккаунта" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/login$/);
});
for (const width of [1440, 834, 390])
  test("auth screens and axe at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mkdir("../../docs/checks/phase3/screens", { recursive: true });
    for (const route of [
      "login",
      "register",
      "forgot-password",
      "reset-password",
      "verify-email",
      "resend-verification",
    ]) {
      await page.goto("/" + route);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator("h1")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      await writeFile(
        "../../docs/checks/phase3/axe-" + route + "-" + width + ".json",
        JSON.stringify(axe, null, 2),
      );
      expect(axe.violations).toEqual([]);
      await page.screenshot({
        path:
          "../../docs/checks/phase3/screens/" + route + "-" + width + ".png",
        fullPage: true,
      });
    }
  });
test("invalid verification and cross-origin/CSRF APIs fail safely", async ({
  page,
  request,
}) => {
  await page.goto("/verify-email#token=" + "x".repeat(43));
  await page.getByRole("button", { name: "Подтвердить email" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "недействительна",
  );
  expect(page.url()).not.toContain("#");
  const denied = await request.post("/api/auth/login", {
    data: { email: "someone@example.test", password: "invalid" },
  });
  expect(denied.status()).toBe(403);
  const csrf = await request.get("/api/auth/csrf");
  const { token } = await csrf.json();
  const cross = await request.post("/api/auth/login", {
    data: { email: "someone@example.test", password: "invalid" },
    headers: { Origin: "https://evil.example", "X-CSRF-Token": token },
  });
  expect(cross.status()).toBe(403);
  const generic = await apiPost(request, "forgot-password", {
    email: randomUUID() + "@example.test",
  });
  expect(generic.status()).toBe(202);
});
