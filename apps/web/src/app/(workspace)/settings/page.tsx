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
  return <SessionSettings initial={{ ...initial, email: me.user.email }} />;
}
