import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  notificationChannels,
  resolveNotificationPreferences,
  safeNotificationLink,
  type NotificationKindName,
} from "@taskflow/shared";
type Tx = Prisma.TransactionClient;

/** Preferences of the user behind an organization member (UserSettings has no tenant column). */
export async function recipientPreferences(tx: Tx, organizationId: string, memberId: string) {
  const member = await tx.organizationMember.findFirst({
    where: { organizationId, id: memberId },
    select: {
      id: true,
      role: true,
      status: true,
      userId: true,
      user: { select: { deletedAt: true, email: true, emailVerifiedAt: true, userSettingsRows: true } },
    },
  });
  if (!member || member.status !== "ACTIVE" || member.user.deletedAt) return null;
  return { member, preferences: resolveNotificationPreferences(member.user.userSettingsRows) };
}

/**
 * PHASE7 helper, PHASE8 delivery-aware. Inserts an in-app/email notification in the SAME transaction
 * as the domain change and enqueues `notification.created` in the transactional outbox. Channels are
 * decided from the recipient's preferences at creation time; nothing is stored when every channel is
 * off. `dedupeKey` makes replays (reminder ticks, retried events) idempotent via a partial UNIQUE.
 * Titles/payloads must never contain secrets or email addresses.
 */
export async function notifyMember(
  tx: Tx,
  input: {
    organizationId: string;
    recipientMemberId: string;
    kind: NotificationKindName;
    title: string;
    payload: Record<string, string>;
    taskId?: string | null;
    dedupeKey?: string;
  },
): Promise<string | null> {
  const recipient = await recipientPreferences(tx, input.organizationId, input.recipientMemberId);
  if (!recipient) return null;
  const channels = notificationChannels(recipient.preferences, input.kind);
  if (!channels.inApp && !channels.email) return null;
  const link = safeNotificationLink(input.payload.link);
  const payload = { ...input.payload, ...(link ? { link } : {}) };
  if (!link) delete (payload as Record<string, string>).link;
  const id = randomUUID();
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "Notification" (id, "organizationId", "recipientId", "taskId", kind, title, payload,
      "dedupeKey", "inApp", email, "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${input.organizationId}::uuid, ${input.recipientMemberId}::uuid,
      ${input.taskId ?? null}::uuid, ${input.kind}::"NotificationKind", ${input.title.slice(0, 300)},
      ${JSON.stringify(payload)}::jsonb, ${input.dedupeKey ?? null}, ${channels.inApp}, ${channels.email},
      now(), now())
    ON CONFLICT ("organizationId", "recipientId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
    RETURNING id`;
  if (!inserted.length) return null;
  await tx.outboxEvent.create({
    data: {
      organizationId: input.organizationId,
      eventType: "notification.created",
      resourceId: id,
      resourceVersion: 1,
      payload: { kind: input.kind },
    },
  });
  return id;
}
