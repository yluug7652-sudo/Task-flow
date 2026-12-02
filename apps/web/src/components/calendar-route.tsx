import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server-auth";
import { CalendarWorkspace } from "./calendar-workspace";
export async function CalendarRoute() {
  const identity = await currentUser();
  if (!identity) redirect("/login");
  return (
    <CalendarWorkspace
      organizations={identity.organizations}
      initialDay={new Date().toISOString().slice(0, 10)}
    />
  );
}
