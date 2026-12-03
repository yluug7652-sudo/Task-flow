import type { Prisma } from "@prisma/client";

/**
 * PHASE7 in-app notification rows on the EXISTING Notification model, written in the same transaction
 * as the membership change. Each call site runs only on a real state transition, so an idempotent
 * retry (e.g. a second accept of the same invitation) never inserts a duplicate. Delivery channels,
 * read state UI, preferences and realtime push are PHASE8; titles contain no secrets or emails.
 */
export async function notifyMember(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    recipientMemberId: string;
    kind: "INVITATION" | "SYSTEM";
    title: string;
    payload: Record<string, string>;
  },
) {
  await tx.notification.create({
    data: {
      organizationId: input.organizationId,
      recipientId: input.recipientMemberId,
      kind: input.kind,
      title: input.title,
      payload: input.payload,
    },
  });
}
