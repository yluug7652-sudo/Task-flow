import { redirect } from "next/navigation";
import { currentContext } from "@/lib/server-auth";
import { AppShell } from "@/components/app-shell";
export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await currentContext();
  if (!context) redirect("/login");
  return (
    <AppShell
      context={{
        organizations: context.identity.organizations,
        currentOrgId: context.org?.organization.id ?? null,
        workspaces: context.workspaces,
        currentWorkspaceId: context.workspace?.id ?? null,
        workspaceError: context.workspaceError,
      }}
    >
      {children}
    </AppShell>
  );
}
