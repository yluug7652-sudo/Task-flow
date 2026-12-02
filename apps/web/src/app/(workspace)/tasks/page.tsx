import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { TaskWorkspace } from "@/components/task-workspace";
import type {
  TaskEnginePage,
  TaskEngineItem,
  TaskEngineSubtask,
  TaskEngineComment,
} from "@taskflow/shared";
import type { ProjectItem } from "@/lib/project-client";
export const metadata = { title: "Задачи" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; task?: string }>;
}) {
  const [identity, query] = await Promise.all([currentUser(), searchParams]);
  if (!identity) redirect("/login");
  const org =
    identity.organizations.find((m) => m.organization.id === query.org) ??
    identity.organizations[0];
  const organizations = org
    ? [org, ...identity.organizations.filter((m) => m.id !== org.id)]
    : identity.organizations;
  let initial: TaskEnginePage<TaskEngineItem> = {
      data: [],
      pageInfo: { nextCursor: null, hasMore: false },
    },
    initialError = "",
    initialDetail:
      | undefined
      | {
          task: TaskEngineItem;
          subtasks: TaskEnginePage<TaskEngineSubtask>;
          comments: TaskEnginePage<TaskEngineComment>;
          role: string;
          archived: boolean;
        };
  if (org) {
    try {
      const base = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000",
        cookie = (await cookies()).toString(),
        path = `/organizations/${org.organization.id}`;
      const get = async <T,>(p: string) => {
        const r = await fetch(base + p, {
          headers: { cookie },
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) throw new Error();
        return r.json() as Promise<T>;
      };
      initial = await get<TaskEnginePage<TaskEngineItem>>(path + "/tasks");
      if (query.task) {
        const id = encodeURIComponent(query.task),
          [task, subtasks, comments] = await Promise.all([
            get<TaskEngineItem>(path + "/tasks/" + id),
            get<TaskEnginePage<TaskEngineSubtask>>(
              path + `/tasks/${id}/subtasks`,
            ),
            get<TaskEnginePage<TaskEngineComment>>(
              path + `/tasks/${id}/comments`,
            ),
          ]);
        const project = task.projectId
          ? await get<ProjectItem>(
              path + "/projects/" + encodeURIComponent(task.projectId),
            )
          : null;
        initialDetail = {
          task,
          subtasks,
          comments,
          role: project?.role ?? "CONTRIBUTOR",
          archived: !!project?.archivedAt,
        };
      }
    } catch {
      initialError =
        "Не удалось загрузить задачи или карточку. Повторите попытку.";
    }
  }
  return (
    <TaskWorkspace
      key={org?.id + ":" + query.task}
      organizations={organizations}
      initial={initial}
      initialError={initialError}
      initialDetail={initialDetail}
    />
  );
}
