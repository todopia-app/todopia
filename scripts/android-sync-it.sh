#!/usr/bin/env bash
# The Android sync engine against the real Go server and Postgres (make test-android-sync): starts the server on a
# spare port against DATABASE_URL (default: the dev Postgres' todopia_android database), mints dev sessions with
# `worker dev-session` (a second account for the billing case, whose access the test sets with the worker's dev-only
# `dev-billing-set`), and runs :sync's RealServerTest with them. Never against production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_URL="${DATABASE_URL:-postgres://todopia:todopia@127.0.0.1:${TP_PG_PORT:-5433}/todopia_android?sslmode=disable}"
PORT="${TP_SYNC_IT_PORT:-8191}"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME
LOG="$(mktemp -t tp-sync-it.XXXXXX)"

cd "$ROOT/server"
DATABASE_URL="$DB_URL" go run ./cmd/worker migrate >/dev/null
go build -o "$LOG.server" ./cmd/server
go build -o "$LOG.worker" ./cmd/worker
DATABASE_URL="$DB_URL" TP_HTTP_ADDR="127.0.0.1:$PORT" TP_PUBLIC_ORIGIN="http://localhost:$PORT" "$LOG.server" >"$LOG" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -f "$LOG.server" "$LOG.worker"' EXIT

for _ in $(seq 1 100); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then break; fi
  perl -e 'select(undef, undef, undef, 0.1)'
done
curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null || { echo "server did not start; log: $LOG" >&2; cat "$LOG" >&2; exit 1; }

SESSION="$(DATABASE_URL="$DB_URL" go run ./cmd/worker dev-session --email "android-it-$(date +%s)-$RANDOM@todopia.test" --onboarding | tail -1)"
field() { printf '%s' "$SESSION" | sed -E "s/.*\"$1\":\"([^\"]*)\".*/\1/"; }

export TP_SYNC_IT_URL="http://127.0.0.1:$PORT"
TP_SYNC_IT_TOKEN="$(field session)"
TP_SYNC_IT_USER="$(field user_id)"
TP_SYNC_IT_WORKSPACE="$(field workspace_id)"
TP_SYNC_IT_INBOX="$(field inbox_id)"
export TP_SYNC_IT_TOKEN TP_SYNC_IT_USER TP_SYNC_IT_WORKSPACE TP_SYNC_IT_INBOX

# The billing case (expiredAccountHoldsThenSyncs) on its own account: the other case signs its session out.
TP_SYNC_IT_BILLING_EMAIL="android-it-billing-$(date +%s)-$RANDOM@todopia.test"
SESSION="$(DATABASE_URL="$DB_URL" "$LOG.worker" dev-session --email "$TP_SYNC_IT_BILLING_EMAIL" | tail -1)"
TP_SYNC_IT_BILLING_TOKEN="$(field session)"
TP_SYNC_IT_BILLING_USER="$(field user_id)"
TP_SYNC_IT_BILLING_WORKSPACE="$(field workspace_id)"
TP_SYNC_IT_BILLING_INBOX="$(field inbox_id)"
TP_SYNC_IT_WORKER="$LOG.worker"
TP_SYNC_IT_DATABASE_URL="$DB_URL"
export TP_SYNC_IT_BILLING_EMAIL TP_SYNC_IT_BILLING_TOKEN TP_SYNC_IT_BILLING_USER TP_SYNC_IT_BILLING_WORKSPACE \
  TP_SYNC_IT_BILLING_INBOX TP_SYNC_IT_WORKER TP_SYNC_IT_DATABASE_URL

cd "$ROOT/apps/android"
./gradlew :sync:test --tests '*RealServerTest*' --rerun -q
echo "android sync against the real server: OK"
