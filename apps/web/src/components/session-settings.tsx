"use client";
import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui/primitives";
import { authRequest } from "@/lib/auth-client";
type Session = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
};
export function SessionSettings({
  initial,
}: {
  initial: { sessions: Session[]; currentSessionId: string; email: string };
}) {
  const [sessions, setSessions] = useState<Session[]>(initial.sessions),
    [current, setCurrent] = useState(initial.currentSessionId),
    [email, setEmail] = useState(initial.email);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const router = useRouter();
  const load = useCallback(async () => {
    try {
      const [data, me] = await Promise.all([
        authRequest("sessions"),
        authRequest("me"),
      ]);
      setSessions(data.sessions);
      setCurrent(data.currentSessionId);
      setEmail(me.user.email);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    }
  }, []);
  async function action(path: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await authRequest(path, {});
      if (path === "logout") {
        router.replace("/login");
        router.refresh();
        return;
      }
      setMessage(data.message);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-content p-5 pb-28 sm:p-10">
      <p className="mb-3 text-sm text-primary">Аккаунт / Безопасность</p>
      <h1 className="text-3xl font-semibold tracking-tight">
        Ваш доступ под контролем.
      </h1>
      <p className="mt-4 text-muted">{email || "Загрузка аккаунта…"}</p>
      <section
        className="mt-10 rounded-xl bg-surface p-6 sm:p-8"
        aria-labelledby="sessions-heading"
      >
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <h2 id="sessions-heading" className="text-xl font-semibold">
              Активные сессии
            </h2>
            <p className="mt-2 text-sm text-muted">
              Завершите доступ, которым больше не пользуетесь. Показаны
              последние 100.
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => action("sessions/revoke-others")}
          >
            Выйти из других сессий
          </Button>
        </div>
        {error && (
          <p role="alert" className="mt-6 text-danger">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mt-6 text-success">
            {message}
          </p>
        )}
        <ul className="mt-6 divide-y divide-border">
          {sessions.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-4 py-5"
            >
              <div>
                <p className="font-medium">
                  {s.id === current ? "Текущая сессия" : "Другая сессия"}
                </p>
                <p className="mt-1 text-sm text-muted">
                  Создана: {new Date(s.createdAt).toLocaleString("ru-RU")}
                </p>
                <p className="text-xs text-subtle">
                  Последняя активность:{" "}
                  {new Date(s.lastSeenAt).toLocaleString("ru-RU")}
                </p>
              </div>
              {s.id !== current && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => action("sessions/" + s.id + "/revoke")}
                >
                  Завершить сессию
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => action("rotate")}
          >
            Обновить текущую сессию
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => action("logout")}
          >
            Выйти из аккаунта
          </Button>
        </div>
      </section>
      <p className="mt-6 max-w-dialog text-sm text-muted">
        Сессия завершается после 7 дней бездействия и не позднее 30 дней с
        момента создания. Сброс пароля отзывает все сессии.
      </p>
    </div>
  );
}
