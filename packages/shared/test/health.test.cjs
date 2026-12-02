const { test } = require('node:test');
const assert = require('node:assert/strict');
const { healthResponseSchema } = require('../dist/index.js');
test('accepts a healthy database response', () => {
  assert.equal(healthResponseSchema.parse({ status: 'ok', database: 'up' }).status, 'ok');
});
test('rejects unavailable or malformed readiness', () => {
  assert.equal(healthResponseSchema.safeParse({ status: 'ok', database: 'down' }).success, false);
  assert.equal(healthResponseSchema.safeParse({ status: 'ok' }).success, false);
});
