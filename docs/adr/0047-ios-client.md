# ADR 0047 — The iOS client: Swift packages ported from the Android modules, UIKit calendar, WidgetKit

- **Status:** Accepted by the agent, 2026-11-27 (the owner delegated every decision for the afternoon: "делай все
  самостоятельно … обдумывай каждое решение и выбирай лучшее"); for the owner to confirm. Fills the
  [foundation design](../specs/2026-11-11-foundation-design.md) §4 / §14 native-client seams for iOS, as
  [ADR 0043](0043-android-client.md) did for Android.
- **Context:** [iOS spec](../specs/2026-11-27-ios-design.md).

## Context

The owner asked for a native iOS app with the Android app's features, a calendar widget and quick add from the home
screen, maximum performance, maximum stability, everything tested, production quality for hundreds of thousands of
users; iOS 16.7+ preferred, newer if 16.7 costs performance.

## Decision

1. **Minimum iOS 17.0.** iOS 17 runs on exactly the iPhones iOS 18 does (XS / XR and newer); iOS 16 adds only the
   iPhone 8 / X. iOS 17 brings the Observation framework (SwiftUI invalidates per property read — the biggest
   SwiftUI performance lever) and interactive widgets (a checkbox and paging on the home screen run an App Intent).
   Supporting 16 would mean `ObservableObject` (coarse invalidation) or a back-port and non-interactive widgets.
   iOS 18 / 26 features (Control Center controls, …) are used behind `if #available`. OAuth's https callback needs
   iOS 17.4 (`ASWebAuthenticationSession.Callback.https`); 17.0–17.3 sign in with email (§6 of the spec).
2. **Location and build.** `apps/ios/` holds two Swift packages and a thin Xcode project:
   `TodopiaKit` (Foundation only, builds and tests on the Mac host with `swift test`: TPCore, TPProto, TPShared, TPSync,
   TPAuth, TPModel, TPCommands) and `TodopiaUI` (iOS: TPDesign, TPPlatform, TPComponents, the features, TPAppShell),
   and `Todopia.xcodeproj` with the app and the widget extension, whose folders are synchronized groups (the project
   file lists no source file, so it does not conflict). The layering mirrors Android's and is enforced twice: by the
   package manifests (a target imports only what it declares) and by `scripts/ios-layering.sh` against the table in
   `apps/ios/AGENTS.md`.
3. **A port of the Android pure modules, file by file.** The Kotlin `core`, `sync`, `auth`, `model` and `commands`
   modules are themselves faithful ports of the web with its tests; the Swift modules port the Kotlin with the same
   tests and the shared corpora under `proto/testdata/` (read from the repository, never copied). Not Kotlin
   Multiplatform: it would put a Kotlin/Native runtime and an Objective-C bridge into the hot paths (the calendar
   layout, the store) and make the iOS code depend on the Android build; a Swift port keeps the iOS app native,
   small and debuggable, at the cost of keeping two ports in step (the corpora and the port headers bind them).
4. **The engine is main-actor confined** (Swift 6 strict concurrency): the store is read and written synchronously
   on the main actor like the web's and Android's; hydrate, persistence, socket I/O, decoding and search run off it.
5. **swift-protobuf, generated and committed.** `proto/buf.gen.swift.yaml` with `protoc-gen-swift` built from the
   pinned `apps/ios/Tools` package writes `TPProto/Generated` (`make gen-ios`); generated code is committed like the Go
   and TypeScript code and never edited. It is the only third-party dependency.
6. **UIKit for the calendar grid, SwiftUI elsewhere.** The time grid, its cards and its gestures are UIKit (a scroll
   view, recycled layer-backed cards, gesture recognizers): 120 Hz scrolling, pinch zoom of one scale, long-press
   drags with edge paging. Every other screen is SwiftUI with `@Observable` view models. No Material-like kit: the
   design system is the web's themes as Swift data (TPDesign).
7. **SQLite through the system `SQLite3` C API**, rows stored as their Protobuf bytes (Android's schema). No GRDB,
   no Core Data, no SwiftData: the store is in memory and the database is its journal.
8. **Widgets read a snapshot, never the store.** The app writes a compact snapshot of the coming days (laid out by
   the model) into the App Group container and reloads the timelines; the widget extension (≈30 MB memory limit)
   decodes only that. Interactive actions (complete, page the days) are App Intents that update the snapshot
   optimistically and append to an App Group action queue that the app drains into commands, as capture does.
9. **Capture writes a queue.** Quick add from the home-screen and lock-screen widgets, Control Center (iOS 18), the
   Action button, Siri / Shortcuts and the app icon's quick action all end in the same place: a line appended to
   the App Group capture queue (fsync), drained by the app into `task.create` commands in Inbox, idempotently by the
   task id (Android's capture queue, ported). An App Intent with a title parameter adds a task without opening the
   app.
10. **Reminders are local notifications** (`UNUserNotificationCenter`): the device computes fires with the server's
    semantics (Android's port of `planner/series`) and schedules the earliest 60 (iOS keeps 64 pending per app),
    replanned after data changes, on foreground and on background refresh. No APNs in v1.
11. **No frameworks where a page of code does:** no DI framework, no navigation library, no image library, no
    networking library, no snapshot-testing library.

## Consequences

- `make check-ios` is the iOS gate (not part of `make check`, like `make check-android`).
- A rule that changes on the web, the server or Android changes in the Swift port in the same change; the Swift files
  name their Kotlin source in their first line.
- The server serves `/.well-known/apple-app-site-association` from `TP_IOS_APP_IDS` (ADR 0044's native OAuth
  handoff, the twin of `assetlinks.json`); production native OAuth on iOS needs the Team ID in that value and the
  app's associated domains.
- Theme fonts map to the system designs (SF Pro, New York, SF Rounded) until a later round downloads the families.
  *Superseded by [ADR 0048](0048-ios-bundled-theme-fonts.md): the web's own font files are bundled.*
