import type { Prisma } from "@prisma/client";
import type { AuthorizedMembership } from "../../database/tenant-database.service";
import { projectScope } from "../projects/project-access";
import { notifyMember } from "./notify";
type Tx = Prisma.TransactionClient;

/**
 * PHASE8 task notifications (new comment; assignment once tasks get an assignee API). Written in the task transaction. A recipient
 * is notified only if they are an ACTIVE member who can currently SEE the task (project ACL), never
 * the actor themselves — so a notification title cannot leak a task from a private project.
 */
export async function notifyTaskPeople(
  tx: Tx,
  org: string,
  actor: AuthorizedMembership,
  task: { id: string; title: string; projectId: string | null },
  kind: "ASSIGNMENT" | "COMMENT",
  recipients: (string | null | undefined)[],
) {
  const ids = [...new Set(recipients.filter((r): r is string => !!r && r !== actor.id))];
  for (const id of ids) {
    const member = await tx.organizationMember.findFirst({
      where: { organizationId: org, id, status: "ACTIVE" },
      select: { id: true, role: true },
    });
    if (!member) continue;
    if (task.projectId) {
      const visible = await tx.project.findFirst({
        where: { ...projectScope(org, member), id: task.projectId },
        select: { id: true },
      });
      if (!visible) continue;
    }
    await notifyMember(tx, {
      organizationId: org,
      recipientMemberId: member.id,
      kind,
      taskId: task.id,
      title:
        kind === "ASSIGNMENT"
          ? `Вам назначена задача «${task.title}»`.slice(0, 300)
          : `Новый комментарий к задаче «${task.title}»`.slice(0, 300),
      payload: { link: task.projectId ? `/projects/${task.projectId}` : "/tasks", taskId: task.id },
    });
  }
}
