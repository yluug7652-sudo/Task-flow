import { request } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
/**
 * Newest real file-transport message. PHASE8: invitation/notification mail is written by the
 * background worker after the API commit, so wait (bounded) instead of reading once.
 */
export async function mailLink(email: string, purpose: string, timeout = 15000) {
  const dir = resolve("../../.local/mail");
  const deadline = Date.now() + timeout;
  for (;;) {
    const all = await Promise.all(
      (await readdir(dir))
        .filter((n) => n.endsWith(".json"))
        .map(async (n) => JSON.parse(await readFile(resolve(dir, n), "utf8"))),
    );
    const item = all
      .filter((m) => m.to === email && m.purpose === purpose)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (item) return item.link as string;
    if (Date.now() > deadline) throw new Error("Expected a real file-transport email");
    await new Promise((r) => setTimeout(r, 150));
  }
}
export async function apiPost(
  client: Awaited<ReturnType<typeof request.newContext>>,
  path: string,
  body: unknown,
) {
  const csrf = await client.get("/api/auth/csrf");
  const { token } = await csrf.json();
  return client.post("/api/auth/" + path, {
    data: body,
    headers: { Origin: "http://127.0.0.1:3000", "X-CSRF-Token": token },
  });
}
export default async function setup() {
  const client = await request.newContext({ baseURL: "http://127.0.0.1:3000" });
  const email = randomUUID() + "@example.test",
    password = "Design system browser password!";
  let result = await apiPost(client, "register", {
    email,
    password,
    displayName: "Browser review",
  });
  if (result.status() !== 202)
    throw new Error("Setup registration failed: " + (await result.text()));
  const token = new URLSearchParams(
    new URL(await mailLink(email, "verify")).hash.slice(1),
  ).get("token");
  result = await apiPost(client, "verify-email", { token });
  if (!result.ok()) throw new Error("Setup verification failed");
  result = await apiPost(client, "login", { email, password });
  if (!result.ok()) throw new Error("Setup login failed");
  await mkdir(resolve("../../.local"), { recursive: true, mode: 0o700 });
  await client.storageState({ path: "../../.local/e2e-state.json" });
  await client.dispose();
}
