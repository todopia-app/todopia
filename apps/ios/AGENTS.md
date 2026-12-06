# apps/ios — the native iOS client

The iOS app of todopia: the same local-first planner as the web and Android, with home-screen widgets (a calendar
widget, an agenda, quick add) and capture from the lock screen, Control Center, Siri and the Action button.
Spec: [docs/specs/2026-11-27-ios-design.md](../../docs/specs/2026-11-27-ios-design.md); decisions:
[ADR 0047](../../docs/adr/0047-ios-client.md); plan: [docs/plans/2026-11-27-ios.md](../../docs/plans/2026-11-27-ios.md).
The Android client (`apps/android`) is the reference implementation: the iOS modules port its pure-Kotlin modules
file by file, test by test.

**Quality bar (owner):** maximum performance (120 Hz, fast cold start; measure against the spec's §11.1 budgets),
maximum stability (never lose unsent edits or captures, no crash from synced data) and every change covered by tests
that fail without it — see the root `AGENTS.md`, "Product quality bar". Before a merge: `make check-ios` (on power).

**Before the next release (billing, ADR 0064):** iOS is still on protocol 8, so the server answers an account without
access with `UpgradeRequired`. Port from Android first: the `entitlement` kind (`ENTITY_KIND_ENTITLEMENT`), the access
signal and the read-only state, the hold path (a `PAYMENT_REQUIRED` verdict is held in the outbox, never rolled back,
and resent once access returns) and protocol version 9.

## Toolchain

- Xcode 27.2 (Swift 6.4, iOS 27.2 SDK and simulator). `xcode-select` may still point at the Command Line Tools:
  every command sets `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` (the scripts do).
- Deployment target **iOS 17.0** (ADR 0047: Observation, interactive widgets); iOS 18 / 26 APIs behind
  `if #available`. Swift 6 language mode, strict concurrency, `ExistentialAny`.
- A build on a device reads `Config/Local.xcconfig` (gitignored): `TP_DEVELOPMENT_TEAM`, `TP_SERVER_URL` (the Mac's
  `<name>.local:8180`; the server then needs `TP_HTTP_ADDR=0.0.0.0:8180`) and, for a free Personal Team,
  `TP_APP_ENTITLEMENTS = Config/App-PersonalTeam.entitlements` (no Associated Domains). See `Config/Base.xcconfig`.
- One dependency: **swift-protobuf 1.41.0** (Apple), pinned exactly in `TodopiaKit/Package.swift` and
  `Tools/Package.swift` (bump both together). Nothing else: no DI framework, no SQLite wrapper, no image library,
  no networking library, no snapshot-testing library.

## Layout

```
apps/ios/
  TodopiaKit/    Swift package, Foundation only, macOS + iOS: TPCore TPProto TPShared TPSync TPAuth TPModel TPCommands
  TodopiaUI/     Swift package, iOS only (UIKit, SwiftUI, WidgetKit): TPDesign TPPlatform TPComponents, the features, TPAppShell
  App/           the app target's few files (the @main entry, Info.plist, entitlements, assets: the app icons)
  Widgets/       the widget extension's few files (the WidgetBundle, assets: the `todopia.add` symbol of the lock screen)
  Todopia.xcodeproj   two targets (Todopia, TodopiaWidgets) and the UI tests; folders are synchronized groups
  Tools/         pinned build tools (protoc-gen-swift)
```

## Commands (from the repository root)

```bash
make gen-ios          # protoc-gen-swift from apps/ios/Tools, then buf generate → TodopiaKit/Sources/TPProto/Generated
make check-ios        # the iOS gate (not part of make check): layering, TodopiaKit swift test, TodopiaUI tests on the
                      # simulator, the app and widget build, the UI smoke tests
cd apps/ios/TodopiaKit && swift test --filter TPSyncTests     # one pure module's tests (the loop, seconds)
```

For one UI module: `cd apps/ios/TodopiaUI && xcodebuild test -scheme TodopiaUI-Package -destination
'platform=iOS Simulator,name=iPhone 17' -only-testing:TPCalendarTests -derivedDataPath ../build/ui-dd -quiet`.

**App icons** (docs/specs/2026-11-29-app-icons-design.md): `App/Assets.xcassets/AppIcon.appiconset` is the primary
(`plastic-default`, one 1024 px image: the App Store's too); the 28 alternates `AppIcon-<name>.appiconset` carry the
sizes the Home Screen uses (60 pt @2x / @3x, 76 pt @2x, 83.5 pt @2x), not a 1024 px image: a single-size alternate keeps
its 1024 px master in `Assets.car` for every device (about 1.3 MB each, ~36 MB thinned for 28). Measured 2026-11-29
(the thinned `Assets.car` of an @3x iPhone): 0.6 MB before the feature, 2.75 MB with it (JPEG previews). `AppIconPreviews/` holds the
56 pt copies (@2x / @3x, JPEG) Settings shows. `AppIconsTests` (TPModelTests) checks every name has its set and its
preview. `scripts/app-icons/generate.py` writes this layout. The download budget is 10.5 MB (ADR 0050).

## Layering

```
7 TPAppShell                  composition root: the object graph, navigation, scene phases, deep links
6 TPCalendar TPTasks TPEditor TPSearchUI TPAccount TPCapture TPReminders TPWidgets TPWidgetsUI
5 TPComponents                shared composite UI (task row, schedule chip, sheets)
4 TPCommands                  registry, runner, undo / redo (pure)
3 TPModel                     domain rules, schedule, recurrence, repeat, reminders, calendar layout, sidebar, search (pure)
2 TPSync TPAuth TPDesign TPPlatform
1 TPCore TPProto TPShared
```

A target depends only on targets of lower layers; features never depend on each other (they meet in TPAppShell);
`scripts/ios-layering.py` checks both manifests (and every target's `import`s) against this table. The widget extension links only
TPWidgetsUI (and its TPShared, TPDesign, TPCore): it never loads the store, the sync engine or the model.

## Invariants

1. **The store is main-actor confined.** The sync engine (`TPSync.Engine`) is `@MainActor`; hydrate, persistence,
   network decoding and search indexing run off the main actor and hand results back (root invariant 1: the UI never
   waits on the network or the disk).
2. **Every data change is a command's mutations** through `TPCommands.Runner` → `Engine.mutate` (root invariants 2–4).
   No feature writes the store or calls a sync endpoint.
3. **Pure modules stay pure.** TodopiaKit imports Foundation (and SwiftProtobuf, CryptoKit, SQLite3) only; it reads no
   wall clock and no default zone directly — a `Clock` and a `TimeZone` are injected.
4. **Ports are faithful.** A Swift file that ports a Kotlin (or web / server) file names it in its first line
   (`// Port of apps/android/model/src/main/kotlin/com/todopia/model/recurrence/Rule.kt`). The shared corpora under
   `proto/testdata/` bind every implementation; tests read them from the repository (`RepoRoot`), never a copy. A
   rule that changes on the web, the server or Android changes here in the same change.
5. **Gestures write the store once, on the drop**; a dragged card moves by its layer's transform only, and zoom
   changes one scale (root invariant 12).
6. **The capture surfaces never read user data** (they show over the lock screen and run in extensions): they append
   to the App Group capture queue (`TPShared.CaptureQueue`) and the app drains it into `task.create` commands.
7. **A failure is caught at a seam only** (Android's reliability spec §B, ported): a feature's background job, a
   command's computation, a loader report through `TPCore.Faults` and degrade; everything else that throws is a bug.
   No `try?` that hides a failure the user would notice.

## Conventions

- The name under the icon is **Todopia** (`INFOPLIST_KEY_CFBundleDisplayName` in `Config/App.xcconfig` and
  `Config/Widgets.xcconfig`), capitalised although the brand is todopia everywhere else; Android shows the same (ADR
  0041 amendment).
- Swift Testing (`import Testing`, `@Test`, `#expect`) for unit tests; XCTest only for UI tests (XCUITest) and
  `measure` performance tests. Tests assert behaviour and structure, never a design value (root `AGENTS.md`, "Tests that
  survive design changes").
- Time: instants are `Date`; civil dates are epoch days (`Int`, days since 1970-01-01) as the Kotlin and web code;
  minutes of the day are `Int`; zones are `TimeZone` resolved through `TPCore.Zones` (cached, the server's grammar).
  "compatible" disambiguation (Temporal's) for wall times: `TPCore.atWallTime`.
- Validation of input from outside (the wire, the user) `throws`; a broken programmer contract is a `precondition`.
- Value types for domain data (`Sendable` by construction); classes only for identity (the engine, the runner, view
  models). No singletons except the process-wide id generator and fault reporter, as on Android.
- Wire types are used through their short names (`PbTask`, `PbMutation`, … in `TPProto/Names.swift`).
