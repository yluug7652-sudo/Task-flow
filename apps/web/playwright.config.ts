import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  globalSetup: "./e2e/auth.setup.ts",
  use: {
    baseURL: "http://127.0.0.1:3000",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "auth", testMatch: "auth.spec.ts" },
    { name: "projects", testMatch: "projects.spec.ts" },
    { name: "calendar", testMatch: "calendar.spec.ts" },
    { name: "team", testMatch: "team.spec.ts" },
    {
      name: "design-system",
      testMatch: "design-system.spec.ts",
      use: { storageState: "../../.local/e2e-state.json" },
    },
    {
      name: "tasks",
      testMatch: "tasks.spec.ts",
      use: { storageState: "../../.local/e2e-state.json" },
    },
  ],
  reporter: [
    ["list"],
    [
      "json",
      { outputFile: "../../docs/checks/phase7/playwright-results.json" },
    ],
  ],
  outputDir: "../../docs/checks/phase7/playwright-artifacts",
  webServer: [
    {
      command: "pnpm --filter @taskflow/api start",
      cwd: "../..",
      url: "http://127.0.0.1:4000/health",
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        AUTH_RATE_NAMESPACE: "taskflow:test:e2e:" + randomUUID(),
        AUTH_MEMBER_READ_LIMIT: "2000",
        AUTH_GLOBAL_IP_LIMIT: "2000",
        AUTH_LOGIN_IP_LIMIT: "100",
        AUTH_REGISTER_IP_LIMIT: "100",
        AUTH_MAIL_IP_LIMIT: "100",
        INVITATION_TOKEN_IP_LIMIT: "200",
      },
    },
    {
      command: "pnpm start",
      url: "http://127.0.0.1:3000/login",
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
