import { Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
export interface AuthMail {
  to: string;
  purpose: "verify" | "reset";
  link: string;
}
export interface MailTransport {
  send(mail: AuthMail): Promise<void>;
}
@Injectable()
export class AuthMailer implements MailTransport, OnModuleInit {
  constructor(private readonly config: ConfigService) {}
  onModuleInit() {
    if (
      this.config.get("NODE_ENV") === "production" &&
      this.config.get("MAIL_TRANSPORT") !== "smtp"
    )
      throw new Error(
        "Production requires a real SMTP transport; file mail is development only",
      );
    if (
      this.config.get("MAIL_TRANSPORT") === "smtp" &&
      !this.config.get("SMTP_URL")
    )
      throw new Error("SMTP_URL is required");
  }
  async send(mail: AuthMail) {
    const subject =
      mail.purpose === "verify"
        ? "Подтвердите email в TASKFLOW"
        : "Восстановление доступа к TASKFLOW";
    const text =
      subject +
      "\n\nОткройте ссылку и подтвердите действие: " +
      mail.link +
      "\nЕсли вы не отправляли запрос, проигнорируйте письмо.";
    await deliverMail(this.config, { ...mail, subject, text });
  }
}

/** A rendered message; `purpose`/`link` are kept in dev file transport for local verification only. */
export interface OutgoingMail {
  to: string;
  purpose: string;
  subject: string;
  text: string;
  link?: string;
}
/**
 * Shared provider abstraction (PHASE3 transport, reused by PHASE7 invitations): SMTP in production,
 * private 0600 JSON files in development/test. Never logs recipients, links or tokens.
 */
export async function deliverMail(
  config: ConfigService,
  mail: OutgoingMail,
): Promise<void> {
  if (config.get("MAIL_TRANSPORT") === "smtp") {
    const options: SMTPTransport.Options = {
      url: config.getOrThrow<string>("SMTP_URL"),
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      requireTLS: config.get("NODE_ENV") === "production",
      tls: { rejectUnauthorized: true },
    };
    const smtp = nodemailer.createTransport(options, {
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      await smtp.sendMail({
        from: config.getOrThrow<string>("MAIL_FROM"),
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
      });
    } finally {
      smtp.close();
    }
  } else {
    const directory = resolve(config.getOrThrow<string>("MAIL_DIRECTORY"));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(
      resolve(directory, randomUUID() + ".json"),
      JSON.stringify({ ...mail, createdAt: new Date().toISOString() }),
      { mode: 0o600, flag: "wx" },
    );
  }
}
