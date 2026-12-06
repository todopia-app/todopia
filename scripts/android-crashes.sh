#!/usr/bin/env bash
# The Android app's crash journal, pulled from a device and retraced (docs/specs/2026-11-23-android-reliability-design.md
# §C, apps/android/app/AGENTS.md "Crash journal").
#
#   scripts/android-crashes.sh                     the connected device, the release app (com.todopia.app)
#   scripts/android-crashes.sh -s <serial>         one device of several (adb devices)
#   scripts/android-crashes.sh -p <package>        another install (a build type with an application id suffix)
#   scripts/android-crashes.sh -d <dir>            entries already pulled (a folder of *.txt): no device needed
#
# Each entry (a crash or an isolated failure, newest first) is printed with its stack retraced by R8's `retrace` and
# the mapping of the very build that wrote it: R8 names every frame `r8-map-id-<id>`, the entry's `mapping:` line
# carries the id, and every minified build archives its mapping at apps/android/mappings/<id>/mapping.txt.gz (the
# `archive<Variant>Mapping` task, run after packaging). An entry whose mapping is not archived on this machine (built
# elsewhere, pruned) is printed as it is, with a warning. A debug build's entries (`mapping: none`) need no retrace.
#
# The journal lives in the app's external files dir (Android/data/<package>/files/journal): adb reads it on a release
# build, no run-as needed. TP_MAPPINGS overrides the archive folder.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}}"
ADB="$SDK/platform-tools/adb"
command -v "$ADB" >/dev/null 2>&1 || ADB="adb"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME
MAPPINGS="${TP_MAPPINGS:-$ROOT/apps/android/mappings}"
PACKAGE="app.todopia"
SERIAL=()
FROM=""

usage() {
  sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

while getopts "s:p:d:h" opt; do
  case "$opt" in
    s) SERIAL=(-s "$OPTARG") ;;
    p) PACKAGE="$OPTARG" ;;
    d) FROM="$OPTARG" ;;
    *) usage ;;
  esac
done

WORK="$(mktemp -d "${TMPDIR:-/tmp}/tp-crashes.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

# R8's retrace: the SDK's command-line tools, else the R8 jar AGP downloaded into the Gradle cache.
RETRACE=()
if [ -x "$SDK/cmdline-tools/latest/bin/retrace" ]; then
  RETRACE=("$SDK/cmdline-tools/latest/bin/retrace")
else
  JAR="$(find "$HOME/.gradle/caches/modules-2/files-2.1/com.android.tools/r8" -name 'r8-*.jar' 2>/dev/null \
    | grep -v sources | sort -V | tail -n 1 || true)"
  if [ -n "$JAR" ]; then
    RETRACE=("$JAVA_HOME/bin/java" -cp "$JAR" com.android.tools.r8.retrace.Retrace)
  fi
fi
if [ "${#RETRACE[@]}" -eq 0 ]; then
  echo "warning: no R8 retrace found (cmdline-tools/latest/bin/retrace or an r8 jar in the Gradle cache): stacks stay minified" >&2
fi

if [ -n "$FROM" ]; then
  JOURNAL="$FROM"
else
  REMOTE="/sdcard/Android/data/$PACKAGE/files/journal"
  if ! "$ADB" ${SERIAL[@]+"${SERIAL[@]}"} shell "ls $REMOTE" >/dev/null 2>&1; then
    echo "no journal on the device for $PACKAGE ($REMOTE): nothing was recorded, or another package / device" >&2
    exit 0
  fi
  "$ADB" ${SERIAL[@]+"${SERIAL[@]}"} pull "$REMOTE" "$WORK/pulled" >/dev/null
  JOURNAL="$WORK/pulled"
fi

ENTRIES=()
while IFS= read -r f; do ENTRIES+=("$f"); done < <(find "$JOURNAL" -maxdepth 1 -name '*.txt' | sort -r)
if [ "${#ENTRIES[@]}" -eq 0 ]; then
  echo "the journal is empty"
  exit 0
fi
echo "${#ENTRIES[@]} entries, newest first"

# The mapping of an id, unpacked once per run; empty when it is not archived here.
mapping_of() {
  local id="$1" gz="$MAPPINGS/$1/mapping.txt.gz" out="$WORK/maps/$1.txt"
  [ -f "$gz" ] || return 0
  if [ ! -f "$out" ]; then
    mkdir -p "$WORK/maps"
    gunzip -c "$gz" >"$out"
  fi
  echo "$out"
}

for entry in "${ENTRIES[@]}"; do
  echo
  echo "=== $(basename "$entry")"
  id="$(sed -n 's/^mapping: //p' "$entry" | head -n 1)"
  if [ -z "$id" ] || [ "$id" = "none" ] || [ "${#RETRACE[@]}" -eq 0 ]; then
    cat "$entry"
    continue
  fi
  map="$(mapping_of "$id")"
  if [ -z "$map" ]; then
    echo "warning: mapping $id is not archived in $MAPPINGS (built on another machine, or pruned): the stack stays minified" >&2
    cat "$entry"
    continue
  fi
  # The header ("os: Android 15 …") is printed as it is: retrace would read "os" as an obfuscated exception class.
  sed '/^$/q' "$entry"
  sed '1,/^$/d' "$entry" >"$WORK/stack.txt"
  "${RETRACE[@]}" "$map" "$WORK/stack.txt"
done
