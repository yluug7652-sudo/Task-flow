#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p docs/checks
(cd apps/api && exec node --env-file=../../.env dist/main.js) > docs/checks/api-runtime.log 2>&1 &
API_PID=$!
(cd apps/web && exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1) > docs/checks/web-runtime.log 2>&1 &
WEB_PID=$!
cleanup() { kill "$API_PID" "$WEB_PID" 2>/dev/null || true; wait "$API_PID" "$WEB_PID" 2>/dev/null || true; }
trap cleanup EXIT
# curl handles bounded startup retries; no custom polling loop.
curl --fail --silent --show-error --retry 20 --retry-connrefused --retry-delay 1 --retry-max-time 45 http://127.0.0.1:4000/health > docs/checks/api-health.json
node - <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.deepEqual(JSON.parse(fs.readFileSync('docs/checks/api-health.json','utf8')), {status:'ok',database:'up'});
console.log('API readiness + live PostgreSQL query: PASS');
JS
curl --fail --silent --show-error --retry 20 --retry-connrefused --retry-delay 1 --retry-max-time 45 http://127.0.0.1:3000/ > docs/checks/web-response.html
node - <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.match(fs.readFileSync('docs/checks/web-response.html','utf8'), /TASKFLOW/);
console.log('Web HTTP 200 + TASKFLOW HTML: PASS');
JS
