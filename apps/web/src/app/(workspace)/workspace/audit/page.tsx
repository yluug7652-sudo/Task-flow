import { AuditLog, type AuditItem } from "@/components/team/audit";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { empty, loadTeam, safe } from "@/lib/team-server";
import type { Page as P } from "@/lib/team-client";
export const metadata = { title: "Журнал аудита" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  const r = await safe(() => apiGet<P<AuditItem>>(`/organizations/${team.org}/audit`), empty as P<AuditItem>, "Не удалось загрузить журнал. Повторите попытку.");
  return <AuditLog overview={team.overview} initial={r.value} initialError={r.error} />;
}
