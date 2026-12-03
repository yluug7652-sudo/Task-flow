import { TeamOverview } from "@/components/team/overview";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { loadTeam, safe } from "@/lib/team-server";
export const metadata = { title: "Команда" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  const notifications = await safe(
    () => apiGet<{ data: { id: string; title: string; createdAt: string; readAt: string | null }[] }>(`/organizations/${team.org}/notifications?limit=5`),
    { data: [] },
    "error",
  );
  return <TeamOverview overview={team.overview} notifications={notifications.value.data} notificationsError={!!notifications.error} />;
}
