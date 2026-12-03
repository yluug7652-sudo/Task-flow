import { TeamInvitations } from "@/components/team/invitations";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { empty, loadTeam, safe } from "@/lib/team-server";
import type { Page as P, TeamInvitation } from "@/lib/team-client";
export const metadata = { title: "Приглашения" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  const r = await safe(() => apiGet<P<TeamInvitation>>(`/organizations/${team.org}/invitations?status=PENDING`), empty as P<TeamInvitation>, "Не удалось загрузить приглашения. Повторите попытку.");
  return <TeamInvitations overview={team.overview} initial={r.value} initialError={r.error} />;
}
