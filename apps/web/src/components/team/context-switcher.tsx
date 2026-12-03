"use client";
import Link from "next/link";
import { useState } from "react";
import { Building2, Layers3, Inbox } from "lucide-react";
import { switchContext, errorText } from "@/lib/team-client";

export type ShellContext = {
  organizations: { id: string; role: string; organization: { id: string; name: string } }[];
  currentOrgId: string | null;
  workspaces: { id: string; name: string; visibility: string }[];
  currentWorkspaceId: string | null;
  workspaceError: boolean;
};
/** Organization + workspace switcher. Switching performs a full navigation (fresh client state). */
export function ContextSwitcher({
  context,
  onNavigate,
}: {
  context: ShellContext;
  onNavigate?: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const prefix = onNavigate ? "mobile-" : "";
  async function change(input: { organizationId?: string; workspaceId?: string | null }) {
    setBusy(true);
    setError("");
    try {
      await switchContext(input);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  if (!context.organizations.length)
    return (
      <div className="mx-4 mb-6 rounded-md bg-surface px-3 py-3 text-sm">
        <p className="font-medium">Нет организаций</p>
        <p className="mt-1 text-xs text-muted">
          <Link prefetch={false} href="/invitations" className="text-primary underline" onClick={onNavigate}>
            Проверьте приглашения
          </Link>{" "}
          или создайте организацию в разделе «Команда».
        </p>
      </div>
    );
  return (
    <div className="mx-4 mb-6 space-y-2 rounded-md bg-surface px-3 py-3" aria-busy={busy}>
      <label htmlFor={prefix + "context-org"} className="flex items-center gap-2 text-xs text-subtle">
        <Building2 size={14} aria-hidden="true" />
        Организация
      </label>
      <select
        id={prefix + "context-org"}
        className="control state w-full text-sm"
        disabled={busy}
        value={context.currentOrgId ?? ""}
        onChange={(e) => void change({ organizationId: e.target.value })}
      >
        {context.organizations.map((m) => (
          <option key={m.id} value={m.organization.id}>
            {m.organization.name}
          </option>
        ))}
      </select>
      <label htmlFor={prefix + "context-ws"} className="flex items-center gap-2 pt-1 text-xs text-subtle">
        <Layers3 size={14} aria-hidden="true" />
        Пространство
      </label>
      <select
        id={prefix + "context-ws"}
        className="control state w-full text-sm"
        disabled={busy || context.workspaceError}
        value={context.currentWorkspaceId ?? ""}
        onChange={(e) => void change({ workspaceId: e.target.value || null })}
      >
        <option value="">Все доступные пространства</option>
        {context.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
            {w.visibility === "PRIVATE" ? " (приватное)" : ""}
          </option>
        ))}
      </select>
      {context.workspaceError && (
        <p className="text-xs text-danger">Не удалось загрузить пространства</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <Link
        prefetch={false}
        href="/invitations"
        onClick={onNavigate}
        className="state flex min-h-11 items-center gap-2 rounded-sm px-1 text-xs text-muted hover:text-foreground"
      >
        <Inbox size={14} aria-hidden="true" />
        Мои приглашения
      </Link>
    </div>
  );
}
