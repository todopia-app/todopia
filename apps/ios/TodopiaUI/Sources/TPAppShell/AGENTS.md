# TPAppShell

- **What:** The composition root: the object graph, the signed-in session (engine, SQLite journal, transport), the
  launch path, scene phases and background work, the theme, navigation, deep links and the quick action. The port of
  `apps/android/app/src/main/kotlin/com/todopia/app/wiring/` (`AppGraph`, `PlannerSession`, `PreparedStore`,
  `SyncPushJob`, `ThemeState`, `DeepLinks`, `Tracing`) and `shell/` (`MainShell`, `ShellNavigation`, `CalendarHost`,
  `TasksHost`, `EditorHost`, `Overlays`): where the features meet.
- **Layer:** 7 (apps/ios/AGENTS.md).
- **May import:** everything.
- **Must not import:** nothing imports it but the app target (`App/TodopiaApp.swift`: `AppDelegate`, `AppRoot`,
  `scenePhaseChanged`).

## The graph

```
AppDelegate ── AppShell(environment: .live())            ShellSceneDelegate (static weak shell)
                 ├ ShellEnvironment   adapters: Keychain, URLSession, SQLite files (DatabaseLocations), NWPathMonitor,
                 │                    UIKit assertions, BGTaskScheduler, WidgetCenter — fakes in tests
                 ├ AccountController  (TPAccount) onStateChange → open / halt / close the session; wipeLocalData → shell
                 ├ ThemeState         synced choice + system appearance → ThemeID; UserDefaults mirror; UIKit windows
                 ├ AppIconApplier     settings row → appIconName → AppIconPlan → AlternateIcons (nil in tests, fixture)
                 ├ ShellRouter        tab, capture, search, pending link, the calendar's view state (UserDefaults), the
                 │                    night's open state (`calendarNightOpen`, never kept) and the last reveal
                 ├ drains             [CaptureQueueDrain(sink: CommandCaptureSink), ActionQueueDrain]
                 ├ GroupWatcher       the App Group directory while active (another process appended) → drains
                 ├ NotificationRelay  UNUserNotificationCenter's delegate (set by AppDelegate before launch ends)
                 └ session: PlannerSession?   one signed-in account
                      ├ Engine (TPSync) over DeferredPersistence → PreparedStore | SqlitePersistence(db/<user>/todopia.sqlite)
                      ├ SessionNetwork (one URLSessionNetwork per session, released on close)
                      ├ planner: PlannerContext (TPComponents) — StorePlannerReader + Runner (sink engine.mutate)
                      ├ commands: CommandHost (TPComponents) — snackbar, notices, undo / redo; mounted by MainShell
                      ├ reminders: Reminders (TPReminders) + reminderHost: ShellReminderHost; the relay forwards to it
                      ├ StoreRevisions (TPComponents), status / pending / isHydrated (observable), hasData
                      ├ screens: SessionScreens  TasksModel (TPTasks), SearchModel (TPSearchUI: one index per session),
                      │                          CalendarFeature + CalendarHost (TPCalendar), ReminderSettings, covers
                      └ widgets: SessionWidgets  WidgetSnapshotWriter (TPWidgets) fed by the store, midnight, time changes
```

## Launch path (cold, signed in)

1. `didFinishLaunching`: `UNUserNotificationCenter.current().delegate = shell.notificationRelay`, `registerRefresh()`
   (both before launch ends), `start()`, quick action, `CaptureLaunch.install`.
