import { notFound } from "next/navigation";
import { SpaceDetail } from "@/components/team/space-detail";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { loadTeam } from "@/lib/team-server";
import type { TeamWorkspace } from "@/lib/team-client";
export const metadata = { title: "Пространство" };
export default async function Page({ params }: { params: Promise<{ workspaceId: string }> }) {
  const [{ workspaceId }, team] = await Promise.all([params, loadTeam()]);
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) notFound();
  const base = `/organizations/${team.org}/workspaces/${workspaceId}`;
  let space: TeamWorkspace;
  try {
    space = await apiGet<TeamWorkspace>(base);
  } catch {
    // Unknown, foreign or private-without-membership workspaces are indistinguishable: 404.
    notFound();
  }
  let members = null,
    error = "";
  if (team.overview.permissions.includes("members.read")) {
    try {
      members = await apiGet<Parameters<typeof SpaceDetail>[0]["initialMembers"]>(base + "/members?limit=50");
    } catch {
      error = "Не удалось загрузить участников пространства.";
    }
  }
  return <SpaceDetail overview={team.overview} initial={space} initialMembers={members} initialError={error} />;
}
