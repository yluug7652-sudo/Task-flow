const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasOrganizationPermission: can } = require('../dist/modules/organizations/permissions.js');
test('billing/delete reserved for owner, admin cannot self-escalate',()=>{
  assert.equal(can('OWNER','billing.manage'),true);
  assert.equal(can('ADMIN','billing.manage'),false);
  assert.equal(can('ADMIN','organization.delete'),false);
});
test('guests have no content-write or member-management permission',()=>{
  assert.equal(can('GUEST','content.write'),false);
  assert.equal(can('GUEST','members.manage'),false);
  assert.equal(can('MEMBER','organization.read'),true);
});
