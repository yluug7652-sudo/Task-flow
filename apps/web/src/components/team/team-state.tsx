import { NoOrganization } from "./overview";
import { ErrorNotice } from "./common";
import type { TeamLoad } from "@/lib/team-server";

export function TeamFallback({ team }: { team: Exclude<TeamLoad, { kind: "ok" }> }) {
  if (team.kind === "none") return <NoOrganization />;
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Команда</h1>
      <ErrorNotice message={team.message} />
    </div>
  );
}
