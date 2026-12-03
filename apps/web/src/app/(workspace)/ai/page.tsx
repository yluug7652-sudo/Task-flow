import { redirect } from "next/navigation";
import { AiWorkspace } from "@/components/ai/ai-workspace";
import { NoOrganization } from "@/components/team/overview";
import { apiGet, currentContext } from "@/lib/server-auth";
import type { AiOptions, AiStatus } from "@/lib/ai-client";
export const metadata = { title: "AI-ассистент" };
export default async function Page() {
  const context = await currentContext();
  if (!context) redirect("/login");
  if (!context.org) return <NoOrganization />;
  const org = context.org.organization;
  let status: AiStatus | null = null,
    options: AiOptions | null = null,
    error = "";
  try {
    [status, options] = await Promise.all([
      apiGet<AiStatus>(`/organizations/${org.id}/ai/status`),
      apiGet<AiOptions>(`/organizations/${org.id}/ai/options`),
    ]);
  } catch {
    error = "Не удалось загрузить AI-ассистента. Повторите попытку.";
  }
  return (
    <AiWorkspace
      key={org.id}
      organizationId={org.id}
      organizationName={org.name}
      initialStatus={status}
      initialOptions={options}
      defaultWorkspaceId={context.workspace?.id ?? null}
      initialError={error}
    />
  );
}
