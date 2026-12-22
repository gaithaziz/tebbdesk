#!/usr/bin/env bash
# Runs the end-to-end suite against the test database: migrate, seed fake data, build, then Playwright.
# Needs the local Docker Postgres (pnpm db:up) or CI's service. Uses TEST_DATABASE_URL* from .env.local or the environment.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
[ -f .env.local ] && . ./.env.local
set +a
: "${TEST_DATABASE_URL:?}" "${TEST_DATABASE_URL_MIGRATOR:?}"

export DATABASE_URL="$TEST_DATABASE_URL"
export DATABASE_URL_MIGRATOR="$TEST_DATABASE_URL_MIGRATOR"
export DATABASE_URL_PLATFORM="${TEST_DATABASE_URL_PLATFORM:-}"
export APP_BASE_DOMAIN="localhost:3100"
export WHATSAPP_FAKE_PROVIDER=1
# A dead address: the browser tests never call the real Mersal.
export MERSAL_API_BASE_URL="http://127.0.0.1:9"

pnpm db:migrate
# A clean demo clinic every run (wipes and reseeds «سمايل» only; refuses non-local databases).
pnpm db:reset-demo
pnpm build
pnpm exec playwright test "$@"
