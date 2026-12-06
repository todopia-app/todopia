#!/usr/bin/env bash
# The Android device smoke suite (make android-smoke; docs/specs/2026-11-23-android-reliability-design.md §A): builds the
# `smoke` APKs (the release build with R8, beside the owner's app) and their instrumented tests, makes sure the smoke
# server, account and dataset are there, runs every scenario on the device in the app's own process, and prints a
# pass/fail table with any crash's stack retraced through the build's mapping.
#
#   scripts/android-smoke.sh [-s SERIAL] [TEST ...]     TEST: a class (CanarySmokeTest) or Class#method; default: all
#
# Device: TP_DEVICE or -s; else the only connected device; else the AVD $TP_SMOKE_AVD (tp-lowend), booted headless and
# killed at the end. An emulator reaches the host's server as 10.0.2.2; a phone through `adb reverse` (localhost).
# Server: TP_SMOKE_PORT (8191). When nothing listens there, this script runs its own server from this checkout on the
# database TP_SMOKE_DATABASE_URL (default: todopia_smoke in the dev Postgres, created if missing) and stops it at
# the end; never the owner's database. Account: TP_SMOKE_EMAIL / TP_SMOKE_PASSWORD, created on our own server (its
# captured mail holds the code) when it cannot sign in. Dataset: `:seed` tops it up (idempotent) before every run.
# The expired-account scenario (ExpiredSmokeTest, billing spec §5.4) runs last and alone: the account's access is ended
# with the server's dev-only `worker dev-billing-set` on TP_SMOKE_DATABASE_URL and given back after it (and on exit).
# Exit status: 0 when every scenario passed.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}}"
ADB_BIN="$SDK/platform-tools/adb"
AVD="${TP_SMOKE_AVD:-tp-lowend}"
PORT="${TP_SMOKE_PORT:-8191}"
EMAIL="${TP_SMOKE_EMAIL:-smoke@todopia.test}"
PASSWORD="${TP_SMOKE_PASSWORD:-smoke-horse-battery-1}"
DB_URL="${TP_SMOKE_DATABASE_URL:-postgres://todopia:todopia@127.0.0.1:${TP_PG_PORT:-5433}/todopia_smoke?sslmode=disable}"
# The dev Postgres container: the one publishing the dev port (its compose project follows the checkout's folder, which
# ADR 0041 leaves to the owner to rename, so its name is not fixed).
PG_CONTAINER="${TP_PG_CONTAINER:-$(docker ps --filter "publish=${TP_PG_PORT:-5433}" --format '{{.Names}}' 2>/dev/null | head -1)}"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME
PACKAGE="app.todopia.smoke"
RUNNER="$PACKAGE.test/androidx.test.runner.AndroidJUnitRunner"
TEST_PACKAGE="com.todopia.app.smoke"
EXPIRED_CLASS="ExpiredSmokeTest"

SERIAL="${TP_DEVICE:-}"
if [ "${1:-}" = "-s" ]; then
  SERIAL="$2"
  shift 2
fi
SELECTED=("$@")

