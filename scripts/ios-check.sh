#!/usr/bin/env bash
# The iOS gate (make check-ios, ADR 0047): layering, the pure modules on the Mac host, the iOS modules on the simulator,
# the app + widget extension build, the UI smoke tests. Warnings are errors everywhere (the manifests' treatAllWarnings,
# the xcconfigs' SWIFT_TREAT_WARNINGS_AS_ERRORS). Not part of `make check` (the battery).
# Usage: scripts/ios-check.sh [--no-ui]   (--no-ui skips the XCUITest smoke run)
set -euo pipefail
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
cd "$(dirname "$0")/.."
ROOT="$PWD"
DEST="${TP_IOS_DESTINATION:-platform=iOS Simulator,name=iPhone 17}"
DERIVED="$ROOT/apps/ios/build/check-dd"
run_ui=1
if [[ "${1:-}" == "--no-ui" ]]; then run_ui=0; fi

step() { printf '\n== %s\n' "$*"; }

step "layering"
python3 scripts/ios-layering.py

step "TodopiaKit: swift test (host)"
(cd apps/ios/TodopiaKit && swift build --build-tests --explicit-target-dependency-import-check error \
  && swift test --skip-build)

step "TodopiaKit: tests on the simulator (iOS's tzdata, locales and App Group files)"
(cd apps/ios/TodopiaKit && xcodebuild test -scheme TodopiaKit-Package -destination "$DEST" \
  -derivedDataPath "$DERIVED/kit" -quiet)

step "TodopiaUI: tests on the simulator"
(cd apps/ios/TodopiaUI && xcodebuild test -scheme TodopiaUI-Package -destination "$DEST" \
  -derivedDataPath "$DERIVED/ui" -quiet)

step "app + widgets: build (Release, simulator)"
(cd apps/ios && xcodebuild -project Todopia.xcodeproj -scheme Todopia -configuration Release -destination "$DEST" \
  -derivedDataPath "$DERIVED/app" -quiet build)

step "widgets: no bundled theme font (the system's renderer cannot draw a font the extension made from data)"
if grep -rn "ThemeFonts\." apps/ios/TodopiaUI/Sources/TPWidgetsUI --include='*.swift'; then
  echo "TPWidgetsUI must draw with system fonts (WidgetStyle.font): a bundled theme font leaves the widget grey" >&2
  exit 1
fi

step "app + widgets: App Intents metadata (iOS 26 registers no intent of a bundle that includes a package)"
python3 -I scripts/ios-intents-metadata.py "$DERIVED/app/Build/Products/Release-iphonesimulator/Todopia.app"

if [[ $run_ui == 1 ]]; then
  step "UI smoke tests"
  (cd apps/ios && xcodebuild test -project Todopia.xcodeproj -scheme Todopia -destination "$DEST" \
    -derivedDataPath "$DERIVED/app-test" -quiet)
fi

step "ios check: ok"
