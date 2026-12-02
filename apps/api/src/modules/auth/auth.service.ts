import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, Session, User } from "@prisma/client";
import { hash, verify, argon2id } from "argon2";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma.service";
import { AuthMailer } from "./auth.mail";
import { digest, secret } from "./auth.security";
export const passwordOptions = {
  type: argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
} as const;
export type Principal = { user: User; session: Session };
type Tx = Prisma.TransactionClient;
@Injectable()
export class AuthService {
  private readonly dummy = hash(secret(), passwordOptions);
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: AuthMailer,
  ) {}
  private audit(tx: Tx, action: string, userId?: string) {
    return tx.authAudit.create({
      data: { action, userId, requestId: randomUUID() },
    });
  }
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id}::uuid FOR UPDATE`;
  }
  private async issueToken(
    tx: Tx,
    userId: string,
    purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET",
  ) {
    await tx.authToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: new Date() },
    });
    const token = secret();
    const ttl = this.config.getOrThrow<number>(
      purpose === "EMAIL_VERIFICATION"
        ? "AUTH_VERIFY_SECONDS"
        : "AUTH_RESET_SECONDS",
    );
    await tx.authToken.create({
      data: {
        userId,
        purpose,
        tokenHash: digest(token),
        expiresAt: new Date(Date.now() + ttl * 1000),
      },
    });
    return token;
  }
  private async send(to: string, purpose: "verify" | "reset", token: string) {
    // URL fragment never reaches web/API HTTP logs or Referer. UI removes it before submitting.
    const link =
      this.config.getOrThrow<string>("WEB_ORIGIN") +
      "/" +
      (purpose === "verify" ? "verify-email" : "reset-password") +
      "#token=" +
      token;
    try {
      await this.mail.send({ to, purpose, link });
    } catch {
      throw new ServiceUnavailableException(
        "Email transport unavailable; retry the email request",
      );
    }
  }
  async register(input: {
    email: string;
    password: string;
    displayName: string;
  }) {
    // Hash on both paths to reduce account-existence timing signal. Same HTTP response for duplicates.
    const passwordHash = await hash(input.password, passwordOptions);
    let token: string | undefined;
    try {
      await this.db.$transaction(
        async (tx) => {
          const user = await tx.user.create({
            data: {
              email: input.email,
              displayName: input.displayName,
              passwordHash,
            },
          });
          const organizationId = randomUUID();
          await tx.$queryRaw`SELECT set_config('app.organization_id',${organizationId},true),set_config('app.user_id',${user.id},true)`;
          await tx.organization.create({
            data: {
              id: organizationId,
              name: "Личное пространство",
              slug: organizationId,
            },
          });
          const member = await tx.organizationMember.create({
            data: { organizationId, userId: user.id, role: "OWNER" },
          });
          await tx.auditLog.create({
            data: {
              organizationId,
              actorMemberId: member.id,
              action: "auth.register",
              resourceType: "User",
              resourceId: user.id,
              requestId: randomUUID(),
            },
          });
          await this.audit(tx, "auth.register", user.id);
          token = await this.issueToken(tx, user.id, "EMAIL_VERIFICATION");
        },
        { timeout: 10000 },
      );
    } catch (e) {
      if (!(
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
      ))
        throw e;
      await this.audit(this.db, "auth.register.request");
    }
    if (token) await this.send(input.email, "verify", token);
    return {
      message:
        "Если адрес доступен, письмо с дальнейшими действиями отправлено.",
    };
  }
  async requestEmail(
    email: string,
    purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET",
  ) {
    const row = await this.db.user.findUnique({ where: { email } });
    let token: string | undefined;
    if (row && !row.deletedAt) {
      token = await this.db.$transaction(async (tx) => {
        await this.lock(tx, row.id);
        const u = await tx.user.findUniqueOrThrow({ where: { id: row.id } });
        if (
          u.deletedAt ||
          (purpose === "EMAIL_VERIFICATION" && u.emailVerifiedAt)
        )
          return undefined;
        const value = await this.issueToken(tx, u.id, purpose);
        await this.audit(
          tx,
          purpose === "EMAIL_VERIFICATION"
            ? "auth.verification.request"
            : "auth.reset.request",
          u.id,
        );
        return value;
      });
    } else await this.audit(this.db, "auth.email.request");
    if (token)
      await this.send(
        email,
        purpose === "EMAIL_VERIFICATION" ? "verify" : "reset",
        token,
      );
    return {
      message:
        "Если адрес доступен, письмо с дальнейшими действиями отправлено.",
    };
  }
  async consume(
    token: string,
    purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET",
    password?: string,
  ) {
    const row = await this.db.authToken.findUnique({
      where: { tokenHash: digest(token) },
    });
    if (!row)
      throw new BadRequestException("Ссылка недействительна или устарела");
    const passwordHash = password
      ? await hash(password, passwordOptions)
      : undefined;
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, row.userId);
      const u = await tx.user.findUniqueOrThrow({ where: { id: row.userId } });
      if (u.deletedAt)
        throw new BadRequestException("Ссылка недействительна или устарела");
      const consumed = await tx.authToken.updateMany({
        where: {
          id: row.id,
          purpose,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1)
        throw new BadRequestException("Ссылка недействительна или устарела");
      if (purpose === "EMAIL_VERIFICATION")
        await tx.user.update({
          where: { id: u.id },
          data: { emailVerifiedAt: new Date() },
        });
      else {
        await tx.user.update({ where: { id: u.id }, data: { passwordHash } });
        await tx.session.updateMany({
          where: { userId: u.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.authToken.updateMany({
          where: { userId: u.id, purpose: "PASSWORD_RESET", usedAt: null },
          data: { usedAt: new Date() },
        });
      }
      await this.audit(
        tx,
        purpose === "EMAIL_VERIFICATION"
          ? "auth.verified"
          : "auth.password.reset",
        u.id,
      );
    });
    return {
      message:
        purpose === "EMAIL_VERIFICATION"
          ? "Email подтверждён. Теперь можно войти."
          : "Пароль изменён. Войдите с новым паролем.",
    };
  }
  private async createSession(tx: Tx, userId: string) {
    const token = secret();
    const session = await tx.session.create({
      data: {
        userId,
        tokenHash: digest(token),
        lastSeenAt: new Date(),
        expiresAt: new Date(
          Date.now() +
            this.config.getOrThrow<number>("AUTH_ABSOLUTE_SECONDS") * 1000,
        ),
      },
    });
    return { token, session };
  }
  async login(email: string, password: string, oldToken?: string) {
    const row = await this.db.user.findUnique({ where: { email } });
    if (!row) {
      await verify(await this.dummy, password);
      await this.audit(this.db, "auth.login.failed");
      throw new UnauthorizedException(
        "Не удалось войти. Проверьте данные и подтверждение email.",
      );
    }
    const result = await this.db.$transaction(
      async (tx) => {
        await this.lock(tx, row.id);
        const user = await tx.user.findUniqueOrThrow({ where: { id: row.id } });
        const valid = await verify(
          user.passwordHash ?? (await this.dummy),
          password,
        );
        if (!valid || user.deletedAt || !user.emailVerifiedAt) {
          await this.audit(tx, "auth.login.failed", user.id);
          return null;
        }
        if (oldToken)
          await tx.session.updateMany({
            where: {
              tokenHash: digest(oldToken),
              userId: user.id,
              revokedAt: null,
            },
            data: { revokedAt: new Date() },
          });
        const next = await this.createSession(tx, user.id);
        await this.audit(tx, "auth.login", user.id);
        return next;
      },
      { timeout: 10000 },
    );
    if (!result)
      throw new UnauthorizedException(
        "Не удалось войти. Проверьте данные и подтверждение email.",
      );
    return result;
  }
  async authenticate(token?: string): Promise<Principal> {
    if (!token || !/^[\w-]{43}$/.test(token)) throw new UnauthorizedException();
    return this.db.$transaction(async (tx) => {
      const now = new Date(),
        idle = new Date(
          now.getTime() -
            this.config.getOrThrow<number>("AUTH_IDLE_SECONDS") * 1000,
        );
      const session = await tx.session.findUnique({
        where: { tokenHash: digest(token) },
        include: { user: true },
      });
      if (
        !session ||
        session.revokedAt ||
        session.expiresAt <= now ||
        !session.lastSeenAt ||
        session.lastSeenAt <= idle ||
        session.user.deletedAt ||
        !session.user.emailVerifiedAt
      )
        throw new UnauthorizedException();
      const changed = await tx.session.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          expiresAt: { gt: now },
          lastSeenAt: { gt: idle },
        },
        data: { lastSeenAt: now },
      });
      if (!changed.count) throw new UnauthorizedException();
      return { session, user: session.user };
    });
  }
  async me(p: Principal) {
    const organizations = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.user_id',${p.user.id},true)`;
      return tx.organizationMember.findMany({
        where: {
          userId: p.user.id,
          status: "ACTIVE",
          organization: { deletedAt: null },
        },
        select: {
          id: true,
          role: true,
          organization: { select: { id: true, name: true } },
        },
        take: 100,
        orderBy: { createdAt: "asc" },
      });
    });
    return {
      user: {
        id: p.user.id,
        email: p.user.email,
        displayName: p.user.displayName,
        emailVerified: true,
      },
      organizations,
      currentSessionId: p.session.id,
    };
  }
  sessions(p: Principal) {
    return this.db.session.findMany({
      where: {
        userId: p.user.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        lastSeenAt: {
          gt: new Date(
            Date.now() -
              this.config.getOrThrow<number>("AUTH_IDLE_SECONDS") * 1000,
          ),
        },
      },
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
  async revoke(p: Principal, id?: string, others = false) {
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, p.user.id);
      const where = others
        ? { id: { not: p.session.id } }
        : { id: id ?? p.session.id };
      const result = await tx.session.updateMany({
        where: { ...where, userId: p.user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(
        tx,
        others ? "auth.sessions.revoke_others" : "auth.session.revoke",
        p.user.id,
      );
      // Do not expose ownership/existence of arbitrary session UUID.
      return {
        message: "Сессии обновлены",
        revoked: others ? result.count : undefined,
      };
    });
  }
  async rotate(p: Principal) {
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, p.user.id);
      const old = await tx.session.updateMany({
        where: {
          id: p.session.id,
          userId: p.user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (!old.count) throw new UnauthorizedException();
      const next = await this.createSession(tx, p.user.id);
      await this.audit(tx, "auth.session.rotate", p.user.id);
      return next;
    });
  }
}
