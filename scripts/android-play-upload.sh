#!/usr/bin/env bash
# Uploads the Android release bundle to a Google Play testing track (make play-upload TRACK=…; apps/android/AGENTS.md,
# "Publishing to Google Play"): prints what it will publish, checks the service account key and the upload key, runs
# the release gates, then `:app:publishReleaseBundle` (Gradle Play Publisher) — the signed bundle of this checkout, the
# release notes of apps/android/app/src/main/play/release-notes/, status `completed` on the track.
#
#   scripts/android-play-upload.sh TRACK        TRACK: internal | alpha (the closed test) | beta | a custom testing track
#
# DRY_RUN=1   print the plan and check the keys and the tree, then stop: nothing is built, run or uploaded.
# SKIP_GATES=1  skip the gates (only when they already passed on this very commit; said loudly in the output).
# Keys: the service account JSON key is apps/android/play-service-account.json or the file TP_PLAY_SERVICE_ACCOUNT names;
# the upload key is apps/android/keystore.properties or TP_ANDROID_STORE_FILE (app/build.gradle.kts). Both gitignored.
# Production is refused: it stays a Play Console step, and the service account has no production rights.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID="$ROOT/apps/android"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME

fail() {
	echo "play-upload: $*" >&2
	exit 1
}

TRACK="${1:-}"
[ -n "$TRACK" ] || fail "no track: make play-upload TRACK=alpha (internal | alpha | beta | a custom testing track)"
case "$TRACK" in
production) fail "production is a Play Console step (the service account has no production rights)" ;;
*[!a-zA-Z0-9_:-]*) fail "track \"$TRACK\" is not a track name" ;;
esac

prop() { sed -nE "s/^$1=(.*)$/\1/p" "$ANDROID/gradle.properties" | tail -1; }
VERSION_CODE="$(prop 'tp\.versionCode')"
VERSION_NAME="$(prop 'tp\.versionName')"
[ -n "$VERSION_CODE" ] && [ -n "$VERSION_NAME" ] || fail "no tp.versionCode / tp.versionName in apps/android/gradle.properties"
APP_ID="$(sed -nE 's/^ *applicationId = "([^"]+)".*/\1/p' "$ANDROID/app/build.gradle.kts" | head -1)"

NOTES_DIR="$ANDROID/app/src/main/play/release-notes"
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"

echo "Google Play upload — the plan"
echo "  app:          ${APP_ID:-?}"
echo "  version:      $VERSION_NAME (versionCode $VERSION_CODE)"
echo "  track:        $TRACK, release status completed"
echo "  commit:       $COMMIT"
echo "  bundle:       :app:publishReleaseBundle (the signed release AAB, R8)"
for f in "$NOTES_DIR"/*/; do
	[ -d "$f" ] || continue
	lang="$(basename "$f")"
	notes="$f$TRACK.txt"
	[ -f "$notes" ] || notes="${f}default.txt"
	if [ -f "$notes" ]; then
		echo "  notes $lang:  (${notes#"$ANDROID"/})"
		sed 's/^/      /' "$notes"
	fi
done
[ -d "$NOTES_DIR" ] || echo "  notes:        none (Play copies the previous release's)"

problems=()
KEY="${TP_PLAY_SERVICE_ACCOUNT:-$ANDROID/play-service-account.json}"
if [ ! -r "$KEY" ]; then
	problems+=("no service account key at $KEY (apps/android/play-service-account.json or TP_PLAY_SERVICE_ACCOUNT; the one-time setup: apps/android/AGENTS.md, \"Publishing to Google Play\")")
else
	echo "  service acct: $(sed -nE 's/.*"client_email" *: *"([^"]+)".*/\1/p' "$KEY" | head -1) (${KEY/#$HOME/~})"
fi
if [ ! -f "$ANDROID/keystore.properties" ] && [ -z "${TP_ANDROID_STORE_FILE:-}" ]; then
	problems+=("no upload key: apps/android/keystore.properties or TP_ANDROID_STORE_FILE (an unsigned bundle is refused by Play)")
fi
if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
	problems+=("the tree has uncommitted changes: commit the version bump and the release notes first")
fi
if [ "${#problems[@]}" -gt 0 ]; then
	printf 'play-upload: %s\n' "${problems[@]}" >&2
	exit 1
fi

if [ "${DRY_RUN:-}" = "1" ]; then
	echo "DRY_RUN=1: the keys and the tree are ready; nothing built or uploaded."
	exit 0
fi

if [ "${SKIP_GATES:-}" = "1" ]; then
	echo "!! SKIP_GATES=1: the release gates are NOT run (they must have passed on $COMMIT)"
else
	for gate in check-android test-android-sync android-smoke bench-android; do
		echo "== gate: make $gate"
		make -C "$ROOT" "$gate" || fail "the gate make $gate failed: nothing uploaded"
	done
	# bench-android regenerates the committed baseline profile: what ships must be what is committed.
	if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
		git -C "$ROOT" status --short >&2
		fail "the gates changed files (above): commit them, then rerun with SKIP_GATES=1; nothing uploaded"
	fi
fi

echo "== upload: $VERSION_NAME ($VERSION_CODE) to $TRACK"
cd "$ANDROID"
./gradlew :app:publishReleaseBundle --track "$TRACK" --release-status completed
echo "play-upload: $VERSION_NAME ($VERSION_CODE) is on the $TRACK track (Play Console → Testing to check its review)"
