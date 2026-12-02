const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../dist");
const { randomUUID } = require("node:crypto");
test("project contracts reject unknown tenant/owner scope and invalid fields", () => {
  const valid = { workspaceId: randomUUID(), name: "  Real project  " };
  assert.equal(S.projectCreateSchema.parse(valid).name, "Real project");
  for (const value of [
    { ...valid, organizationId: randomUUID() },
    { ...valid, ownerMemberId: randomUUID() },
    { ...valid, visibility: "PUBLIC" },
    { ...valid, dueAt: "tomorrow" },
    { ...valid, name: "" },
  ])
    assert.equal(S.projectCreateSchema.safeParse(value).success, false);
  assert.equal(S.projectUpdateSchema.safeParse({ version: 1 }).success, false);
  assert.equal(
    S.projectColumnUpdateSchema.safeParse({ version: 1 }).success,
    false,
  );
});
test("board/membership/dependency contracts are versioned, strict and bounded", () => {
  assert.equal(S.boardQuerySchema.parse({}).limit, 25);
  assert.equal(S.boardQuerySchema.safeParse({ limit: 51 }).success, false);
  assert.equal(
    S.boardMoveSchema.safeParse({
      version: 1,
      taskId: randomUUID(),
      columnId: randomUUID(),
    }).success,
    true,
  );
  assert.equal(
    S.boardMoveSchema.safeParse({
      taskId: randomUUID(),
      columnId: randomUUID(),
    }).success,
    false,
  );
  assert.equal(
    S.projectMemberCreateSchema.parse({
      version: 1,
      email: "USER@example.test",
      role: "VIEWER",
    }).email,
    "user@example.test",
  );
  assert.equal(
    S.projectMemberCreateSchema.safeParse({
      version: 1,
      email: "bad",
      role: "ADMIN",
    }).success,
    false,
  );
  assert.equal(
    S.projectColumnOrderSchema.safeParse({
      version: 1,
      columnIds: Array.from({ length: 21 }, () => randomUUID()),
    }).success,
    false,
  );
  assert.equal(
    S.projectDependencySchema.safeParse({
      version: 1,
      dependsOnTaskId: randomUUID(),
      projectId: randomUUID(),
    }).success,
    false,
  );
  assert.equal(
    S.projectTaskAttachSchema.safeParse({ version: 1, taskVersion: 0 }).success,
    false,
  );
});
