import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { ProjectHub } from "@/components/project-hub";
import { projectPath, type Board } from "@/lib/project-client";
export const metadata = { title: "Проект" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ org?: string }>;
}) {
  const [identity, { projectId }, { org }] = await Promise.all([
    currentUser(),
    params,
    searchParams,
  ]);
  if (!identity) redirect("/login");
  const membership = identity.organizations.find(
    (m) => m.organization.id === org,
  );
  let initial: Board | null = null,
    initialError = "Проект не найден или у вас нет доступа.";
  if (membership) {
    try {
      const response = await fetch(
        (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") +
          projectPath(membership.organization.id, projectId) +
          "/board?limit=50",
        {
          headers: { cookie: (await cookies()).toString() },
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (response.ok) {
        initial = await response.json();
        initialError = "";
      } else if (response.status >= 500)
        initialError = "Сервис временно недоступен. Повторите попытку.";
    } catch {
      initialError = "Не удалось загрузить доску. Повторите попытку.";
    }
  }
  return (
    <ProjectHub
      key={projectId}
      organizationId={membership?.organization.id ?? ""}
      organizationRole={membership?.role ?? "GUEST"}
      projectId={projectId}
      initial={initial}
      initialError={initialError}
    />
  );
}
