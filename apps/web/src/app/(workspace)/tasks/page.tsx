import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { TaskWorkspace } from "@/components/task-workspace";
import type { TaskEnginePage, TaskEngineItem } from "@taskflow/shared";
export const metadata = { title: "Задачи" };
export default async function Page() {
  const identity = await currentUser();
  if (!identity) redirect("/login");
  const org = identity.organizations[0];
  let initial: TaskEnginePage<TaskEngineItem> = {
      data: [],
      pageInfo: { nextCursor: null, hasMore: false },
    },
    initialError = "";
  if (org) {
    try {
      const response = await fetch(
        (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") +
          `/organizations/${org.organization.id}/tasks`,
        {
          headers: { cookie: (await cookies()).toString() },
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) throw new Error();
      initial = await response.json();
    } catch {
      initialError = "Не удалось загрузить задачи. Повторите попытку.";
    }
  }
  return (
    <TaskWorkspace
      organizations={identity.organizations}
      initial={initial}
      initialError={initialError}
    />
  );
}
