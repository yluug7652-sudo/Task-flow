import type { OutgoingMail } from "../auth/auth.mail";

export const kindLabels: Record<string, string> = {
  ASSIGNMENT: "Назначение",
  COMMENT: "Комментарий",
  REMINDER: "Напоминание",
  INVITATION: "Приглашение",
  SYSTEM: "Команда и доступ",
};
/**
 * Plain-text notification email: only the title the recipient can already see in-app, the
 * organization name and links back into the app (where authorization is re-checked). No task
 * descriptions, comment bodies, member lists or tracking.
 */
export function renderNotificationEmail(input: {
  to: string;
  kind: string;
  title: string;
  organizationName: string;
  origin: string;
}): OutgoingMail {
  return {
    to: input.to,
    purpose: "notification",
    subject: `${input.title} — TASKFLOW`.slice(0, 250),
    text: [
      `${kindLabels[input.kind] ?? "Уведомление"} в организации «${input.organizationName}»:`,
      input.title,
      "",
      "Открыть уведомления: " + input.origin + "/notifications",
      "Настроить или отключить письма: " + input.origin + "/settings/notifications",
    ].join("\n"),
  };
}
