#!/usr/bin/env bash
# The iOS sync engine against the real Go server and Postgres (make test-ios-sync), the counterpart of
# scripts/android-sync-it.sh: starts the server on a spare port against DATABASE_URL (default: the dev Postgres'
# todopia_ios database, created when missing), mints a dev session with `worker dev-session`, and runs TPSync's
# RealServerTests with it. Never against production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_PORT="${TP_PG_PORT:-5433}"
DB_NAME="${TP_SYNC_IT_DB:-todopia_ios}"
DB_URL="${DATABASE_URL:-postgres://todopia:todopia@127.0.0.1:$PG_PORT/$DB_NAME?sslmode=disable}"
PORT="${TP_SYNC_IT_PORT:-8192}"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
LOG="$(mktemp -t tp-ios-sync-it.XXXXXX)"

# The default database is created in the dev Postgres when it does not exist yet (never another one).
if [ -z "${DATABASE_URL:-}" ]; then
  ADMIN="postgres://todopia:todopia@127.0.0.1:$PG_PORT/todopia?sslmode=disable"
  if command -v psql >/dev/null 2>&1; then
    if [ "$(psql "$ADMIN" -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'")" != "1" ]; then
      psql "$ADMIN" -qc "CREATE DATABASE $DB_NAME" >/dev/null
    fi
  else
    docker exec "${TP_PG_CONTAINER:-todopia-postgres-1}" \
      sh -c "psql -U todopia -tAc \"SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'\" | grep -q 1 \
        || psql -U todopia -qc 'CREATE DATABASE $DB_NAME'" >/dev/null
  fi
fi

cd "$ROOT/server"
DATABASE_URL="$DB_URL" go run ./cmd/worker migrate >/dev/null
go build -o "$LOG.server" ./cmd/server
DATABASE_URL="$DB_URL" TP_HTTP_ADDR="127.0.0.1:$PORT" TP_PUBLIC_ORIGIN="http://localhost:$PORT" "$LOG.server" >"$LOG" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -f "$LOG.server"' EXIT

for _ in $(seq 1 100); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then break; fi
  perl -e 'select(undef, undef, undef, 0.1)'
done
curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null || { echo "server did not start; log: $LOG" >&2; cat "$LOG" >&2; exit 1; }

SESSION="$(DATABASE_URL="$DB_URL" go run ./cmd/worker dev-session --email "ios-it-$(date +%s)-$RANDOM@todopia.test" --onboarding | tail -1)"
field() { printf '%s' "$SESSION" | sed -E "s/.*\"$1\":\"([^\"]*)\".*/\1/"; }

export TP_SYNC_SERVER="http://127.0.0.1:$PORT"
TP_SYNC_IT_TOKEN="$(field session)"
TP_SYNC_IT_USER="$(field user_id)"
TP_SYNC_IT_WORKSPACE="$(field workspace_id)"
TP_SYNC_IT_INBOX="$(field inbox_id)"
export TP_SYNC_IT_TOKEN TP_SYNC_IT_USER TP_SYNC_IT_WORKSPACE TP_SYNC_IT_INBOX

cd "$ROOT/apps/ios/TodopiaKit"
swift test --filter 'TPSyncTests.RealServerTests'
echo "ios sync against the real server: OK"
