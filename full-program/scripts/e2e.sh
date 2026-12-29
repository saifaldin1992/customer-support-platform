#!/bin/bash
# E2E against real Postgres. Requires: docker + psql + node.
# Usage: bash scripts/e2e.sh
set -e
export DATABASE_URL=${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/support}
export JWT_SECRET=${JWT_SECRET:-e2e-test-secret-change-me}
export WIDGET_SECRET=${WIDGET_SECRET:-e2e-widget-secret-change-me}
export ALLOW_DEMO_LOGIN=false
echo "1) Starting Postgres (docker) if not running..."
docker compose up -d db || echo "docker compose db failed - ensure Postgres is running"
sleep 3
echo "2) Applying schema + seed..."
psql "$DATABASE_URL" -f ../phase3/01_schema.sql || psql "$DATABASE_URL" -f phase3/01_schema.sql || echo "Apply schema manually"
psql "$DATABASE_URL" -f ../phase3/seed.sql || psql "$DATABASE_URL" -f phase3/seed.sql || echo "Apply seed manually"
echo "3) Starting server..."
PORT=3000 node backend/server.js &
SERVER_PID=$!
sleep 2
trap "kill $SERVER_PID" EXIT
echo "4) Health..."
curl -s http://localhost:3000/health; echo ""
echo "5) Unauthenticated staff route must be 401..."
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/conversations
echo "6) Node E2E tests..."
DATABASE_URL="$DATABASE_URL" node --test tests/e2e.test.js
echo "E2E DONE - any SKIP means not proven."
