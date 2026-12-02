import { ForbiddenException } from "@nestjs/common";
import type { AuthorizedMembership } from "../../database/tenant-database.service";
export function requireTaskWriter(m: AuthorizedMembership) {
  if (m.role === "GUEST")
    throw new ForbiddenException("Недостаточно прав для изменения задач");
}
export function requireTaskOwner(m: AuthorizedMembership, ownerId: string) {
  if (m.id !== ownerId && m.role !== "OWNER" && m.role !== "ADMIN")
    throw new ForbiddenException("Действие доступно автору или администратору");
}
