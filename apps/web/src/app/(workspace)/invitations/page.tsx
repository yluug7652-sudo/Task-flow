import { InvitationInbox } from "@/components/team/inbox";
import { apiGet } from "@/lib/server-auth";
import { safe } from "@/lib/team-server";
export const metadata = { title: "Мои приглашения" };
type Item = Parameters<typeof InvitationInbox>[0]["initial"][number];
export default async function Page() {
  const r = await safe(() => apiGet<{ data: Item[] }>("/invitations"), { data: [] }, "Не удалось загрузить приглашения. Повторите попытку.");
  return <InvitationInbox initial={r.value.data} initialError={r.error} />;
}
