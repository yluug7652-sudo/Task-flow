import { OrganizationSettings } from "@/components/team/org-settings";
import { TeamFallback } from "@/components/team/team-state";
import { loadTeam } from "@/lib/team-server";
export const metadata = { title: "Настройки организации" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  return <OrganizationSettings overview={team.overview} />;
}
