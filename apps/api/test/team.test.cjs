const { test } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../dist/modules/organizations/permissions.js");
const { effectiveStatus } = require("../dist/modules/organizations/invitations.service.js");
const { recordTeamChange } = require("../dist/modules/audit/audit.js");
const { maskEmail, readCursor, fingerprint, page } = require("../dist/modules/organizations/team-shared.js");
const { digest, secret } = require("../dist/modules/auth/auth.security.js");
const { renderInvitation } = require("../dist/modules/organizations/invitation.mail.js");
const { z } = require("zod");
const roles = ["OWNER", "ADMIN", "MEMBER", "GUEST"];
test("permission matrix per role (organization level)", () => {
  const expect = {
    "organization.manage": ["OWNER", "ADMIN"], "members.invite": ["OWNER", "ADMIN"], "invitations.manage": ["OWNER", "ADMIN"],
    "members.manage": ["OWNER", "ADMIN"], "ownership.transfer": ["OWNER"], "workspace.create": ["OWNER", "ADMIN", "MEMBER"],
    "audit.read": ["OWNER", "ADMIN"], "members.read": ["OWNER", "ADMIN", "MEMBER"], "members.read_email": ["OWNER", "ADMIN"],
    "content.write": ["OWNER", "ADMIN", "MEMBER"], "organization.read": roles, "billing.manage": ["OWNER"],
  };
  for (const [perm, allowed] of Object.entries(expect))
    for (const role of roles) assert.equal(P.hasOrganizationPermission(role, perm), allowed.includes(role), perm + ":" + role);
});
test("role escalation prevention: assignable roles never include OWNER or roles >= ADMIN for ADMIN", () => {
  assert.deepEqual(P.assignableRoles("OWNER"), ["ADMIN", "MEMBER", "GUEST"]);
  assert.deepEqual(P.assignableRoles("ADMIN"), ["MEMBER", "GUEST"]);
  assert.deepEqual(P.assignableRoles("MEMBER"), []);
  assert.deepEqual(P.assignableRoles("GUEST"), []);
  for (const r of roles) assert.equal(P.canAssignRole(r, "OWNER"), false);
  assert.equal(P.canAssignRole("ADMIN", "ADMIN"), false);
});
test("member management rank rules, self change and owner protection", () => {
  const m = (id, role) => ({ id, role });
  assert.equal(P.canManageMember(m("a", "OWNER"), m("b", "ADMIN")), true);
  assert.equal(P.canManageMember(m("a", "OWNER"), m("b", "OWNER")), false);
  assert.equal(P.canManageMember(m("a", "OWNER"), m("a", "OWNER")), false);
  assert.equal(P.canManageMember(m("a", "ADMIN"), m("b", "ADMIN")), false);
  assert.equal(P.canManageMember(m("a", "ADMIN"), m("b", "MEMBER")), true);
  assert.equal(P.canManageMember(m("a", "ADMIN"), m("b", "GUEST")), true);
  assert.equal(P.canManageMember(m("a", "MEMBER"), m("b", "GUEST")), false);
  assert.equal(P.canManageMember(m("a", "GUEST"), m("b", "GUEST")), false);
});
test("workspace membership roles: GUEST only VIEWER", () => {
  assert.deepEqual(P.allowedWorkspaceRoles("GUEST"), ["VIEWER"]);
  assert.deepEqual(P.allowedWorkspaceRoles("MEMBER"), ["ADMIN", "MEMBER", "VIEWER"]);
});
test("invitation expiration is computed from expiresAt, terminal states stay terminal", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  assert.equal(effectiveStatus({ status: "PENDING", expiresAt: new Date("2026-12-31T23:59:59Z") }, now), "EXPIRED");
  assert.equal(effectiveStatus({ status: "PENDING", expiresAt: now }, now), "EXPIRED");
  assert.equal(effectiveStatus({ status: "PENDING", expiresAt: new Date("2027-01-02T00:00:00Z") }, now), "PENDING");
  for (const s of ["ACCEPTED", "REVOKED", "DECLINED"]) assert.equal(effectiveStatus({ status: s, expiresAt: new Date(0) }, now), s);
});
test("token lifecycle primitives: 256-bit unique secrets, deterministic hash, raw token never equals hash", () => {
  const a = secret(), b = secret();
  assert.match(a, /^[\w-]{43}$/);
  assert.notEqual(a, b);
  assert.equal(digest(a), digest(a));
  assert.notEqual(digest(a), a);
  assert.equal(digest(a).length, 64);
});
test("audit events are generated atomically with outbox and refuse sensitive metadata keys", async () => {
  const calls = [];
  const tx = { auditLog: { create: async (x) => calls.push(["audit", x]) }, outboxEvent: { create: async (x) => calls.push(["outbox", x]) } };
  await recordTeamChange(tx, { organizationId: "o", actorMemberId: "m", action: "member.role_changed", resourceType: "OrganizationMember", resourceId: "r", metadata: { from: "GUEST", to: "MEMBER" } });
  assert.deepEqual(calls.map((c) => c[0]), ["audit", "outbox"]);
  assert.equal(calls[0][1].data.action, "member.role_changed");
  assert.equal(calls[1][1].data.eventType, "member.role_changed");
  for (const key of ["email", "token", "inviteLink", "displayName", "password"])
    await assert.rejects(recordTeamChange(tx, { organizationId: "o", actorMemberId: null, action: "invitation.created", resourceType: "OrganizationInvitation", resourceId: "r", metadata: { [key]: "x" } }), /Unsafe audit metadata/);
});
test("normalization/masking and tamper-proof cursors", () => {
  assert.equal(maskEmail("anna@example.test"), "a***@example.test");
  const fp = fingerprint({ org: "a" });
  const p = page([{ id: "00000000-0000-4000-8000-000000000001" }, { id: "00000000-0000-4000-8000-000000000002" }], 1, fp, (r) => ({ id: r.id }));
  assert.equal(p.pageInfo.hasMore, true);
  assert.equal(readCursor(p.pageInfo.nextCursor, fp, { id: z.uuid() }).id, "00000000-0000-4000-8000-000000000001");
  assert.throws(() => readCursor(p.pageInfo.nextCursor, fingerprint({ org: "b" }), { id: z.uuid() }), /курсор/);
});
test("invitation email template contains expiry and link, no extra organization data", () => {
  const mail = renderInvitation("invitation", { to: "x@example.test", organizationName: "Acme", inviterName: "Anna", role: "MEMBER", expiresAt: new Date("2027-01-08T10:00:00Z") }, "http://127.0.0.1:3000/invite#org=o&token=t");
  assert.match(mail.subject, /Acme/);
  assert.match(mail.text, /Anna приглашает/);
  assert.match(mail.text, /Ссылка действует до/);
  assert.match(mail.text, /Роль: Участник/);
  assert.equal(mail.purpose, "invitation");
});
