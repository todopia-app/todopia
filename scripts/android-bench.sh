#!/usr/bin/env bash
# The Android macrobenchmarks and the baseline profile (make bench-android; spec §12.1, apps/android/AGENTS.md).
#
# Needs: the dev server running on the host (TP_BENCH_SERVER_PORT, default 8190: the emulator reaches it as
# 10.0.2.2) with the demo account, and either a running emulator / device or the AVD `tp-lowend` (booted headless
# here and killed at the end; 2 GB RAM, 4 cores, 720x1600: the budgets' low-end profile).
#
#   scripts/android-bench.sh            seed, generate the profile, run the benchmarks, print the table
#   scripts/android-bench.sh profile    only (re)generate app/src/main/generated/baselineProfiles
#   scripts/android-bench.sh measure    only the benchmarks (the profile as it is), the calendar's also with the night on
#
# Account: TP_BENCH_EMAIL / TP_BENCH_PASSWORD (defaults: the demo account of the dev server). On power only: an
# emulator under benchmark load is minutes of every core.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}}"
ADB="$SDK/platform-tools/adb"
AVD="${TP_BENCH_AVD:-tp-lowend}"  # this machine's AVD may be named dp-lowend: TP_BENCH_AVD=dp-lowend
PORT="${TP_BENCH_SERVER_PORT:-8190}"
EMAIL="${TP_BENCH_EMAIL:-android-demo@todopia.test}"
PASSWORD="${TP_BENCH_PASSWORD:-correct-horse-battery}"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME
MODE="${1:-all}"

EMULATOR_PID=""
cleanup() {
  if [ -n "$EMULATOR_PID" ]; then
    "$ADB" emu kill >/dev/null 2>&1 || true
    wait "$EMULATOR_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

curl -sS -o /dev/null "http://127.0.0.1:$PORT/" || { echo "the dev server is not listening on 127.0.0.1:$PORT" >&2; exit 1; }

if ! "$ADB" get-state >/dev/null 2>&1; then
  echo "booting the AVD $AVD (headless)"
  "$SDK/emulator/emulator" -avd "$AVD" -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot-save \
    >"${TMPDIR:-/tmp}/tp-bench-emulator.log" 2>&1 &
  EMULATOR_PID=$!
  "$ADB" wait-for-device
  until [ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
  sleep 5
fi

cd "$ROOT/apps/android"
ARGS=(
  "-Pandroid.testInstrumentationRunnerArguments.tp.email=$EMAIL"
  "-Pandroid.testInstrumentationRunnerArguments.tp.password=$PASSWORD"
  "-Pandroid.testInstrumentationRunnerArguments.tp.server=http://10.0.2.2:$PORT"
  "-Ptp.devServerUrl=http://10.0.2.2:$PORT"
)
CLASSES="com.todopia.benchmark.StartupBenchmark,com.todopia.benchmark.CalendarScrollBenchmark,com.todopia.benchmark.CaptureStartupBenchmark"

if [ "$MODE" = "all" ] || [ "$MODE" = "profile" ]; then
  echo "== seeding the demo account to 500 scheduled tasks"
  ./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest "${ARGS[@]}" \
    -Pandroid.testInstrumentationRunnerArguments.class=com.todopia.benchmark.SeedTasks -q
  echo "== generating the baseline profile (app/src/main/generated/baselineProfiles)"
  ./gradlew :app:generateBaselineProfile "${ARGS[@]}" -q
fi

if [ "$MODE" = "all" ] || [ "$MODE" = "measure" ]; then
  echo "== running the benchmarks"
  rm -rf benchmark/build/outputs/connected_android_test_additional_output
  ./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest "${ARGS[@]}" \
    -Pandroid.testInstrumentationRunnerArguments.class="$CLASSES" -q
  python3 "$ROOT/scripts/android-bench-report.py" benchmark/build/outputs/connected_android_test_additional_output
  # Hide the night (spec 2026-11-30 §10): the calendar's frames again with the night collapsed, then switched off.
  echo "== the calendar with the night on"
  rm -rf benchmark/build/outputs/connected_android_test_additional_output
  night() {
    ./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest "${ARGS[@]}" \
      -Pandroid.testInstrumentationRunnerArguments.class=com.todopia.benchmark.SeedNight \
      -Pandroid.testInstrumentationRunnerArguments.tp.night="$1" -q
  }
  night on
  ./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest "${ARGS[@]}" \
    -Pandroid.testInstrumentationRunnerArguments.class=com.todopia.benchmark.CalendarNightBenchmark -q || {
    night off
    exit 1
  }
  # Every connected run empties the device's output directory, `night off` too: keep the night's results first.
  NIGHT_RESULTS="$(mktemp -d "${TMPDIR:-/tmp}/tp-bench-night.XXXXXX")"
  cp -R benchmark/build/outputs/connected_android_test_additional_output/. "$NIGHT_RESULTS"
  night off
  python3 "$ROOT/scripts/android-bench-report.py" "$NIGHT_RESULTS"
  rm -rf "$NIGHT_RESULTS"
fi
