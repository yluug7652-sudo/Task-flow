import { DeliveryStatus, type DeliveryHealth } from "@/components/team/delivery";
import { TeamFallback } from "@/components/team/team-state";
import { apiGet } from "@/lib/server-auth";
import { loadTeam, safe } from "@/lib/team-server";
export const metadata = { title: "Доставка" };
export default async function Page() {
  const team = await loadTeam();
  if (team.kind !== "ok") return <TeamFallback team={team} />;
  const r = await safe(() => apiGet<DeliveryHealth>(`/organizations/${team.org}/delivery`), null as DeliveryHealth | null, "Не удалось загрузить состояние доставки. Повторите попытку.");
  return <DeliveryStatus overview={team.overview} initial={r.value} initialError={r.error} />;
}
