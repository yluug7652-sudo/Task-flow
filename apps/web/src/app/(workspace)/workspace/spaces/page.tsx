import { TeamSpaces } from "@/components/team/spaces";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { empty, loadTeam, safe } from "@/lib/team-server";
import type { Page as P, TeamWorkspace } from "@/lib/team-client";
export const metadata = { title: "Пространства" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  const r = await safe(() => apiGet<P<TeamWorkspace>>(`/organizations/${team.org}/workspaces?archived=false`), empty as P<TeamWorkspace>, "Не удалось загрузить пространства. Повторите попытку.");
  return <TeamSpaces overview={team.overview} initial={r.value} initialError={r.error} currentWorkspaceId={team.workspaceId} />;
}
