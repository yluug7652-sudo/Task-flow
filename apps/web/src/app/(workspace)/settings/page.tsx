import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SessionSettings } from "@/components/session-settings";
import { currentUser } from "@/lib/server-auth";
export const metadata = { title: "Безопасность аккаунта" };
export default async function Page() {
  const me = await currentUser();
  if (!me) redirect("/login");
  const jar = await cookies();
  const res = await fetch(
    (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") +
      "/auth/sessions",
    { headers: { cookie: jar.toString() }, cache: "no-store" },
  );
  if (!res.ok) throw new Error("Не удалось получить список сессий");
  const initial = await res.json();
  return (
    <div className="space-y-10">
      <SessionSettings initial={{ ...initial, email: me.user.email }} />
      <section aria-labelledby="settings-notifications" className="rounded-xl bg-surface p-6">
        <h2 id="settings-notifications" className="text-lg font-semibold">
          Уведомления
        </h2>
        <p className="mt-1 text-sm text-muted">Каналы, напоминания о дедлайнах и событиях, часовой пояс и тихие часы.</p>
        <Link
          prefetch={false}
          href="/settings/notifications"
          className="state mt-4 inline-flex min-h-11 items-center rounded-sm bg-raised px-4 text-sm hover:bg-primary-tint hover:text-primary"
        >
          Настроить уведомления
        </Link>
      </section>
      <section aria-labelledby="settings-ai" className="rounded-xl bg-surface p-6">
        <h2 id="settings-ai" className="text-lg font-semibold">
          ИИ-ассистент
        </h2>
        <p className="mt-1 text-sm text-muted">Включение ИИ в организации, лимиты тарифа и расход запросов к модели.</p>
        <Link
          prefetch={false}
          href="/settings/ai"
          className="state mt-4 inline-flex min-h-11 items-center rounded-sm bg-raised px-4 text-sm hover:bg-primary-tint hover:text-primary"
        >
          Настройки ИИ
        </Link>
      </section>
    </div>
  );
}
