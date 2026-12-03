"use client";
import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { errorText, type OrganizationOverview } from "@/lib/team-client";

export function TeamHeader({
  overview,
  title,
  description,
}: {
  overview: OrganizationOverview;
  title: string;
  description: string;
}) {
  const pathname = usePathname();
  const can = (p: string) => overview.permissions.includes(p);
  const tabs = [
    { href: "/workspace", label: "Обзор", show: true },
    { href: "/workspace/members", label: "Участники", show: can("members.read") },
    { href: "/workspace/invitations", label: "Приглашения", show: can("invitations.manage") },
    { href: "/workspace/spaces", label: "Пространства", show: true },
    { href: "/workspace/settings", label: "Настройки", show: true },
    { href: "/workspace/audit", label: "Журнал", show: can("audit.read") },
    { href: "/workspace/delivery", label: "Доставка", show: can("audit.read") },
  ].filter((t) => t.show);
  return (
    <header className="space-y-6">
      <div>
        <p className="mb-3 text-xs text-primary">
          Команда / {overview.name}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted">{description}</p>
      </div>
      <nav aria-label="Разделы команды" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
        {tabs.map((t) => {
          const active =
            t.href === "/workspace" ? pathname === t.href : pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              prefetch={false}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "state flex min-h-11 shrink-0 items-center rounded-sm px-4 text-sm",
                active ? "bg-primary-tint text-primary" : "text-muted hover:bg-surface hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

export function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-danger-tint p-4 text-sm text-danger">
      <AlertTriangle size={18} aria-hidden="true" />
      <span className="flex-1">{message}</span>
      {retry && (
        <Button variant="secondary" onClick={retry}>
          Повторить
        </Button>
      )}
    </div>
  );
}

/** Predictable confirmation for every destructive/critical team action. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  danger = false,
  onConfirm,
  children,
  disabled = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  children?: React.ReactNode;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
          setError("");
          onOpenChange(v);
        }
      }}
    >
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await onConfirm();
              onOpenChange(false);
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
            <DialogDescription className="text-sm text-muted">{description}</DialogDescription>
          </DialogHeader>
          {children}
          {error && (
            <p role="alert" className="mt-4 text-sm text-danger">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" variant={danger ? "danger" : "default"} disabled={busy || disabled}>
              {busy ? "Сохраняем…" : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