WORK="$(mktemp -d -t tp-smoke.XXXXXX)"
EMULATOR_PID=""
SERVER_PID=""
REVERSED=""
EXPIRED=""
# Gives the smoke account its access back (no end) after the expired-account round.
restore_access() {
  (cd "$ROOT/server" && DATABASE_URL="$DB_URL" go run ./cmd/worker dev-billing-set --email "$EMAIL" --access-until none >/dev/null)
}
cleanup() {
  if [ -n "$EXPIRED" ]; then restore_access || echo "could not give $EMAIL its access back: run worker dev-billing-set" >&2; fi
  if [ -n "$REVERSED" ]; then "$ADB_BIN" -s "$SERIAL" reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true; fi
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
  if [ -n "$EMULATOR_PID" ]; then
    "$ADB_BIN" -s "$SERIAL" emu kill >/dev/null 2>&1 || true
    wait "$EMULATOR_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
adb() { "$ADB_BIN" -s "$SERIAL" "$@"; }

# ---- the device ----------------------------------------------------------------------------------------------------
if [ -z "$SERIAL" ]; then
  DEVICES=()
  while read -r d; do DEVICES+=("$d"); done < <("$ADB_BIN" devices | awk 'NR > 1 && $2 == "device" { print $1 }')
  if [ "${#DEVICES[@]}" -gt 1 ]; then
    echo "several devices are connected (${DEVICES[*]}): pick one with TP_DEVICE=… or -s …" >&2
    exit 2
  elif [ "${#DEVICES[@]}" -eq 1 ]; then
    SERIAL="${DEVICES[0]}"
  else
    echo "== booting the AVD $AVD (headless)"
    "$SDK/emulator/emulator" -avd "$AVD" -no-window -no-audio -no-boot-anim -no-snapshot-save -gpu host \
      >"$WORK/emulator.log" 2>&1 &
    EMULATOR_PID=$!
    for _ in $(seq 1 60); do
      SERIAL="$("$ADB_BIN" devices | awk 'NR > 1 && $1 ~ /^emulator-/ && $2 == "device" { print $1; exit }')"
      [ -n "$SERIAL" ] && break
      sleep 2
    done
    [ -n "$SERIAL" ] || { echo "the AVD did not come up; log: $WORK/emulator.log" >&2; exit 1; }
    until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
    sleep 5
  fi
fi
echo "== device $SERIAL ($(adb shell getprop ro.product.model | tr -d '\r'), Android $(adb shell getprop ro.build.version.release | tr -d '\r'))"
if [[ "$SERIAL" == emulator-* ]]; then
  DEVICE_URL="http://10.0.2.2:$PORT"
else
  adb reverse "tcp:$PORT" "tcp:$PORT" >/dev/null
  REVERSED=1
  DEVICE_URL="http://localhost:$PORT"
fi

# ---- the server and the account ------------------------------------------------------------------------------------
SERVER="http://127.0.0.1:$PORT"
MAIL=""
if ! curl -fsS -o /dev/null "$SERVER/healthz" 2>/dev/null; then
  echo "== starting a smoke server on 127.0.0.1:$PORT (database ${DB_URL%%\?*})"
  DB_NAME="$(printf '%s' "${DB_URL%%\?*}" | sed -E 's#.*/##')"
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$PG_CONTAINER"; then
    if ! docker exec "$PG_CONTAINER" psql -U todopia -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1; then
      docker exec "$PG_CONTAINER" psql -U todopia -d postgres -c "CREATE DATABASE $DB_NAME" >/dev/null
    fi
  fi
  MAIL="$WORK/mail.jsonl"
  (cd "$ROOT/server" && DATABASE_URL="$DB_URL" go run ./cmd/worker migrate >/dev/null && go build -o "$WORK/server" ./cmd/server)
  (
    cd "$ROOT/server"
    # shellcheck source=/dev/null
    if [ -f .env.local ]; then set -a; . ./.env.local; set +a; fi
    exec env DATABASE_URL="$DB_URL" TP_HTTP_ADDR="127.0.0.1:$PORT" TP_PUBLIC_ORIGIN="http://localhost:$PORT" \
      TP_MAIL_CAPTURE_FILE="$MAIL" "$WORK/server"
  ) >"$WORK/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 100); do
    curl -fsS -o /dev/null "$SERVER/healthz" 2>/dev/null && break
    perl -e 'select(undef, undef, undef, 0.2)'
  done
  curl -fsS -o /dev/null "$SERVER/healthz" || { echo "the server did not start; log: $WORK/server.log" >&2; exit 1; }
fi

auth() { curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'X-TP-Client: native' -H 'Content-Type: application/json' -d "$2" "$SERVER/api/auth/$1"; }
CREDENTIALS="{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
if [ "$(auth signin "$CREDENTIALS")" != "200" ]; then
  [ -n "$MAIL" ] || { echo "cannot sign in as $EMAIL on $SERVER (not our server: create the account there)" >&2; exit 1; }
  echo "== creating the smoke account $EMAIL"
  [ "$(auth signup "$CREDENTIALS")" = "202" ] || { echo "sign-up refused" >&2; exit 1; }
  # The mail is written after the answer: wait for its code (up to 10 s).
  CODE=""
  for _ in $(seq 20); do
    CODE="$(grep -o 'code is [0-9][0-9 ]*' "$MAIL" 2>/dev/null | tail -1 | tr -cd '0-9')"
    [ -n "$CODE" ] && break
    sleep 0.5
  done
  VERIFY="{\"email\":\"$EMAIL\",\"code\":\"$CODE\"}" # a variable: bash 3.2 splits the nested quotes in $( )
  [ "$(auth signup/verify "$VERIFY")" = "200" ] || { echo "sign-up verification refused" >&2; exit 1; }
fi

# ---- build, seed, install ------------------------------------------------------------------------------------------
cd "$ROOT/apps/android"
echo "== building the smoke APKs (server $DEVICE_URL)"
./gradlew :app:assembleSmoke :app:assembleSmokeAndroidTest "-Ptp.smokeServerUrl=$DEVICE_URL" -q
APK="app/build/outputs/apk/smoke/app-smoke.apk"
TEST_APK="app/build/outputs/apk/androidTest/smoke/app-smoke-androidTest.apk"
APP_MAP="app/build/outputs/mapping/smoke/mapping.txt"
TEST_MAP="app/build/outputs/mapping/smokeAndroidTest/mapping.txt"

ZONE="$(adb shell getprop persist.sys.timezone | tr -d '\r')"
echo "== seeding the smoke account (zone ${ZONE:-host})"
TP_SMOKE_SERVER="$SERVER" TP_SMOKE_EMAIL="$EMAIL" TP_SMOKE_PASSWORD="$PASSWORD" TP_SMOKE_ZONE="$ZONE" ./gradlew :seed:run -q

echo "== installing"
adb install -r -t "$APK" >/dev/null
adb install -r -t "$TEST_APK" >/dev/null
adb shell pm grant "$PACKAGE" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
# The widget scenario binds its widgets itself (a launcher's permission, granted to the smoke app only).
adb shell appwidget grantbind --package "$PACKAGE" --user 0 >/dev/null 2>&1 || true

# ---- run -----------------------------------------------------------------------------------------------------------
ARGS=(-e tp.email "$EMAIL" -e tp.password "$PASSWORD")
if [ "${#SELECTED[@]}" -gt 0 ]; then
  FILTER="$(printf "$TEST_PACKAGE.%s," "${SELECTED[@]}")"
  LIST_ARGS=(-e class "${FILTER%,}")
else
  LIST_ARGS=(-e package "$TEST_PACKAGE")
fi
adb shell am instrument -w -r -e log true "${LIST_ARGS[@]}" "$RUNNER" >"$WORK/list.txt"
python3 "$ROOT/scripts/android-smoke-report.py" list "$WORK/list.txt" >"$WORK/all.txt"
[ -s "$WORK/all.txt" ] || { echo "no scenarios found"; cat "$WORK/list.txt"; exit 1; }
# The expired-account scenario needs the account's access ended: it runs in a round of its own, after the others.
grep "\.$EXPIRED_CLASS#" "$WORK/all.txt" >"$WORK/expired.txt" || true
grep -v "\.$EXPIRED_CLASS#" "$WORK/all.txt" >"$WORK/tests.txt" || true
echo "== running $(wc -l <"$WORK/all.txt" | tr -d ' ') scenarios"

# One instrumentation for the remaining scenarios of [list]; a crash ends it, so the next round starts after the crashed one.
START=$(date +%s)
ROUND=0
run_rounds() {
  cp "$1" "$WORK/remaining.txt"
  while [ -s "$WORK/remaining.txt" ]; do
    ROUND=$((ROUND + 1))
    adb logcat -c >/dev/null 2>&1 || true
    adb logcat -b crash -c >/dev/null 2>&1 || true
    CLASSES="$(paste -sd, "$WORK/remaining.txt")"
    adb shell am instrument -w -r "${ARGS[@]}" -e class "$CLASSES" "$RUNNER" >"$WORK/run$ROUND.txt" 2>&1 || true
    adb logcat -b crash -d >"$WORK/crash$ROUND.txt" 2>/dev/null || true
    adb logcat -d -s SmokeTree:V >>"$WORK/trees.txt" 2>/dev/null || true
    python3 "$ROOT/scripts/android-smoke-report.py" round "$WORK/run$ROUND.txt" "$WORK/crash$ROUND.txt" "$WORK/remaining.txt" \
      "$WORK/results.tsv"
  done
}
[ -s "$WORK/tests.txt" ] && run_rounds "$WORK/tests.txt"
if [ -s "$WORK/expired.txt" ]; then
  echo "== ending $EMAIL's access for the expired-account scenario"
  ENDED="$(date -u -v-1H +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%SZ)"
  EXPIRED=1
  # A failed dev-billing-set (no database, an old server) skips this round; the other scenarios' report still prints.
  if (cd "$ROOT/server" && DATABASE_URL="$DB_URL" go run ./cmd/worker dev-billing-set --email "$EMAIL" --access-until "$ENDED" >/dev/null); then
    run_rounds "$WORK/expired.txt"
    restore_access && EXPIRED=""
  else
    echo "== skipped the expired-account scenario: worker dev-billing-set failed (check TP_SMOKE_DATABASE_URL)" >&2
  fi
fi
ELAPSED=$(($(date +%s) - START))

if grep -q -- '---- ' "$WORK/trees.txt" 2>/dev/null; then echo "(the failed scenarios' semantics trees: $WORK/trees.txt)"; fi
python3 "$ROOT/scripts/android-smoke-report.py" report "$WORK/results.tsv" "$APP_MAP" "$TEST_MAP" "$SDK" "$ELAPSED"
