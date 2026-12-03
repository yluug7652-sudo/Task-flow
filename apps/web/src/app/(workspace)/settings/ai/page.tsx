import { redirect } from "next/navigation";
import { AiSettings } from "@/components/ai/ai-settings";
import { NoOrganization } from "@/components/team/overview";
import { apiGet, currentContext } from "@/lib/server-auth";
import type { AiStatus, AiUsageReport } from "@/lib/ai-client";
export const metadata = { title: "Настройки ИИ" };
export default async function Page() {
  const context = await currentContext();
  if (!context) redirect("/login");
  if (!context.org) return <NoOrganization />;
  const org = context.org.organization;
  let status: AiStatus | null = null,
    usage: AiUsageReport | null = null,
    error = "";
  try {
    status = await apiGet<AiStatus>(`/organizations/${org.id}/ai/status`);
    if (status.canManage) usage = await apiGet<AiUsageReport>(`/organizations/${org.id}/ai/usage`);
  } catch {
    error = "Не удалось загрузить настройки ИИ. Обновите страницу.";
  }
  return <AiSettings key={org.id} organizationId={org.id} organizationName={org.name} initialStatus={status} initialUsage={usage} initialError={error} />;
}
