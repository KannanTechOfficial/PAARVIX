#!/usr/bin/env bash
#
# Paarvix — See your data clearly.
# Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
# Licensed under the GNU Affero General Public License v3.0. See LICENSE.
# Commercial licenses: support@kannantech.com
#
# Browser tests against a real API, web app and a throwaway database.
# The developer's own database (paarvix-postgres) is never touched: a separate container with a
# unique name and port is started here and removed when the run ends.
#
#   npm run e2e                               build everything, run all tests
#   E2E_SKIP_BUILD=1 npm run e2e              reuse the last build
#   npm run e2e -- tests/share.spec.ts        extra arguments go to Playwright
#
# CI passes E2E_DATABASE_URL (a service container); then no Docker container is started.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

say()  { printf '\033[1;34m▸\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
rand_hex() { node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'; }

WORK="$(mktemp -d -t paarvix-e2e-XXXXXX)"
PIDS=()
DB_CONTAINER=""

cleanup() {
  local code=$?
  trap - INT TERM EXIT
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  if [ -n "$DB_CONTAINER" ]; then docker rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true; fi
  if [ "$code" -ne 0 ] && [ -f "$WORK/api.log" ]; then
    mkdir -p "$ROOT/e2e/test-results" && cp "$WORK/api.log" "$ROOT/e2e/test-results/api.log" 2>/dev/null || true
    echo "API log copied to e2e/test-results/api.log"
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap cleanup INT TERM EXIT

if [ -n "${E2E_DATABASE_URL:-}" ]; then
  DATABASE_URL="$E2E_DATABASE_URL"
else
  command -v docker >/dev/null || fail "Docker is needed for the throwaway test database."
  DB_PORT="$(free_port)"
  DB_CONTAINER="paarvix-e2e-db-$$-$RANDOM"
  say "Starting throwaway database ${DB_CONTAINER} on port ${DB_PORT}"
  docker run -d --rm --name "$DB_CONTAINER" -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=paarvix_e2e \
    -p "127.0.0.1:${DB_PORT}:5432" postgres:17-alpine >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$DB_CONTAINER" pg_isready -U e2e -d paarvix_e2e -h 127.0.0.1 >/dev/null 2>&1 && break
    sleep 1
  done
  DATABASE_URL="postgresql://e2e:e2e@127.0.0.1:${DB_PORT}/paarvix_e2e"
fi

API_PORT="$(free_port)"
WEB_PORT="$(free_port)"
export DATABASE_URL API_PORT
export API_HOST=127.0.0.1
JWT_SECRET="$(rand_hex)"; JWT_REFRESH_SECRET="$(rand_hex)"; PAARVIX_ENCRYPTION_KEY="$(rand_hex)"
export JWT_SECRET JWT_REFRESH_SECRET PAARVIX_ENCRYPTION_KEY
export CORS_ORIGINS="http://127.0.0.1:${WEB_PORT}"
export PUBLIC_URL="http://127.0.0.1:${WEB_PORT}"
export PAARVIX_DATA_DIR="$WORK/data"
export PAARVIX_ALERTS_SCHEDULER=off
export TELEMETRY_ENABLED=false
# Every test browser shares one address, so the per-minute request limit is raised for this run only.
export PAARVIX_RATE_LIMIT_MAX=5000
unset SMTP_HOST GOOGLE_CLIENT_ID PAARVIX_LICENSE PAARVIX_LICENSE_FILE || true
mkdir -p "$PAARVIX_DATA_DIR"

say "Applying schema to the test database"
./node_modules/.bin/prisma generate >/dev/null
./node_modules/.bin/prisma migrate deploy >/dev/null

if [ -z "${E2E_SKIP_BUILD:-}" ]; then
  say "Building shared types, API and web app"
  (cd packages/shared && npx tsc)
  (cd apps/api && npm run build >/dev/null)
  node apps/web/scripts/copy-monaco.mjs >/dev/null
  (cd apps/web && npx ng build >/dev/null)
fi

API_MAIN="apps/api/dist/main.js"
[ -f "$API_MAIN" ] || API_MAIN="apps/api/dist/src/main.js"
WEB_DIST="apps/web/dist/web/browser"
[ -d "$WEB_DIST" ] || fail "No web build at ${WEB_DIST}. Run without E2E_SKIP_BUILD."

say "Starting API on ${API_PORT} and web app on ${WEB_PORT}"
(cd apps/api && exec node "$ROOT/$API_MAIN") >"$WORK/api.log" 2>&1 &
PIDS+=($!)
node e2e/serve.mjs "$WEB_DIST" "$WEB_PORT" "$API_PORT" >"$WORK/web.log" 2>&1 &
PIDS+=($!)

for _ in $(seq 1 60); do
  curl -fs "http://127.0.0.1:${WEB_PORT}/api/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fs "http://127.0.0.1:${WEB_PORT}/api/health" >/dev/null || { tail -40 "$WORK/api.log"; fail "API did not start"; }

export E2E_BASE_URL="http://127.0.0.1:${WEB_PORT}"
say "Running Playwright"
cd e2e
"$ROOT/node_modules/.bin/playwright" test "$@"
