import { redirect } from "next/navigation";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { NoOrganization } from "@/components/team/overview";
import { apiGet, currentContext } from "@/lib/server-auth";
import type { NotificationPage } from "@/lib/notification-client";
export const metadata = { title: "Уведомления" };
export default async function Page() {
  const context = await currentContext();
  if (!context) redirect("/login");
  if (!context.org) return <NoOrganization />;
  const org = context.org.organization;
  let initial: NotificationPage = { data: [], pageInfo: { hasMore: false, nextCursor: null }, unread: 0, capped: false };
  let error = "";
  try {
    initial = await apiGet<NotificationPage>(`/organizations/${org.id}/notifications?filter=all&limit=20`);
  } catch {
    error = "Не удалось загрузить уведомления. Повторите попытку.";
  }
  return <NotificationCenter key={org.id} organizationId={org.id} organizationName={org.name} initial={initial} initialError={error} />;
}
