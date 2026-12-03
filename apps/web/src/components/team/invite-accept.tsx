"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MailCheck } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { BrandMark } from "@/components/app-shell";
import {
  errorText,
  formatDate,
  roleLabels,
  switchContext,
  teamRequest,
  TeamRequestError,
  type InvitationPreview,
} from "@/lib/team-client";

type State =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "signin" }
  | { kind: "error"; message: string }
  | { kind: "preview"; preview: InvitationPreview }
  | { kind: "declined" };
/**
 * Public invitation page. The token lives only in the URL fragment (never sent in an HTTP request
 * line, log or Referer); it is read once into memory and removed from the address bar immediately.
 */
export function InviteAccept() {
  const [state, setState] = useState<State>({ kind: "loading" }),
    [busy, setBusy] = useState(false),
    [actionError, setActionError] = useState("");
  const secret = useRef<{ organizationId: string; token: string } | null>(null);
  useEffect(() => {
    // A new link opened in the same tab is a same-document hash change: reload to re-read it once.
    const onHash = () => window.location.reload();
    window.addEventListener("hashchange", onHash);
    const params = new URLSearchParams(window.location.hash.slice(1));
    const organizationId = params.get("org"),
      token = params.get("token");
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    secret.current = organizationId && token ? { organizationId, token } : null;
    (secret.current
      ? teamRequest<InvitationPreview>("/invitations/preview", "POST", secret.current)
      : Promise.reject(new TeamRequestError("invalid", 400)))
      .then((preview) => setState({ kind: "preview", preview }))
      .catch((e) => {
        if (e instanceof TeamRequestError && e.status === 401) setState({ kind: "signin" });
        else if (e instanceof TeamRequestError && (e.status === 404 || e.status === 400)) setState({ kind: "invalid" });
        else setState({ kind: "error", message: errorText(e) });
      });
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  async function respond(action: "accept" | "decline") {
    if (!secret.current) return;
    setBusy(true);
    setActionError("");
    try {
      const r = await teamRequest<{ organizationId: string }>("/invitations/" + action, "POST", secret.current);
      if (action === "accept") await switchContext({ organizationId: r.organizationId }, "/workspace");
      else setState({ kind: "declined" });
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main-content" className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-8 px-5 py-12">
      <div className="flex items-center gap-3">
        <BrandMark />
        <span className="text-sm font-extrabold tracking-brand">TASKFLOW</span>
      </div>
      <Card className="space-y-5 p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Приглашение в команду</h1>
        {state.kind === "loading" && <p role="status" className="text-sm text-muted">Проверяем приглашение…</p>}
        {state.kind === "invalid" && (
          <p role="alert" className="text-sm text-muted">
            Ссылка приглашения недействительна или неполная. Откройте ссылку из последнего письма или попросите отправить приглашение снова.
          </p>
        )}
        {state.kind === "error" && <p role="alert" className="text-sm text-danger">{state.message}</p>}
        {state.kind === "signin" && (
          <div className="space-y-4 text-sm text-muted">
            <p>
              Чтобы увидеть и принять приглашение, войдите в TASKFLOW с адресом, на который пришло письмо.
              Если аккаунта нет — зарегистрируйтесь с этим адресом и подтвердите email.
            </p>
            <p>
              После входа снова откройте ссылку из письма или найдите приглашение в разделе «Мои приглашения».
              Ссылка не сохраняется в браузере.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <Link prefetch={false} href="/login">Войти</Link>
              </Button>
              <Button variant="secondary" asChild>
                <Link prefetch={false} href="/register">Зарегистрироваться</Link>
              </Button>
            </div>
          </div>
        )}
        {state.kind === "declined" && (
          <div role="status" className="space-y-4 text-sm text-muted">
            <p>Вы отклонили приглашение. Пригласивший увидит это в TASKFLOW.</p>
            <Button variant="secondary" asChild>
              <Link prefetch={false} href="/">На главную</Link>
            </Button>
          </div>
        )}
        {state.kind === "preview" && (
          <div className="space-y-5">
            <div className="flex items-start gap-4 rounded-lg bg-raised p-4">
              <MailCheck size={22} className="mt-0.5 text-primary" aria-hidden="true" />
              <div className="space-y-1 text-sm">
                <p>
                  <strong>{state.preview.invitedBy}</strong> приглашает вас в организацию{" "}
                  <strong>«{state.preview.organizationName}»</strong>.
                </p>
                <p className="flex flex-wrap items-center gap-2 text-muted">
                  Роль: <Badge>{roleLabels[state.preview.role]}</Badge>
                </p>
                <p className="text-xs text-subtle">Действует до {formatDate(state.preview.expiresAt)}</p>
              </div>
            </div>
            {state.preview.status === "PENDING" ? (
              <div className="flex flex-wrap gap-3">
                <Button disabled={busy} onClick={() => void respond("accept")}>
                  Принять приглашение
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void respond("decline")}>
                  Отклонить
                </Button>
              </div>
            ) : state.preview.status === "WRONG_ACCOUNT" ? (
              <p role="alert" className="text-sm text-warning">
                Приглашение адресовано другому email ({state.preview.invitedEmailHint}). Выйдите и войдите в аккаунт с этим адресом.
              </p>
            ) : (
              <p role="alert" className="text-sm text-warning">
                {state.preview.status === "EXPIRED"
                  ? "Срок действия приглашения истёк. Попросите отправить новое."
                  : state.preview.status === "REVOKED"
                    ? "Приглашение отозвано."
                    : state.preview.status === "ACCEPTED"
                      ? "Приглашение уже принято."
                      : "Приглашение уже отклонено."}
              </p>
            )}
            {actionError && (
              <p role="alert" className="text-sm text-danger">
                {actionError}
              </p>
            )}
          </div>
        )}
      </Card>
    </main>
  );
}
