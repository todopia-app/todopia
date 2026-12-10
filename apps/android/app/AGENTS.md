# :app

**What:** The application: AppGraph wiring, MainActivity, navigation, manifest, the engine lifecycle.

**Layer:** 7 (apps/android/layering.gradle.kts).
**May import:** everything.
**Must not import:** -.
**Ports:** web/src/app/**.

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).

## Non-obvious facts

- **Crash journal** (`journal/`, docs/specs/2026-11-23-android-reliability-design.md §C): `TodopiaApp.onCreate`
  first installs `JournalCrashHandler` (writes the crash, then hands it to the previous default handler, the
  platform's; a journal that cannot write never stops that) and `Faults.install(JournalReporter)` (isolated failures
  written on the `tp-journal` thread, the same failure once a minute), before `AppGraph.start`. `Journal`: one text
  file per entry in `getExternalFilesDir("journal")` (else `filesDir/journal`), `<UTC time>-<kind>.txt`, a header
  (`kind`, `area`, `time` with the local time, `thread`, `app` version and build type, `mapping` = R8's map id from
  the frames or this build's own, `device`, `os`), a blank line, the stack with causes and suppressed (48 KB at most);
  one `tp-journal` logcat line each; the newest 50 / 1 MB kept. A crash also writes `crash.notice`: the next start's
  shell says "The app closed after an error — the report is saved" once (`AppGraph.crashNotice`, `shell/CrashNotice.kt`,
  marked shown before the snackbar shows). Settings → About → Error journal is `Overlay.Journal`
  (`ErrorJournalScreen` over `AppGraph.errorJournal`, read and cleared on the IO thread).
- **Fault isolation in the wiring** (reliability spec §B): `AppGraph.mainScope` and its IO scope carry a
  `CoroutineExceptionHandler` (`app.main`, `app.io`): a session job that fails (the ticker, a watcher, the cover
  download trigger, `SyncPushJob`, which still finishes) is reported and ends alone. The session's hydrate is
  `Faults.guard("session.hydrate")` → `recreateSession`. The prewarm and font threads are guarded. A command that fails
  to compute shows "Couldn't do that" (`CommandHost`, `Runner.addFailureListener`).
- **R8 mappings:** `proguard-rules.pro` keeps `LineNumberTable` and deliberately not `SourceFile`, so R8 names every
  frame `r8-map-id-<id>`; the `todopia.android.mappings` convention archives each minified variant's mapping at
  `apps/android/mappings/<id>/mapping.txt.gz` after packaging; `scripts/android-crashes.sh` retraces with it.

- **Two layouts** (`shell/ShellLayout.kt`, docs/specs/2026-11-23-android-landscape-design.md): a window at least
  600 dp wide (`isWide`, from `LocalConfiguration.screenWidthDp`) shows the calendar and the Tasks panel side by side
  (the panel the stored `SidebarView.width` in dp, 240 dp to 45 % of the window, hidden by the calendar top bar's Tasks
  button: `SidebarView.hidden`, per device), no bottom bar; "+" joins the calendar's top bar (`topBarEnd`), the panel
  drops its Search. A narrow one shows a tab above the bottom bar, the calendar `compact` (1–3 days). `MainActivity`
  handles orientation and size changes itself (`configChanges`): a rotation recomposes once, nothing is recreated, and the
  two screens are `movableContentOf`, so they move between the layouts with their state (view, scroll, an open editor
  and the overlays live in `ShellNavigation`, which stays).
- **Insets** (`shell/ShellInsets.kt` `shellInsetsPadding`): the panes and the overlays keep clear of the system bars
  and the display cutout (in landscape the camera's side), each side by its own inset only (the paddings consume what
  the previous one applied); the editor's `Sheet` pads the cutout's sides itself (`:ui`).
  (the panel the stored `SidebarView.width` in dp, 240 dp to the web's maximum `panelMaxDp`: at most 560, the calendar
  keeping `CALENDAR_MIN_WIDTH`; shown and hidden by the calendar top bar's panel button, its pane filled while shown:
  `SidebarView.hidden`, per device), no bottom bar; "+" joins the calendar's top bar (`topBarEnd`), the panel
  drops its Search. A narrow one shows a tab above the bottom bar, the calendar `compact` (no Week). `MainActivity`
  handles orientation and size changes itself (`configChanges`): a rotation recomposes once, nothing is recreated, and the
  two screens are `movableContentOf`, so they move between the layouts with their state (view, scroll, an open editor
  and the overlays live in `ShellNavigation`, which stays).
- **The panel's edge** (`shell/PanelEdge.kt`, the web's `SidebarResizer`): a grip on the hairline resizes the panel by a
  horizontal drag and hides it when dragged `PANEL_HIDE_DP` narrower than its minimum; a grip at the screen's edge (kept
  off the system's back gesture, `systemGestureExclusion`) shows a hidden panel on a tap, or at the width pulled out past
  `PANEL_REVEAL_DP`. The release is the one change (`panelDrop`, pure; `MainShell` stores the width and `hidden`): while
  dragging only the grip (`graphicsLayer`) and a preview line or wash (`drawBehind`) move, from a state read in those
  phases, so the calendar is not re-measured per frame. The drag is measured from where the finger went down, the touch
  slop included, so the edge follows the finger exactly.
- **The trash zone** (owner 2026-11-24, delete from a long press): while a task is carried (`DropZones.dragging`, set
  by a source's `CrossDrag` from its first move or a calendar lift), the narrow bottom bar's New task cell is a
  `TrashZone`; a drop there runs `task.delete` (the Undo notice; an occurrence asks which). The wide layout has none.
- **Show in the calendar** (owner 2026-11-24): a search result's and the editor footer's calendar button call
  `ShellNavigation.showInCalendar`, which closes the editor and the overlays and opens the Calendar tab; `MainShell`
  moves the calendar to `revealPlace` (the occurrence's or the schedule's day, a timed task's start less
  `REVEAL_LEAD_MIN` at the top) through a new `CalendarState`.
- **The bottom bar** (owner 2026-11-24, "smooth and premium"; four cells since 2026-12-02: Calendar, Tasks, Settings,
  New task): one pill of the chips' surface (`muted`) slides between the tabs and the gear on a spring; every other state of a cell is the same pill (a press and a carried task resting on a tab in
  `accent`, the lit trash in `destructive`), faded in and out, and the icon sinks on a press, grows over the trash;
  New task and the trash cross-fade. No `IconButton` there: its square face flashed over the pill.
- **Settings from the gear** (android settings 2026-12-02): `ShellNavigation.openSettings()` puts `Overlay.Settings` on
  top at the hub (`settingsPage = null`); in the narrow layout `OverlayHost(aboveBar = true)` stops above the bar
  (`BAR_HEIGHT` and its divider), so the bar stays and its gear is the selected cell; a tab tapped then runs
  `closeSettings()` (settings and the journal above it close) and shows the tab. Back on a page goes to the hub
  (`ShellNavigation.back`), then closes. The gear takes no drop (a carried task over it opens nothing). The wide layout
  has no bar: the Tasks panel's ⋯ → Settings (its first item) opens it with a back arrow on the hub.
- **Show in the calendar** also points the task out: `MainShell` hands the calendar a `CalendarHighlight`.
- **Placement** (landscape spec §5.1): an open row's left swipe is `TasksHost.placeOnCalendar`: `DropZones.startPlacing`
  and the Calendar tab; `PlacingBanner` ("Tap a time for “Title”", Cancel) sits at the bottom of the calendar pane in
  both layouts; the calendar's tap makes the one command (`reschedule` → `task.setSchedule`, or `headerMove`; "Rescheduled
  · Undo"). Cancel, Back (once no editor or overlay is open) and leaving the Calendar tab end it.
- **Cross drags** meet here: `MainShell` makes one `DropZones` and hands it to both screens. On a narrow window the
  bottom bar's Calendar and Tasks cells are zones too (`TabZone`): an item lifted on the other tab resting there for
  `TAB_HOVER_MS` opens that tab, and while the drag lasts (`DropZones.session`) the tab it started on stays composed
  under the other (its pointer input owns the touch). The tab stays where the drag went. `task.unscheduleTo` (a card
  dropped on the panel) says "Date removed" with Undo.
- The editor has a back history (`ShellNavigation.openTaskFromEditor`, `editorBack`): a task the editor leads to (a
  subtask, a breadcrumb) is pushed, Back returns to the previous one before the sheet closes; a task opened from
  outside starts a new history. The editor asks (`EditorActions.canGoBack` / `back`, its `BackHandler` inside the
  sheet's content): a handler of `EditorHost`'s own is composed outside the sheet, which registers its Back inside its
  layout, later, so it was never asked and Back closed the editor (found by the device smoke suite, 2026-11-23).

- `MainShell` reports fully drawn through the activity's `FullyDrawnReporter` (`ReportDrawnAfter { awaitHydrated() }`):
  the report is made inside the draw of the shell's first frame, which already holds the calendar's cards
  (`CalendarController.placeGridEarly`). That frame is where the platform and the macrobenchmark's `timeToFullDisplayMs`
  end the start; a bare `reportFullyDrawn()` between frames is measured up to whatever frame comes next (on an idle
  screen the next scroll or tick: the "warm start ≈ 1 s" of the first benchmark run was that wait, not work).
- **The start path, in order** (each step a trace section of `wiring/Tracing.kt` `Sections`, `tp.*`, which
  `StartupBenchmark` sums): `AppGraph.start` reads the stored account and its database on the IO thread at once
  (`PreparedStore`: by the time the main thread confirms the account and opens the session — `tp.session.open` —
  hydrating waits for nothing); `tp.session.ready` lets the shell in and publishes the first snapshot; the link, the
  widgets, the reminders' alarms and the capture drain start only after the shell's first frame (`tp.session.start`,
  `PlannerSession.afterFirstFrame`, at once off screen). `MainActivity.onCreate` fetches the theme's font on a thread
  (`preloadThemeFont`) and starts loading the view-state file (`ViewPrefs.preload`), so the first composition neither
  measures text twice nor waits for the disk.
- **The link follows the default network** (`wiring/DefaultNetworkWatch.kt`, fed by `PlannerSession`'s default network
  callback, spec §5.2): usable = a default network the app is not blocked on. `onBlockedStatusChanged(blocked)` is
  offline (`engine.onConnectivity(false)`), the unblock is connectivity regained (a retry at once): Android 15+ (the
  background firewall chain) and OEM freezers block a background app's network and destroy its sockets ~5 s later, and
  retries into a blocked network only grow the backoff (a web edit reached a Xiaomi with Android 16 ~10 s late,
  2026-12-10). A new default network while usable is `engine.onNetworkChanged()`. The transport's own foreground
  reconnect (sync/AGENTS.md) covers a freezer that reports no block.
- **The widgets write through `WidgetActions`** (`AppGraph`, each call one command on `activeSession()`, which a cold
  process the widget woke waits for): `toggleDone` → `PlannerSession.setDone` (`task.toggleDone`; it returns the closed
  copy an occurrence's completion made, `Closed.select`, which the sheet follows); the Calendar
  widget's sheet's `reschedule` → `PlannerSession.reschedule` (`task.setSchedule`, the calendar's drop command; it
  returns the task that now holds the schedule — an occurrence's detached copy — so the sheet follows it, or null for a
  task deleted meanwhile), `create` → `PlannerSession.createScheduled` (`task.create` into the Inbox) and `delete` →
  `PlannerSession.deleteTask` (`task.delete`, or `task.deleteRepeat` with the sheet's answer for an occurrence).
- **The commands read the Tasks screen's "hide scheduled"** (`PlannerSession.hideScheduled`, set by `MainShell` from
  the device's `TasksState` after every composition, into `CommandEnvironment.hideScheduled`): a drop's index,
  Move up / down and Make subtask count the rows that screen shows, so they hide what it hides (the web's
  `ctx.view.hideScheduled`). With the default `true` alone, a drop with "hide scheduled" off landed one place off per
  dated sibling above the target.
  The synced "hide completed subtasks" needs no such bridge: the commands read it from the settings row
  (`CommandContext.prefs`), as the screen does (`shell/TasksHost.kt` `setHideCompletedSubtasks` runs its toggle).
- A prepared database read is handed to the first session of its workspace only; a wipe (sign-out, another owner)
  throws it away first (`PreparedStores.discard`), a late or foreign one is closed unused.
- The snapshot is republished on `onStart` only when it is stale (the store's revision, the minute, the zone or the
  locale moved): a republish recomposes every screen. `MainShell` also asks `PlannerSession.catchUp` when the
  configuration's locales change (a new app language re-creates the activity, not the session).
- **App icons** (docs/specs/2026-11-29-app-icons-design.md §5 "Android"): the launcher entry is one of 29
  `activity-alias`es of `MainActivity` (`.launcher.<Name>`, the icon name in Pascal case: `.launcher.PlasticDefault`,
  `.launcher.RealSakura`, `.launcher.Standard`), each with the MAIN / LAUNCHER filter and its `@mipmap/ic_launcher_<name>`
  (Standard: the brand `@mipmap/ic_launcher`, also the application's icon); only `standard` is enabled in the manifest,
  and `MainActivity` itself has no launcher filter. `wiring/LauncherIcons.kt` is the one place that maps a name
  (`:model`'s `APP_ICON_NAMES`) to its alias and mipmap and reads which alias is enabled (`enabled`, `applied`: one
  package-manager query); `LauncherIconsTest` holds the merged manifest to it. **The style is a device choice**
  (`wiring/LauncherIconPrefs.kt`, the prefs file `launcher_icon`, `AppGraph.launcherIcon`): Standard until the user picks
  one in Settings, never synced; the synced `app_icon` (the web's and iOS's) is neither shown nor applied here, and
  `settings.appIcon` stays in the registry for it. Plastic / Realistic follow the synced theme choice (`appIconName`).
  `wiring/AppIconSwitcher.kt` (a `ProcessLifecycleOwner` observer installed by `AppGraph.start`) reads the open session's
  settings row at `ON_STOP` only, never in the foreground (some launchers drop and redraw the icon or close the task on a
  component change, many remove its home-screen icon), and when the wanted icon (`wantedIcon(style, row)`: Standard
  needs no row, a themed style waits for it) is not the one it applied, on its own IO thread enables the wanted alias
  first, then disables the others, with `DONT_KILL_APP`, and publishes the capture shortcut again (a dynamic shortcut
  belongs to a launcher activity: the system's default is the enabled alias). A failure is reported (`app.icon`) and
  retried at the next `ON_STOP`. Where a launcher removes the home-screen icon, the settings' question has told the user to
  add the app back from All apps. The settings' App icon row gets the device's `LauncherIconState`
  (the style and the applied icon, `shell/Overlays.kt`) and draws `LauncherIcons.mipmapOf` (`AppIconArt`); its choice is
  `SettingsActions.setLauncherIcon` (saves the style). Anything that opens the app names `MainActivity`, never an alias:
  the widgets' and the reminders' intents. Tests: `AppIconSwitcherTest` (the decision, the device style over the synced
  one, a switch on the merged manifest), `LauncherIconPrefsTest`, `LauncherIconsTest`.
- **Settings → Language** is Android's per-app language (`wiring/AppLanguage.kt`, Android 13+; `LocaleManager`, the
  system keeps it and lists the app's languages from `res/xml/locales_config.xml`, which names `AppLanguage.TAGS`;
  `AppLanguageTest` holds both to the modules' `values-*` folders). A change re-creates the activity;
  `ShellNavigation.Saver` keeps the tab and the overlays (so Settings stays open), not the editor. The calendar and task list boxes carry the test
  tags `calendar` / `tasks` and the root exposes tags as resource ids (`testTagsAsResourceId`) for `:benchmark`.
- **The device smoke suite** lives in `src/androidTest/kotlin/com/todopia/app/smoke/` (apps/android/AGENTS.md
  "Device smoke suite", `make android-smoke`) and runs in this app's process against the `smoke` build type (release +
  R8, id suffix `.smoke`, debug key, dev server; `src/smoke/`; `testBuildType`). The `smoke` variant keeps exactly what
  the tests reference (`keepWhatInstrumentedTestsUse`, build-logic `SmokeKeepRules.kt`); `proguard-smoke-test.pro`
  holds the test APK's own rules. The baseline profile plugin also makes `benchmarkSmoke` / `nonMinifiedSmoke` from it:
  unused. Scenarios find the shell by the tags `calendar` / `tasks` / `placing` / `panel-grip` and the shell's strings;
  renaming one of those means updating `SmokeTest`.
- `benchmarkRelease` / `nonMinifiedRelease` (the baseline profile plugin's build types) are local only; see
  apps/android/AGENTS.md "Benchmarks". `src/main/generated/baselineProfiles/` (the profile) is generated by `make bench-android` and committed.
- **Covers:** `AppGraph.coverImages` (`:components`' `CoverImages`) is provided as `LocalCoverImages` at the shell's
  root; its bytes come from `wiring/CoverFetch.kt` (a copy of the app's OkHttp client with a 64 MB disk cache in
  `cacheDir/covers`; only `https://images.unsplash.com`, ≤ 8 MB). The cover picker (`:feature:covers`) is
  `ShellNavigation.coverPicker`, drawn after the editor (so over it, its Back first); the editor's `pickCover` and the
  Tasks screen's `pickListCover` open it; `PhotosApi` (`:auth`) carries the session's current bearer, and a chosen
  photo's download trigger runs in `AppGraph.mainScope` (it outlives the sheet).
- **Undo notices** (`shell/CommandHost.kt`): the phone's undo is a snackbar ("Completed · Undo", the shell's
  `SnackbarHost`, one at a time, its Undo runs `Runner.undo`). The host listens to the runner's new undo steps
  (`Runner.addStepListener`), so a step run by any surface gets one, the tabs through `CommandHost.run`, the editor and
  the overlays through the runner itself; `noticeOf` names the step by its command and `info` (the web's notice
  texts where the web has one: an occurrence's "Completed · next Mon 23 Nov", "Task deleted", "Skipped", ...). No
  notice for preferences and Delete forever (no undo step), typed text (rename, description, motto), creation, or the
  editor's fields as they change (schedule, priority, list, tags, reminders, repeat): a move, a reschedule and a
  priority change are said only when a tab ran them (`fromTabs`). Any later history change (a run, an undo, a reject)
  takes the notice away, so its Undo always undoes its own step. `EditorActions.reported` / `celebrate` and the
  overlays' `closed` / `restored` / `movedOut` are not used by the shell.
- **Completion sound and moments** (`shell/CommandHost.kt`, `MainShell`): the sound plays from the same step listener,
  for a new step whose info is a `Closed` that celebrates, so a completion from any surface (a tab, the editor, search,
  an overlay) plays once, and won't do, an undo or a redo play nothing. Only while the app is started: a completion in
  the Calendar widget's sheet (the app in the background) plays the sheet's own voice, never two. Its voice is `completionVoice(choice, theme)`
  (the shown theme's own voice, else the user's Bubble / Glass; Off is silent), played by `:ui`'s `CompletionSound`
  behind the `CompletionPlayer` port (tests fake it); `MainShell` readies the shown theme's voice (`prepare`). A day's
  ring that closes within 1 s of a completion here plays the day-closed fanfare once per 600 ms, only while Celebrations
  are on and the sound is not Off (`CommandHost.dayClosed`, from `CalendarActions.dayClosed`; the web's
  `createDayClosedCue`). The shell's root is `:ui`'s `MomentLayer`, so a theme's completion moment draws over every
  screen, the editor and the overlays, uncut by a card or a list.
- **The read-only expired state** (billing spec §5.4, "Android."; ADR 0064). `PlannerSession.currentAccess()` is
  `accessOf(engine.entitlement(), Instant.now())`; the runner reads it on every run (`Runner(access = …)`), so a step
  that changes more than preferences is refused while `!canEdit` and `CommandHost` says "Editing is paused on this account.
  Your data is safe." (`Runner.addPaywallListener`; no Undo, nothing to tap). New task (the bar's "+", the wide top bar's
  "+") and a drawn draft (`CalendarHost.createDraft`) check `CommandHost.editOrSayPaused()` first and open no field.
  `PlannerSession.access` (the shell's copy) is re-read on every store change, at the instant access ends
  (`wiring/AccessEndTimer.kt`, one main-looper post re-armed by every new end, as the web engine's timer), each minute
  and when the app comes to the foreground (a looper post does not run while the phone sleeps); `AccessStrip` comes first
  in `ShellLayout` (both layouts, across the panes) when `!canEdit && billing`: "Your trial has ended. Your data is safe
  and stays readable here. Editing is paused on this account.", then "N changes on this phone will sync when editing
  resumes." (`engine.held`) and "N captures are saved on this phone and will be added when editing resumes."
  (`PlannerSession.heldCaptures`). Words only: **no purchase button, no link, no website, no mention of paying** (Google
  Play). When `canEdit` flips (posted: never inside the engine's change) `Reminders.reschedule` runs — the reminder hook
  answers none while `!canEdit` and none due at or after `access_until` (`wiring/AccessGate.kt` `reminderFires`: an
  alarm armed before the end must not post after it with the app not running), all of them again once it resumes — and on
  resuming `Capture.drain` takes the held captures into the Inbox. The capture sink is `wiring/CaptureIntake.kt`: it
  refuses while the store is not ready or the account cannot edit, so the captures stay queued, and a batch with a
  create the runner did not run stays queued whole (the next drain skips the ones created). Sign-out asks first when
  captures are queued (`SettingsActions.queuedCaptures` → `Capture.queued` on the IO thread, `AccountSection`), since
  `AppGraph.wipeLocalData` clears the queue. The features read only through their actions' `canEdit` /
  `editingPaused()` (`EditorHost` from `PlannerSession.access`, a snapshot state; `TasksHost` and `CalendarHost` from
  `CommandHost.editable`, all saying it through `editOrSayPaused()`): the editor's fields read only and its pickers do
  not open (the cover pickers and "Move to…" too), the Tasks screen opens no draft or rename and lifts no row (its left swipe does not start placing), the
  calendar lifts and draws nothing. The widget sheet asks `WidgetActions.canEdit()`; a reminder's Complete is refused
  (`ReminderHook.complete` false) so its notification stays.
