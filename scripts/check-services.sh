#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
LOG_DIR="${1:-docs/checks/current}"
mkdir -p "$LOG_DIR"
(cd apps/api && exec node --env-file=../../.env dist/main.js) > "$LOG_DIR/api-runtime.log" 2>&1 &
API_PID=$!
(cd apps/web && exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1) > "$LOG_DIR/web-runtime.log" 2>&1 &
WEB_PID=$!
# PHASE8 background worker (outbox dispatcher + reminder scheduler), loopback health on WORKER_HEALTH_PORT.
(cd apps/api && exec node --env-file=../../.env dist/worker.js) > "$LOG_DIR/worker-runtime.log" 2>&1 &
WORKER_PID=$!
cleanup() { kill "$API_PID" "$WEB_PID" "$WORKER_PID" 2>/dev/null || true; wait "$API_PID" "$WEB_PID" "$WORKER_PID" 2>/dev/null || true; }
trap cleanup EXIT
# curl handles bounded startup retries; no custom polling loop.
curl --fail --silent --show-error --retry 20 --retry-connrefused --retry-delay 1 --retry-max-time 45 http://127.0.0.1:4000/health > "$LOG_DIR/api-health.json"
node - "$LOG_DIR/api-health.json" <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.deepEqual(JSON.parse(fs.readFileSync(process.argv[2],'utf8')), {status:'ok',database:'up'});
console.log('API readiness + live PostgreSQL query: PASS');
JS
curl --fail --silent --show-error --retry 20 --retry-connrefused --retry-delay 1 --retry-max-time 45 http://127.0.0.1:3000/login > "$LOG_DIR/web-response.html"
node - "$LOG_DIR/web-response.html" <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.match(fs.readFileSync(process.argv[2],'utf8'), /TASKFLOW/);
console.log('Web HTTP 200 + TASKFLOW HTML: PASS');
JS
curl --fail --silent --show-error --retry 20 --retry-connrefused --retry-delay 1 --retry-max-time 45 "http://127.0.0.1:${WORKER_HEALTH_PORT:-4010}/health" > "$LOG_DIR/worker-health.json"
node - "$LOG_DIR/worker-health.json" <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const h = JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
assert.equal(h.status, 'ok'); assert.ok(h.dispatcher.lastTickAt);
console.log('Worker readiness (outbox dispatcher tick, redis ' + h.redis + '): PASS');
JS
