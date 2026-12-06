# iOS client — native app, home-screen widgets, quick capture

Requested by the owner on 2026-11-27 ("a native iOS app with maximum performance; scalable, easy to maintain code;
everything covered by tests, maximum stability and production quality — hundreds of thousands of people will use
it; the same features as the Android app, the calendar widget and quick add of a task from the home screen; iOS 16.7+
preferred, but if that hurts performance, the latest iOS"). The owner left for several hours and delegated every
decision ("делай все самостоятельно … обдумывай каждое решение и выбирай лучшее"). **[agent]** marks every call made
without the owner, with why and what it costs if wrong. Decisions: [ADR 0047](../adr/0047-ios-client.md).
**Status:** implemented on `ios/foundation` (worktree `../todopia-ios`), reviewed and fixed; awaiting the owner's check and
merge. Plan, rulings and as-built in [docs/plans/2026-11-27-ios.md](../plans/2026-11-27-ios.md).

## 1. Intent

The same local-first planner as the web and Android on the iPhone: **instant** (the UI never waits; 120 Hz), **light**
(small download, small memory, fast cold start), **stable** (the domain and sync code is pure Swift under host tests,
ported test-for-test from Android, which ported the web, bound to the server by the shared corpora), **in the app's
theme** everywhere, widgets included. Its own on iOS: **widgets** (a calendar grid, an agenda, quick add) and
**capture** from everywhere iOS allows (home and lock screen widgets, Control Center, the Action button, Siri and
Shortcuts, the icon's quick action).

## 2. Goals, non-goals, anti-goals

**Goals (v1)** — Android parity (its spec §2), adapted:

- Sign in with email + password (sign up with the 6-digit code, reset) and Google / GitHub / LinkedIn through
  `ASWebAuthenticationSession`; local-first sign out (ADR 0003); delete the account in the app (App Store rule 5.1.1).
- The sync protocol of Android (version 7): bootstrap, live deltas over the WebSocket, the outbox, per-entity rebase,
  offline edits that survive termination, HTTP fallback.
- **Calendar** — Day, 3 days, Week; timed cards, the all-day lane, the now line, the day progress ring, weekend
  highlight; horizontal paging by the span, vertical scroll, pinch zoom; long-press to lift and move, handles to
  resize, long-press an empty slot to draw a new task.
- **Tasks** — Inbox and nested coloured lists with their tasks, grouping List / Tag / Priority, Completed (N), subtasks
  to 10 levels, notes, won't do, backlog, trash (restore, delete forever, empty).
- **Task editor** — a compact sheet (checkbox | schedule | flag, title, description, subtasks, list, tags) with a
  large detent; the schedule panel (presets, month grid, time range, all-day, repeat, reminders); repeating tasks with
  "only this / all future / all unfinished".
- **Search** with `#tag`; **undo / redo** of every data command (shake and a snackbar after destructive ones).
- **Every theme** (15 ids) with colours, list palette, shapes; Single or Match system, synced in `user_settings`.
- **Reminders** fired locally (§10). **Widgets** (§8). **Capture** (§9).

**Non-goals (v1)**, each a seam: uploading attachments or recording voice (attachments show as chips); picking covers
(shown, not picked); multi-selection, duplicate by drag, the command palette (a hardware keyboard gets `c`, `⌘Z`,
`⌘F`); an iPad two-pane layout (the app runs on iPad as the phone layout); APNs push; the archive of closed tasks
older than 90 days (ADR 0014); the motto, cursor size, theme pointers (no pointer on a phone); theme completion moments and voices beyond the default (a later round); external calendars
(ADR 0045, their own plan for native clients).

**Anti-goals** — never wait on the network or the disk for user data; never write the store except through a
command; never show user data in a capture surface; no heavy framework where a few lines do; no divergence from the
web's semantics (sort keys, recurrence, reminders, trash) — the Swift port is bound by the same corpora and tests.

## 3. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Swift: SwiftUI screens, a UIKit calendar grid, WidgetKit; the Android pure modules ported to Swift packages** | Native performance and size; host-testable domain and sync; two ports to keep in step (the corpora bind them) | **chosen [agent]** |
| B | Kotlin Multiplatform: the Android `core/sync/model/commands` compiled for iOS, a Swift UI on top | One domain codebase; but a Kotlin/Native runtime and an Obj-C bridge in the hot paths (layout per frame, the store), larger binary, slower start, debugging across two languages, the iOS build depending on Gradle | rejected |
| C | A web view of the SPA, React Native or Flutter | One UI codebase; not native or instant, no native widgets or capture | rejected (the owner asked for native, maximum performance) |

Within A: the time grid is UIKit (a scroll view with recycled layer-backed cards: 120 Hz, pinch zoom of one scale,
long-press drags with edge paging), every other screen SwiftUI with `@Observable` view models **[agent]** — SwiftUI's
gesture/scroll interplay on iOS 17 cannot express the calendar's touch model well, and the rest gains SwiftUI's speed
of development.

## 4. Architecture

### 4.1 Modules and layering (`apps/ios/AGENTS.md`)

```
7 TPAppShell                composition root: object graph, navigation, scene phases, deep links, background tasks
6 TPCalendar TPTasks TPEditor TPSearchUI TPAccount TPCapture TPReminders TPWidgets TPWidgetsUI
5 TPComponents              task row, list row, schedule chip, sheets
4 TPCommands                registry, runner, undo / redo (pure)
3 TPModel                   domain rules, schedule, recurrence, repeat, reminders, calendar layout, sidebar, search (pure)
2 TPSync TPAuth TPDesign TPPlatform
1 TPCore TPProto TPShared
```

TodopiaKit (layers 1–4 except TPDesign / TPPlatform) is Foundation only and tests on the Mac host in seconds;
TodopiaUI is iOS. The app target is a `@main` that calls TPAppShell; the widget extension links TPWidgetsUI only
(TPShared, TPDesign, TPCore): never the store, the engine or the model.

### 4.2 Threading

The engine and the store are `@MainActor` (Swift 6 checks it). Commands run on the main actor and apply their
mutations synchronously (a dictionary update and a rebase of the touched entities). Off the main actor: hydrate (read
and decode SQLite, then swap the maps in), persistence (one writer, one transaction per 16 ms window, flushed when the
scene goes to the background inside a background task), socket I/O and decoding, the search index. SwiftUI reads
revisions through `@Observable` adapters, so a view recomputes when the kind it read changed and not otherwise;
selectors are memoised on revisions.

### 4.3 One edit

```
tap ✓ → command task.toggleDone (main) → mutations → Engine.mutate
      → visible store updated → revision++ → the row and the card update (same frame)
      → outbox + rows queued → writer → SQLite (next window)
      → transport sends Push → ack → Delta → confirmed row replaced, pending re-applied
      → widget snapshot and reminders recomputed (debounced 500 ms, off the frame)
```

## 5. Sync client

TPSync ports `apps/android/sync` (itself the web engine): confirmed and visible maps per kind, the outbox, rebase,
results, deltas, gaps, resets, batch RESTORE / PURGE overlays, the kind-set re-bootstrap, the monotonic id generator
floored to the restored outbox. The transport is Android's state machine and timers (Hello, HelloAck 10 s, Ping 25 s,
dead 60 s, push timeout 60 s, backoff, HTTP fallback after 3 failures, halts) on `URLSessionWebSocketTask`; protocol
7 (the server's minimum; external-calendar kinds are skipped as unknown, as on Android). iOS adds: pause the socket
when the scene has been in the background for 30 s with nothing pending (iOS suspends the app soon after anyway),
resume on foreground and when `NWPathMonitor` reports a path; pending mutations made in the background (capture,
widget actions, notification actions) are pushed inside a `beginBackgroundTask` window and by a `BGAppRefreshTask`.
Persistence is Android's SQLite schema (`entity`, `outbox`, `meta`, rows as Protobuf bytes) on the system SQLite3 C
API, WAL, in Application Support with `NSFileProtectionCompleteUntilFirstUserAuthentication` (readable by background
work after the first unlock), excluded from iCloud backups (the server is the authority).

## 6. Server changes

Additive, in the blocks that own ADR 0044: `/.well-known/apple-app-site-association` from `TP_IOS_APP_IDS`
(`TEAMID.bundle.id`, comma separated): `webcredentials` (what `ASWebAuthenticationSession`'s https callback needs) and
`applinks` for `/api/auth/oauth/native` (the static return page's link opens the app); 404 when unset; routed by Caddy
beside `assetlinks.json`. iOS OAuth: `ASWebAuthenticationSession` started at the native start URL with the app's PKCE
challenge; on iOS 17.4+ its callback is `.https(host: "todopia.app", path: "/api/auth/oauth/native")` in production;
in development the server's custom-scheme redirect with `callbackURLScheme`. The session delivers the callback only to
the app that started it, so the code cannot be caught by another app. No `proto/` change.

## 7. Domain port and UI

### 7.1 Domain

TPModel and TPCommands port `apps/android/model` and `apps/android/commands` file by file with their tests: sort keys
and drops, ids, schedule, task, backlog, note, subtasks, reminders, settings, list, tag, task-tag, trash, header order,
recurrence and repeat against `proto/testdata/recurrence/*`, attachment references against
`proto/testdata/attachments/refs.json`, reminder fires from the server's `planner/series/fire.go`, the calendar
layout, the sidebar rows, the search index; the command registry, the runner, inversion, coalescing, every command
with the web's ids. Time is `Date` + epoch days + `TimeZone` with Temporal's compatible disambiguation.

### 7.2 Navigation (phone)

A tab bar with **Calendar** (home) and **Tasks**, and a ＋ (new task: on the shown day in Calendar, in the shown list
in Tasks) — the platform's idiom for Android's bottom bar. Search from the top bar (and `⌘F`); Settings, Backlog and
Trash from the Tasks screen's menu. The editor is a sheet with a medium and a large detent. Deep links
(`todopia://task/<id>`, `todopia://capture`, `todopia://day/<yyyy-mm-dd>`) route widgets, notifications and intents.

### 7.3 Calendar

Android's geometry (gutter 56 pt, 1 pt per minute by default, pinch 0.25–4 kept per device, all-day lanes of 28 pt),
the cascade of overlapping cards, header bars, the now line, the day progress ring, weekend highlight, the short-card
rules. The touch model of Android: tap a card → editor; its checkbox → complete; long-press → lift (haptic) → drag in
15-minute steps across days with edge paging; handles to resize; long-press an empty slot → a draft that the same
drag extends, release opens the editor; tap an empty all-day cell → an all-day draft. One command per drop.

Hide the night (spec 2026-11-30, ADR 0056; plan `docs/plans/2026-11-30-hide-night-ios.md`): the grid places by TPModel's
`TimeAxis` (the shared corpus `proto/testdata/time-axis`); a collapsed night is a 24 pt strip per piece (count chips, a
moon in the gutter that opens it), the open night has two gutter handles (quarter hours, one `calendar.nightHours` per
release) and the collapse ⌃; a drag opens it only by resting 600 ms on a strip (a fill grows) and collapses it at its
end; proposals never land wholly hidden; "Show in calendar" reveals a hidden task. Off is today's grid. The gutter stays
48 pt (no reflow on a toggle): the open night's handles start at its left edge and, with the ⌃, overflow right over the
wash, winning their touches there. Widgets keep the full day.

### 7.4 Design system

TPDesign holds every theme as data (colours, eight list hues, shapes, card edge and shadow, won't-do opacity), the
type scale scaled by Dynamic Type, motion ≤ 200 ms on the emphasis curve (Reduce Motion honoured), the Feather icons
as paths, the checkbox / ring / chip / snackbar primitives. Theme fonts are the web's own families from the web's own
woff2 files, bundled in TPDesign (latin and cyrillic, 40 files, 1.2 MB), the cyrillic face as the latin face's cascade,
the latin files registered for the process **[owner, 2026-11-28; ADR 0048]** — replacing the agent decision to map them
to SF Pro / New York / SF Rounded. Espresso is Source Serif 4 on every client since 2026-11-28 (Core Text ignored the
cascade of PT Serif, a system-known family, and drew its Cyrillic in Times New Roman; ADR 0048).

## 8. Widgets (WidgetKit, SwiftUI)

| Widget | Families | Content |
|---|---|---|
| **Calendar** | systemMedium, systemLarge, systemExtraLarge (iPad) | The app's time grid from the hour before now: Auto (by width) or 1–7 day columns, cards with the cascade, all-day lanes with "+N", the now line; ‹ › Today and the day count are buttons (App Intents) that page the widget in place; a card opens the task in the app (the sheet over the home screen of Android is not possible on iOS) |
| **Agenda** | systemSmall, systemMedium, systemLarge | One day or 2–7 days: header with weekday, date and the progress ring, all-day then timed items, done items faded; a checkbox completes a task in place (iOS 17 interactive widget) |
| **Quick add** | systemSmall, accessoryCircular, accessoryRectangular, accessoryInline | A ＋ / "Add a task…" that opens the capture screen; on the lock screen as an accessory |
| **New task control** (iOS 18) | Control Center, lock screen, Action button | Opens the capture screen |

Data: the app writes `widgets.snapshot` (the next 14 days, laid out by the model, the theme's colours, the user's
settings) into the App Group container after a data change (debounced 500 ms), at local midnight and on significant
time changes, then `WidgetCenter.reloadTimelines`. A timeline has an entry per hour and at midnight so the now line and
"from the hour before now" stay right without the app. A checkbox or paging intent rewrites the snapshot in place
(optimistic) and appends to the App Group action queue; the app drains the queue into commands on activation and in
background refresh. Widgets follow the shown theme (or a per-widget theme in the configuration intent), and the
system's tinted / clear rendering modes.

## 9. Capture

Entry points, all ending in the capture queue (§ADR 0047.9): the Quick add widget (home and lock screen), the New task
control (iOS 18: Control Center, lock screen, Action button), the app icon's quick action "New task", Siri and
Shortcuts ("Add a task in todopia" with a title parameter: adds without opening the app, works from the lock screen),
and `todopia://capture`. The **capture screen** is the app launched into a minimal SwiftUI view with the keyboard up
in its first frame, before the store hydrates (it never reads user data): Return saves and closes, ＋ saves and clears
for the next one. Saving appends one JSON line (a fresh task id, the title, the capture time) with an `fsync` and
returns; the app drains the queue into `task.create` commands in Inbox, idempotently by the task id. iOS does not let a
third-party app show a text field over the lock screen; the Siri / Shortcuts intent is the path that works without
unlocking **[agent]**.

## 10. Reminders (local notifications)

Fires computed with the server's semantics (Android's `ReminderFires` port): eligible only for a live `todo` task with
a schedule; timed = occurrence start − `before_min`; all-day = start date − `days_before` at `minute` in the user's
zone; occurrences of a due-mode series beyond the current one; a fire more than an hour late is not delivered. iOS
keeps at most 64 pending requests per app: the earliest 60 are scheduled (identifier = task id + fire instant),
replanned after a data change (debounced), on foreground, on a time-zone change and in background refresh. The
notification: the title and when, the list as the subtitle, actions **Complete** and **Snooze 10 min** (handled in the
app process, launched in the background), a tap opens the task. The user's zone is the device zone, written to
`user_settings.timezone` when reminders are on and it differs (ADR 0018).

## 11. Quality

### 11.1 Budgets (release build, iPhone 17 simulator and the oldest supported device class when available)

| Budget | Target |
|---|---|
| Download size (App Store thinning, arm64) | ≤ 10.5 MB (8 MB until ADR 0050: the per-theme app icons) |
| Cold start to the calendar with data | ≤ 400 ms (simulator), ≤ 600 ms on an iPhone XS-class device |
| Warm start | ≤ 150 ms |
| Capture: widget tap → keyboard | ≤ 300 ms warm |
| Scrolling / dragging the week with 500 tasks | no dropped frame at 120 Hz on a ProMotion device; p95 ≤ 8 ms |
| Hydrate 10 000 tasks | ≤ 250 ms |
| Memory with 10 000 tasks | ≤ 80 MB resident; the widget extension ≤ 20 MB |
| Search, 10 000 tasks | < 10 ms |

### 11.2 Tests

- **Host (`swift test`, seconds):** every ported function with the Kotlin's cases; the corpora; the engine against an
  in-process fake server and the convergence property test; the transport on a virtual clock; persistence on real
  SQLite; the commands and their inverses; the capture and action queues.
- **Simulator (`xcodebuild test`):** design tokens, the calendar's geometry, reuse and gestures as pure math, view
  models, widget snapshot building and widget views' content, the notification plan.
- **UI smoke (XCUITest, the app against a fixture store):** launch → calendar, create on the calendar, open the
  editor, complete, capture from `todopia://capture`, the Tasks screen.
- **Against the real server:** `make test-ios-sync` (env-gated, as `make test-android-sync`).
- **Gate:** `make check-ios` = layering, warnings as errors, host tests, simulator tests, the app and widget build,
  the UI smoke tests. Not part of `make check` (the battery).

## 12. Release

Bundle id `com.todopia.app` **[agent]** (Android's code namespace; its Play id is `app.todopia`), App Group `group.com.todopia.app`, the widget
extension `com.todopia.app.widgets`, URL scheme `todopia`; the server URL `https://todopia.app` in release and
`http://127.0.0.1:8180` (the host's dev server, which the simulator reaches) in debug. Privacy manifest
(`PrivacyInfo.xcprivacy`: no tracking, required-reason APIs declared). Signing, the Team ID, App Store Connect and
TestFlight are the owner's (an Apple Developer account); the project builds for the simulator without them.

## 13. Definition of done

- [ ] Every goal of §2 works on the simulator against the local server, offline and online.
- [ ] `make check-ios` green; `make test-ios-sync` green; the UI smoke tests green.
- [ ] The budgets of §11.1 measured and recorded in the plan's As-built.
- [ ] `apps/ios/AGENTS.md` and every module's `AGENTS.md`; root `AGENTS.md`, HANDOFF and this spec's status updated.
- [ ] Server: the touched Go packages' tests green; no `proto/` change.
