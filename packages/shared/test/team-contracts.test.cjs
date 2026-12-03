const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../dist/index.js");
test("invitation email is trimmed + lowercased; OWNER role and overposted fields rejected", () => {
  assert.equal(S.invitationCreateSchema.parse({ email: "  Anna@Example.TEST ", role: "MEMBER" }).email, "anna@example.test");
  assert.equal(S.invitationCreateSchema.safeParse({ email: "a@example.test", role: "OWNER" }).success, false);
  assert.equal(S.invitationCreateSchema.safeParse({ email: "a@example.test", role: "MEMBER", organizationId: "x" }).success, false);
  assert.equal(S.invitationCreateSchema.safeParse({ email: "not-an-email", role: "MEMBER" }).success, false);
});
test("invitation respond accepts token or id form only, with strict token format", () => {
  const org = "00000000-0000-4000-8000-000000000001";
  assert.equal(S.invitationRespondSchema.safeParse({ organizationId: org, token: "a".repeat(43) }).success, true);
  assert.equal(S.invitationRespondSchema.safeParse({ organizationId: org, invitationId: org }).success, true);
  assert.equal(S.invitationRespondSchema.safeParse({ organizationId: org, token: "short" }).success, false);
  assert.equal(S.invitationRespondSchema.safeParse({ organizationId: org, token: "a".repeat(42) + "/" }).success, false);
  assert.equal(S.invitationRespondSchema.safeParse({ organizationId: org }).success, false);
});
test("role/workspace schemas", () => {
  assert.equal(S.memberRoleUpdateSchema.safeParse({ role: "OWNER" }).success, false);
  assert.equal(S.ownershipTransferSchema.safeParse({ targetMemberId: "x", confirmName: "A" }).success, false);
  assert.equal(S.workspaceUpdateSchema.safeParse({ version: 1 }).success, false);
  assert.equal(S.workspaceCreateSchema.parse({ name: "W" }).visibility, undefined);
  assert.equal(S.workspaceMemberAddSchema.safeParse({ memberId: "00000000-0000-4000-8000-000000000001", role: "OWNER" }).success, false);
  assert.equal(S.memberConfirmSchema.safeParse({}).success, false);
  assert.equal(S.auditQuerySchema.safeParse({ action: "x;drop" }).success, false);
});
