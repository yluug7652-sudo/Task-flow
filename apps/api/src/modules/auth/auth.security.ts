import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import { ForbiddenException } from "@nestjs/common";
export const secret = (): string => randomBytes(32).toString("base64url");
export const digest = (value: string): string =>
  createHash("sha256").update(value).digest("hex");
export function equal(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (req.headers.cookie ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at > 0) out[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return out;
}
export function names(secure: boolean) {
  return {
    session: secure ? "__Host-taskflow_session" : "taskflow_session",
    csrf: secure ? "__Host-taskflow_csrf" : "taskflow_csrf",
  };
}
export function cookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/" };
}
export function csrfValue(seed: string, session: string): string {
  return createHmac("sha256", seed)
    .update("taskflow-csrf:" + session)
    .digest("base64url");
}
export function csrfIssue(
  req: Request,
  res: Response,
  secure: boolean,
): { token: string } {
  const n = names(secure),
    c = cookies(req),
    existing = c[n.csrf] ?? "",
    seed = /^[\w-]{43}$/.test(existing) ? existing : secret();
  res.cookie(n.csrf, seed, { ...cookieOptions(secure), maxAge: 3600_000 });
  return { token: csrfValue(seed, c[n.session] ?? "") };
}
export function csrfCheck(req: Request, secure: boolean, origin: string): void {
  const c = cookies(req),
    n = names(secure),
    header = req.headers["x-csrf-token"];
  if (
    req.headers.origin !== origin ||
    typeof header !== "string" ||
    !c[n.csrf] ||
    !equal(header, csrfValue(c[n.csrf] ?? "", c[n.session] ?? ""))
  )
    throw new ForbiddenException("CSRF validation failed");
}
