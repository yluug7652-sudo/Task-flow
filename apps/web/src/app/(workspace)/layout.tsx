import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { AppShell } from "@/components/app-shell";
export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const identity = await currentUser();
  if (!identity) redirect("/login");
  return <AppShell>{children}</AppShell>;
}
