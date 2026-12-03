import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
// PHASE9: the API talks to a local OpenAI-compatible TEST DOUBLE (no real provider key exists here).
const aiStubKey = "e2e-only-ai-key-" + randomUUID();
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
    { name: "notifications", testMatch: "notifications.spec.ts" },
    { name: "ai", testMatch: "ai.spec.ts" },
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
      { outputFile: "../../docs/checks/phase9/playwright-results.json" },
    ],
  ],
  outputDir: "../../docs/checks/phase9/playwright-artifacts",
  webServer: [
    {
      command: "node scripts/ai-provider-stub.cjs",
      cwd: "../..",
      url: "http://127.0.0.1:4599/health",
      reuseExistingServer: false,
      timeout: 30000,
      env: { AI_STUB_PORT: "4599", AI_STUB_EXPECT_KEY: aiStubKey },
    },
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
        // every browser page opens one SSE stream through the BFF (single source IP)
        REALTIME_IP_LIMIT: "5000",
        REALTIME_USER_LIMIT: "200",
        AI_PROVIDER: "openai-compatible",
        AI_BASE_URL: "http://127.0.0.1:4599/v1",
        AI_API_KEY: aiStubKey,
        AI_MODEL: "stub-model-1",
        AI_USER_RATE_LIMIT: "100",
      },
    },
    {
      // PHASE8 background worker: outbox dispatcher (invitation/notification mail) + reminders.
      command: "pnpm --filter @taskflow/api start:worker",
      cwd: "../..",
      url: "http://127.0.0.1:4010/health",
      reuseExistingServer: false,
      timeout: 60000,
      env: { OUTBOX_POLL_MS: "200", REMINDER_TICK_MS: "5000", AUTH_RATE_NAMESPACE: "taskflow:test:e2e-worker:" + randomUUID() },
    },
    {
      command: "pnpm start",
      url: "http://127.0.0.1:3000/login",
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
