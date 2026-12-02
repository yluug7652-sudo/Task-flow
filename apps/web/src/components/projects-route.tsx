import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { ProjectsWorkspace } from "./projects-workspace";
import {
  emptyPage,
  projectPath,
  type Page,
  type ProjectItem,
  type WorkspaceItem,
} from "@/lib/project-client";
export async function ProjectsRoute({
  boardPicker = false,
}: {
  boardPicker?: boolean;
}) {
  const identity = await currentUser();
  if (!identity) redirect("/login");
  const org = identity.organizations[0]?.organization.id;
  let initial = emptyPage<ProjectItem>(),
    workspaces = emptyPage<WorkspaceItem>(),
    initialError = "";
  if (org) {
    try {
      const cookie = (await cookies()).toString(),
        base = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";
      const responses = await Promise.all(
        [projectPath(org), `/organizations/${org}/workspaces?limit=50`].map(
          (p) =>
            fetch(base + p, {
              headers: { cookie },
              cache: "no-store",
              signal: AbortSignal.timeout(5000),
            }),
        ),
      );
      if (responses.some((r) => !r.ok)) throw new Error();
      [initial, workspaces] = (await Promise.all(
        responses.map((r) => r.json()),
      )) as [Page<ProjectItem>, Page<WorkspaceItem>];
    } catch {
      initialError = "Не удалось загрузить проекты. Повторите попытку.";
    }
  }
  return (
    <ProjectsWorkspace
      organizations={identity.organizations}
      initial={initial}
      workspaces={workspaces}
      initialError={initialError}
      boardPicker={boardPicker}
    />
  );
}
