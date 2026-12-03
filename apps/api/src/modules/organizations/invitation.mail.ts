import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { deliverMail, type OutgoingMail } from "../auth/auth.mail";

export const roleLabels: Record<string, string> = {
  OWNER: "Владелец",
  ADMIN: "Администратор",
  MEMBER: "Участник",
  GUEST: "Гость",
};
type InvitationMail = {
  to: string;
  organizationName: string;
  inviterName: string;
  role: string;
  expiresAt: Date;
};
function expiry(date: Date) {
  return (
    new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(date) + " (UTC)"
  );
}
/**
 * Plain-text templates (accessible in every client, no remote content/tracking). Content is limited to
 * what the invitee needs: organization name, inviter display name, role, expiry and the link. No member
 * lists or other organization data. The raw token exists only inside the link of this message.
 */
export function renderInvitation(
  kind: "invitation" | "invitation-resend",
  mail: InvitationMail,
  link: string,
): OutgoingMail {
  const subject =
    (kind === "invitation-resend" ? "Повторное приглашение" : "Приглашение") +
    ` в организацию «${mail.organizationName}» — TASKFLOW`;
  const text = [
    `${mail.inviterName} приглашает вас в организацию «${mail.organizationName}» в TASKFLOW.`,
    `Роль: ${roleLabels[mail.role] ?? mail.role}.`,
    "",
    "Посмотреть, принять или отклонить приглашение:",
    link,
    "",
    `Ссылка действует до ${expiry(mail.expiresAt)} и может быть использована один раз.`,
    "Принять приглашение можно только в аккаунте TASKFLOW с этим адресом email.",
    "Если аккаунта ещё нет, зарегистрируйтесь с этим адресом, подтвердите его и откройте ссылку снова.",
    kind === "invitation-resend"
      ? "Предыдущая ссылка приглашения больше не действует."
      : "",
    "Если вы не ожидали приглашения, просто проигнорируйте письмо.",
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
  return { to: mail.to, purpose: kind, subject, text, link };
}
export function renderRevocation(mail: {
  to: string;
  organizationName: string;
}): OutgoingMail {
  return {
    to: mail.to,
    purpose: "invitation-revoked",
    subject: `Приглашение в организацию «${mail.organizationName}» отозвано — TASKFLOW`,
    text: [
      `Приглашение в организацию «${mail.organizationName}» в TASKFLOW отозвано и больше не действует.`,
      "Если это ошибка, свяжитесь с человеком, который вас пригласил.",
    ].join("\n"),
  };
}

@Injectable()
export class InvitationMailer {
  constructor(private readonly config: ConfigService) {}
  get transport(): "smtp" | "file" {
    return this.config.get("MAIL_TRANSPORT") === "smtp" ? "smtp" : "file";
  }
  /** Fragment link: never reaches HTTP logs/Referer; the web UI removes it before calling the API. */
  link(organizationId: string, token: string) {
    return (
      this.config.getOrThrow<string>("WEB_ORIGIN") +
      "/invite#org=" +
      organizationId +
      "&token=" +
      token
    );
  }
  async send(mail: OutgoingMail): Promise<boolean> {
    try {
      await deliverMail(this.config, mail);
      return true;
    } catch (e) {
      console.error(
        JSON.stringify({
          level: "warn",
          event: "invitation.mail_failed",
          purpose: mail.purpose,
          error: e instanceof Error ? e.constructor.name : "unknown",
        }),
      );
      return false;
    }
  }
}
