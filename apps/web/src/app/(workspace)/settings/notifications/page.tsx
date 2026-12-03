import { NotificationPreferencesForm } from "@/components/notifications/notification-preferences";
import { apiGet } from "@/lib/server-auth";
import type { NotificationPreferences } from "@/lib/notification-client";
export const metadata = { title: "Настройки уведомлений" };
export default async function Page() {
  let initial: NotificationPreferences | null;
  try {
    initial = await apiGet<NotificationPreferences>("/notification-preferences");
  } catch {
    initial = null;
  }
  return (
    <NotificationPreferencesForm
      initial={initial}
      initialError={initial ? "" : "Не удалось загрузить настройки уведомлений. Обновите страницу."}
    />
  );
}
