"use client";
import { useState } from "react";
import { Inbox } from "lucide-react";
import { Badge, Button, EmptyState } from "@/components/ui/primitives";
import { errorText, formatDate, roleLabels, switchContext, teamRequest } from "@/lib/team-client";
import { ErrorNotice } from "./common";

type Item = { id: string; organizationId: string; organizationName: string; invitedBy: string; role: string; expiresAt: string };
export function InvitationInbox({ initial, initialError }: { initial: Item[]; initialError: string }) {
  const [items, setItems] = useState(initial),
    [error, setError] = useState(initialError),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState("");
  async function respond(item: Item, action: "accept" | "decline") {
    setBusy(item.id);
    setError("");
    try {
      await teamRequest("/invitations/" + action, "POST", { organizationId: item.organizationId, invitationId: item.id });
      if (action === "accept") {
        await switchContext({ organizationId: item.organizationId }, "/workspace");
        return;
      }
      setItems((list) => list.filter((x) => x.id !== item.id));
      setMessage(`Приглашение в «${item.organizationName}» отклонено`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="space-y-8">
      <header>
        <p className="mb-3 text-xs text-primary">Аккаунт / Приглашения</p>
        <h1 className="text-3xl font-semibold tracking-tight">Мои приглашения</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted">
          Действующие приглашения на ваш подтверждённый email. Принять можно только приглашение, адресованное этому аккаунту.
        </p>
      </header>
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {error && <ErrorNotice message={error} />}
      {items.length ? (
        <ul className="divide-y divide-border rounded-xl bg-surface" aria-label="Приглашения">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1 basis-56">
                <p className="font-medium">«{i.organizationName}»</p>
                <p className="text-xs text-muted">Пригласил(а) {i.invitedBy} · до {formatDate(i.expiresAt)}</p>
              </div>
              <Badge>{roleLabels[i.role]}</Badge>
              <div className="flex gap-2">
                <Button size="sm" disabled={!!busy} onClick={() => void respond(i, "accept")}>
                  Принять «{i.organizationName}»
                </Button>
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void respond(i, "decline")}>
                  Отклонить
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        !error && <EmptyState icon={Inbox} title="Нет приглашений" description="Когда вас пригласят в организацию, приглашение появится здесь и придёт на email." />
      )}
    </div>
  );
}