2. `start()` → a task: the reinstall rule off the main actor → `prepareStore()` (detached: Keychain read, the
   user's directory, `SqlitePersistence.load` begins) → `account.start()` (Keychain off main; `.signedIn` at once).
3. `.signedIn` → `openSession` on the main actor: the session object and the UI come up at once (the store is empty);
   `PlannerSession.open` → `Engine.hydrate()`: `DeferredPersistence` waits for the prepare to have offered, claims its
   read (or opens the file itself, never both: two connections creating the schema fail busy), rows are decoded and
   rebased off the main actor and swapped in → `isHydrated`, the theme from `settings`, `setForeground`, `start()`,
   the drains.
4. Signposts (`com.todopia.app` / `startup`): `tp.store.prepare`, `tp.account.start`, `tp.session.open`,
   `tp.session.hydrate`, event `tp.store.hydrated`; a log line gives the ms since the process started (`ProcessLaunch`)
   for the launch's session only. Measured (debug, simulator, `StartupMeasureTests`): 10 000 tasks, `start()` →
   hydrated ≈ 140 ms, the longest main-actor gap ≈ 2.5 ms.

## Queues, reminders, undo

- **Capture drain** (Android's `takeCaptured`): `task.create(title:, id:)` into Inbox, one undo step each (no notice);
  an entry whose id is in the store (trashed included) is taken without a command; nothing is taken before `hasData`
  (hydrated *and* bootstrapped once: a fresh sign-in's hydrated store has no Inbox yet). The capture time is not an
  argument (Kotlin passes none; the UUIDv7 id carries it). A command that refuses or fails takes the entry (a retry
  would fail the same way; the runner reports it).
- **Action drain** (Android's `PlannerSession.setDone`): `complete` / `reopen` → `task.toggleDone` only when the state
  differs; an occurrence completes only while it is still one of the open series' occurrences (the same command on a
  closed series would reopen it); a reopen of an occurrence does nothing (a closed occurrence is a copy with its own
  id); a gone task is dropped. Entries applied in this process are skipped by id on a redelivery. Then
  `rebuildWidgetSnapshot`.
- **When the queues drain:** activation, `ready`, `synced` (a fresh store's first bootstrap), the capture screen
  closing, the refresh task, and while active a change of the App Group directory (`GroupWatcher`, a kqueue vnode
  source, 250 ms debounce on the scheduler). A drain asked for while one runs runs once more. Why a directory watch,
  not a Darwin notification: it needs nothing of the appenders (widget extension, intents, the reminders' responder)
  and none can forget to post; our own drains' renames cause one empty drain and settle.
- **Durability before dequeuing:** both drains `await engine.flush()` (inside the drain's assertion) before the lines
  they took leave the queue, so a kill between the command and the SQLite write replays the batch instead of losing it.
- **The anchor** (`ActionEntry.anchor`, `YYYY-MM-DD`): a series that repeats after completion stays open when completed,
  so `setDone(anchor:)` runs only while the series' current schedule still starts on that day; a replayed entry or a stale
  notification cannot complete the next occurrence. The widget's anchor is the device-zone day, a notification's
  (`ReminderTarget.anchor`) the series' own day (floating date, or the start in the task's zone): either matches
  (`PlannerSession.startDays`). `completeTask` returns true only when `setDone` ran (else the responder queues the
  entry) and flushes the engine (≤ 2 s) first: a background launch may be suspended before the write window fires.
- **Reminders** per session: `Reminders(store: engine, center: env.reminderCenter(), actionQueue:, isReady: hasData
  (hydrated and bootstrapped once: a recreated empty database is not "no reminders"), timers: env.scheduler)`, `start()` at once, `replan()` on `ready` and in the refresh task, `askAtStart(defaults: env.defaults)` when the signed-in
  shell shows hydrated (the notification prompt once per install, only while never asked)
  (the module replans itself, debounced, on store changes). `NotificationRelay` holds a response that arrives before
  a session's reminders exist (≤ 20 s), forwards once attached, answers at once when signed out; `willPresent` without
  reminders shows the banner. Sign-out: `stop()` + `clear()` before the wipe (no session: `clearReminders` on the center).
- **Reminder zone** (`ReminderZone.sync`, Android's `syncReminderZone`): on `synced` and on `NSSystemTimeZoneDidChange`;
  writes `settings.timeZone` only when the settings row exists, its zone differs from the device's, this device has not
  already written this zone (`tp.reminders.zoneWritten`) and a live task has reminders. The key is set only after the
  command ran.
- **Undo surface:** `CommandHost` (TPComponents) per session; `MainShell` applies `.undoSurface(_, bottomInset:)` once,
  over the panes (the inset is the panes' bottom safe area: the tab bar and the home indicator, or the indicator alone in
  the wide layout; read by `ShellPanes`). Shake reaches it through
  `UIWindow.motionEnded` (`Shake.swift`, posting `ShakeGesture.notification`); `CommandHost` conforms to TPCalendar's
  `CalendarCommandRunner` here (`CommandHost+Calendar.swift`).

## Lifecycle (spec §5)

- **active:** cancel the background window, `setForeground(true)` (a paused link reconnects at once), reopen a session
  that could not open, `account.retryStart()`, start the App Group watch, drain the queues.
- **background:** stop the App Group watch, `setForeground(false)` arms the transport's 30 s pause (it closes once nothing is pending);
  `settleInBackground` flushes and, with something pending, waits ≤ 25 s for the acks, inside a
  `beginBackgroundTask` assertion (`sync.background`, cancelled on expiry); the next `BGAppRefreshTask` is asked for
  (≥ 15 min).
- **refresh task** (`com.todopia.app.refresh`): waits for the account's start, hydrates, drains, replans the
  reminders, `deliver` (acks or expiry), flushes, completes, asks for the next one. A background launch's session starts with the link in the
  background (paused when idle).
- **protected data available** (first unlock): reopen + `retryStart`.
- Every App Group queue and snapshot call runs off the main actor inside an assertion (`capture.peek`,
  `capture.drain`, `shell.wipe`): a suspended process holding a shared file lock is killed (`0xdead10cc`).

## Session rules

- **Sign-out / deletion / another user** → the account calls `wipeLocalData` (state still the old one): the prepared
  read is discarded, the session's reminders stopped and cleared (pending and delivered), its engine wiped, *every* database directory removed (`DatabaseLocations.removeAll`),
  the capture and action queues cleared, the widget snapshot deleted ("not found" is success; anything else throws, so
  the account marks the owner unknown), then `WidgetCenter.reloadAllTimelines()`.
- **Session lost** (engine `.sessionLost`, once per transition) → `account.onSessionLost(token:)` with the last token
  the engine's requests carried (`TokenTracker`); the account's `.sessionLost` halts the link, the data stays; the same
  user signing in again resumes the same session (new token read by the engine), another user wipes first.
- **Unreadable database** → `session.hydrate` fault. Only corruption (`SQLITE_CORRUPT` / `SQLITE_NOTADB`,
  `AppShell.isCorruption`, which reads TPSync's error text until TPSync exposes `isStoreCorruption(_:)`) with protected
  data available drops the file and bootstraps (once per user per process). Anything else (locked before the first
  unlock, disk full, I/O, busy) keeps the file, outbox included, and reopens it (`reopen`): on activation, on the first
  unlock, and once after `reopenDelayMs`. A session closed while it waited for the previous one opens nothing.
- The database is per user (`db/<user id>/todopia.sqlite`, a non-UUID id percent-encoded), protected
  `completeUntilFirstUserAuthentication`, excluded from backups (`Storage.prepare`).

## Theme

`ThemeState` reads the device mirror (`tp.theme`, `tp.theme_light`, `tp.theme_dark`) at init, so the first frame is
right; `update(from: engine.settings)` on hydrate and on every `userSettings` change (nil keeps the mirror). The system
appearance comes from the window scene's own traits (`registerForTraitChanges`), never from the root's environment
(`preferredColorScheme` would feed back). `AppRoot` applies `.dopeTheme`, `.preferredColorScheme`, `.tint`; windows get
`traitOverrides.themeID`, `overrideUserInterfaceStyle` and `tintColor` (`ThemeState.apply`). Reading a trait override
that was never set raises: ask `contains` first. At init and on every choice change `ThemeState` reads the fonts of the
choice's light and dark picks on a detached task (`ThemeFonts.prepare`, ADR 0048), so a themed first frame finds them
loaded instead of reading them on the main actor.

## App icon (`AppIconApplier.swift`, app icons spec 2026-11-29 §5)

The home-screen icon follows the synced `app_icon` style and the theme choice: on every settings change (the same
`settingsChanged` that feeds `ThemeState`) `appIconName(style:theme:themeLight:)` is the wanted icon; `AppIconPlan`
(TPModel) decides whether to ask, and `ShellEnvironment.alternateIcons` (`SystemAlternateIcons` in the app) asks.
Only while the app is active (`phaseChanged`), only when the wanted set differs from `alternateIconName` (iOS shows its
own "You have changed the icon" alert on every call, so nothing is asked when nothing changed), one request at a time
(a wish that arrives meanwhile follows it). A refusal is reported (`shell.appIcon`, `AppIconChangeFailed`) and asked
again on the next activation, never in a loop. No settings row (signed out, before the first bootstrap) leaves the
icon as it is; a sign-out does not reset it. `alternateIcons` is nil in tests and in the fixture (the alert would
cover the screen the UI tests read). The icon sets are App/Assets.xcassets (`AppIcon` = `plastic-default`, the
primary; `AppIcon-<name>` the 28 alternates, compiled by `ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS` in
`Config/App.xcconfig`).

## Navigation and routes

- `AppRoot`: the capture screen (TPCapture `CaptureView` over `shell.captureModel`, identifier `capture`) instead of
  everything; else `.loading` → the theme's background, `.signedOut` / `.sessionLost` → `AccountFlow`, `.signedIn` →
  `MainShell` (the theme's background while the session cannot open yet). A fixture run adds `shell.theme`: an
  accessibility element whose value is the shown theme id (the UI tests read it instead of pixels).
- `MainShell` (keyed by the session's identity, so another account starts fresh): `ShellPanes` in the layout
  `ShellLayout.of(width:panel:)` gives for the window's full width (safe areas included) — Android's ShellLayout.kt and
  landscape spec §2:
  - **narrow** (< 600 points: a phone in portrait, an iPad's narrow split-screen slot): `TabView` Calendar | Tasks. The
    bar is tinted with the text's ink (`ShellTabInk.selected` = `foreground`) and each tab's content with `brand`
    (`ShellTabInk.content`): the selected tab keeps its icon and title in the normal ink, the bar's own highlight behind
    it marks it (owner 2026-11-28).
  - **wide** (≥ 600: a phone in landscape, an iPad): no tab bar; the calendar on the left, a hairline (`border`) and the
    Tasks screen on the right `ShellLayout.panelWidth(stored:window:)` wide (the stored `SidebarView.width`, 320 by
    default, kept within 240…560 and leaving the calendar `calendarMinWidth`). The calendar's top bar adds the panel's
    show / hide (`shell.panel`, `SidebarView.hidden`, per device); the panel's top bar has no search nor ＋ (the
    calendar's are on screen). A task row of the panel drags onto the calendar and a card or bar onto the panel (below,
    "Panel → calendar", "Calendar → panel"). A rotation rebuilds the panes; their state is in the router and the models.
  - the undo surface over both; search a sheet (`router.searching`); the editor a sheet above everything (`router.editor`).
  - **Calendar**: `CalendarGrid` over `screens.calendar.snapshot` of the visible days ± 7 (rebuilt on any store
    revision, each minute through a `TimelineView`, a new rest packs the header lanes afresh), `CalendarStyle(theme:)`
    of the shown theme (memoised per theme), `screens.calendarHost.actions` (runner `session.commands`: every gesture is
    one command with a snackbar), covers through `screens.coverImage` (a finished load reaches the grid as `coversRevision:
    screens.coversLoaded`: it changes no snapshot). Top bar: the month of the visible days as a menu of the span (Day /
    3 days / Week, `router.setCalendarSpan`), Today (filled with the theme's `brand` while today is off screen:
    `isTodayAway` over the reported visible days, read each minute), search, ＋ (a draft on the shown day). The view state persists per device (`tp.view.calendar`, JSON; garbage →
    `.initial(narrow:)`).
  - **Tasks**: `TasksScreen(model: screens.tasks)` in a `NavigationStack(path: router.tasksPath)`; Settings pushed
    (`ShellPage.settings`). Seams: open / schedule → the editor (no entry at its date panel: it opens on the task);
    settings → `router.openSettings()`; search → the sheet; `viewChanged` → `router.setSidebarView` (`tp.view.sidebar`,
    `SidebarView.toMap()` as JSON) and `session.hideScheduled`; `panelChanged` → `session.panel`.
  - **Search**: `SearchScreen(model: screens.search)`; a result opens the editor over the sheet.
  - **Settings**: `SettingsView` with `ReminderSettings` (the session's `ReminderPermission` as `SettingsNotifications`),
    the journal (or `NoJournal`), `SettingsAbout(aiAssistants:)` (`https://todopia.app/ai`: About's "AI assistants"
    row; no privacy or terms links configured), `systemIsDark` = `ThemeState.systemDark` (the scene's traits).
  - **Editor** (`EditorPresenter`): `TaskEditor(context: session.planner, target:, actions:)` presented over the root
    while no search sheet is up and over the search sheet while it is (two presenters, never both active); a new target
    re-targets in place; the last target stays drawn while the sheet slides away. Actions: close → `closeEditor`,
    openTask → re-target, `reported` nothing (the session's `CommandHost` already says every step: twice would show
    two notices), `requestReminderPermission` → `reminders.requestPermission()`, `showInCalendar` →
    `AppShell.showInCalendar` (closes the editor and the search, shows the task's or the occurrence's day; a timed one of
    a day is revealed there, `ShellRouter.show(day:revealing:)` → `CalendarGrid(reveal:)`, so a collapsed night that
    hides it opens: the reveal rule of Hide the night, spec 2026-11-30 §6),
    `editingChanged` → `commands.suspendsUndoKeys` (⌘Z is the field's typing undo while it has the keyboard), `pickCover`
    nil (v1 shows covers). The snackbar is also drawn over the sheet (the root's is under it).
  - Opened from: calendar taps, task rows, search results, `router.pendingLink` `.task` (deep links, reminder taps:
    consumed once the session is hydrated), the ＋ buttons (`newTask` → `ShellRouter.draft(for:)`: on the shown day at
    the next whole hour of now when it is today, ≤ 23:00, else 9:00; in Tasks a dateless task in the shown list) and
    calendar drafts (`.schedule` of the drawn slot).
- `DeepLink`: `todopia://capture` → capture; `open` → nothing (the app comes up); `day/<date>` → the calendar on that
  day; `task/<id>?occ=` → `router.pendingLink`, then the editor. The widgets' `WidgetLinks` are tested against it.
- Capture on a cold launch is the first frame: `ShellSceneDelegate` takes the capture URL and the quick action from the
  connection options before SwiftUI renders (SwiftUI's `onOpenURL` still gets every link; `showCapture` is idempotent).
- Quick action `com.todopia.app.new-task` ("New task"), registered dynamically at launch.

## Widgets (`ShellWidgets.swift`)

`SessionWidgets` per session (with an App Group): `start` on `ready` follows the engine's changes (debounced
`debounceMs` = 500 on the scheduler), `UIApplication.significantTimeChangeNotification` and a timer a second after local
midnight; `rebuild` (also `rebuildWidgetSnapshot`, after the action drain) builds `WidgetSnapshotBuilder.build` on the main
actor and writes with `WidgetSnapshotWriter.writeInBackground` (file work off the main actor) inside a `widgets.write`
assertion; nothing before `hasData`; a rebuild during a write runs once after it. The theme reaches it through the
settings row (a store change). Sign-out: `stop()` awaits a write in flight, then the wipe writes
`SessionWidgets.signedOut` (the device's zone, clock and shown theme, no days) instead of deleting the file, and reloads.

## Fixture mode (`Fixture/`)

`-tp-ui-test` (signed in) / `-tp-ui-test-signed-out` (`FixtureMode`, read by `AppShell()`): `ShellEnvironment.fixture`
keeps every real part (engine, runner, model, features, drains, reminders' planner) and fakes only the edges: an
in-memory session store holding `FixtureData.account`, an auth transport and sync sockets / HTTP that fail as offline,
a connectivity that reports no network (the transport waits; mutations stay in the outbox), `FixturePersistence`
(loads `FixtureData.loaded(now:zone:)` — confirmed rows with the cursor and kind set, as after a bootstrap — and drops
writes), an in-memory notification center that is authorized (no system prompt), no refresh, no widget reloads, and a
temporary directory (App Group, journal) and defaults suite emptied at every launch. `FixtureData` is TPCalendar's
`CalendarPreviewData` week on today's week with UUID ids (UUIDv5 of the preview ids; the Inbox a fixed id the UI tests
know), plus a card two hours before now, three dateless Inbox tasks, a tagged one, a note, a nested list with tasks,
and a Single theme (`light`). `config.uiTest` is true; `shell.isFixture` adds the theme marker.

## Seams

```swift
// AppShell
public var newTask: (@MainActor (NewTaskContext) -> Void)?          // set at init: the editor on a draft; nil → capture
public var isEditing: (@MainActor (_ taskId: String) -> Bool)?      // set at init: router.isEditing
public var rebuildWidgetSnapshot: (@MainActor (PlannerSession) -> Void)?  // set at init: session.widgets?.rebuild()
public var drains: [any SessionDrain]                               // @MainActor func drain(into: PlannerSession) async
// PlannerSession
public let planner: PlannerContext                                  // reader + runner for every feature
public let commands: CommandHost                                    // run (a tab's gesture), undo, redo, snackbar
public internal(set) var reminders: Reminders?
public internal(set) var screens: SessionScreens?                   // the features' models of the session
```

The questions of `.effect` results outside the Tasks screen (Android's Questions.kt) are not here.

## Non-obvious

- A drain asked for while one runs runs once more, for the session signed in by then (not the one it started with).
- `TPModel` and `TPCalendar` both name a `CalendarViewState`; the router spells TPCalendar's.
- `AppShell` is built from `ShellEnvironment`; tests (`ShellRig`) pass in-memory account stores, a fake auth server,
  temporary database and App Group directories, fake sockets / HTTP on a virtual scheduler, recording assertions and
  refresh. The rig's closures hold it weakly: a session's close outlives a test.
- The account's `wipeLocalData` closure exists before the shell: it reaches it through `WeakShell`.
- `SessionEvents.sessionLost` fires on the transition into `.sessionLost` only; the token sent is the last non-nil one
  the engine read.
- `ShellSceneDelegate` is the scene configuration's `delegateClass` (`AppDelegate.configurationForConnecting`);
  `UIApplication.shared.delegate` is SwiftUI's adaptor, not `AppDelegate`, hence the static weak shell.
- `NotificationRelay` is `@unchecked Sendable` with a lock: the center calls it on its own queue; the responses it
  holds are not Sendable and never leave it except to the session's delegate.
- The relay cannot be tested with real responses (`UNNotificationResponse` has no initializer); the host and the
  responder (TPRemindersTests) are.
- A SwiftUI `.accessibilityIdentifier` on a container that is no accessibility element is applied to its children: the
  shell puts identifiers on elements only (the old `main` on the TabView renamed every child).
- Tests: `Tests/TPAppShellTests` (the rig) and the UI smoke suite `apps/ios/UITests/SmokeTests.swift` over the fixture.
- Not here: the questions outside the Tasks screen, the completion sound and moment (`celebrate`), the day-closed
  fanfare, the crash notice, the cover picker.
- **The tab bar is the shell's own** (`ShellTabBar`): one capsule centred at the bottom — Calendar, Tasks, ＋ — the
  system's glass on iOS 26, a material below; both screens stay alive under it (shown / hidden by opacity). Not a
  system `TabView`: it shows a picked item's empty screen for a frame before a selection binding can refuse it (the
  owner saw a white flash on ＋), and its search role splits ＋ off to the edge on iOS 26. ＋ is a button
  (`shell.newTask`): a new task in the shown tab's context (`ShellBarItem.pick`; the calendar's first visible day, else
  the Inbox). The selected tab keeps the text's ink, only its pill (`secondary`) marks it. The top bar keeps ＋ only in
  the wide layout. The smoke suite taps `tab.calendar`, `tab.tasks`, `shell.newTask`.
- **Today shows only while today is off screen** (`isTodayAway`, today re-read each minute; the owner: no Today with
  today in view), as the system's prominent button in the theme's highlight (`.glassProminent` on iOS 26,
  `.borderedProminent` below), the web's filled Today; a fill drawn around the label sat crooked in the toolbar group.
- **The panel's edge drags** (the wide layout, Android's `PanelEdge`): a grip on the hairline resizes the Tasks panel
  within its bounds (`ShellLayout.panelDrop`), and dragged `panelHideDistance` under its minimum it hides; only a preview
  line moves during the drag, the calendar is laid out once on the release (`SidebarView.width` / `hidden` stored per
  device). VoiceOver adjusts it by 40 points. Not ported yet: Android's grip at the screen's edge that pulls a hidden
  panel out (the toolbar's panel button shows it).
- **Panel → calendar** (the wide layout; Android landscape spec §4, the web's sidebar drop): no coordinator of the
  shell's own — the panel's row drag is a system drag session (the native reorder, its item TPComponents' `TaskDrag`),
  which the calendar's drop interaction follows across the hairline (TPCalendar's `CarriedDrop`). The shell's only part
  is the look of the carried task (`CalendarHost.actions(look:)` → `CalendarFeature.look`). One `task.setSchedule` or
  `task.headerMove` per drop, one undo step, "Rescheduled" with Undo.
- **Calendar → panel** (the calendar-to-sidebar spec): `SessionScreens.dropZones` (TPComponents' `TaskDropZones`, one per
  session) holds the Tasks model's `dropZone`; `CalendarGrid(dropZones:)` gets it only in the wide layout (the tabs have
  no panel beside the calendar). The calendar's body drag beyond its edge hands the task to the zone under the finger
  (TPCalendar's `CrossDrag` use); the panel's zone runs one `task.unscheduleTo`, "Date removed" with Undo.

## Hide the night (spec 2026-11-30, the iOS port)

The calendar's open state of a hidden night is the device's and never kept (`ShellRouter.calendarNightOpen`, false at
every launch), handed to `CalendarGrid(nightOpen:)`. The strip's control and the collapse ⌃ run
`calendar.toggleNightOpen` through `CalendarHost`, whose effect flips it (`toggleNight: router.toggleCalendarNight`);
the grid's own changes (a drag's hold to open and its end, a reveal) come back through `actions(nightOpenChanged:)`.
The handles run `calendar.nightHours`; Settings → Calendar the switch and From / To.
