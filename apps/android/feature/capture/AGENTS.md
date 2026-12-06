# :feature:capture

**What:** Lock-screen capture (spec §10): the Views-only capture window (`CaptureActivity`), the on-disk queue and its
drain (`CaptureQueue`, `Capture`), the Quick Settings tile, the Quick add widget, the launcher shortcut and the optional
ongoing notification. Every entry point opens the same window through `CaptureIntents`.

**Layer:** 6 (apps/android/layering.gradle.kts). It depends on AndroidX core and `:core` only (not on `:components`,
which carries Compose): the app connects it to the store through `Capture.install`.
**May import:** AndroidX core, the Android SDK, `:core` (`Faults`, the fault seam, only on the drain's path: never the
window's).
**Must not import:** other features, `:app`, `:components` (Compose), `:sync`, `:model`, `:commands`.
**Ports:** `cleanTitle` ← `web/src/lib/model/task.ts` (trim, drop NUL; capped at 500 code points here); `UuidV7Generator`
makes the same ids as the web's `uuidv7`.

## Invariants

- **The capture window's start path loads no Compose, no store, no network and no user data**; it reads the cached
  palette and two preferences (a SharedPreferences file the app pre-warms with `CapturePalette.prewarm`), nothing
  else. It never shows existing data: it works over the lock screen. Keep it plain `android.app.Activity` + Views.
- **Saving is append + `fsync`, then the window goes.** The app drains later; the window never talks to the store.
- **Queue format (v1):** `capture.queue` in `noBackupFilesDir`, one line per entry:
  `v1 TAB <uuidv7> TAB <epoch millis> TAB <title>`, the title with `\` TAB LF CR escaped as `\\ \t \n \r`.
  A drain renames the file to `capture.queue.draining` (atomic), hands the entries to the sink and deletes the file
  only after the sink returned true; a leftover `.draining` file is drained first. A corrupt, torn or unknown-version
  line is skipped, counted in `DrainResult.skipped` and logged, never thrown. An append after a torn tail starts a
  fresh line.
- **Idempotent by id:** an entry may be offered more than once (a crash between accept and delete, a refusing sink);
  the sink must skip ids it already has (the task id is the entry id).
- One process-wide lock guards the files; the sink is called outside it, and a drain started inside a sink is a no-op
  (`pending = true`).
- Entries the sink refuses, or saved while no sink is installed, stay queued until the next drain. The app's sink
  refuses while its store is not loaded and while the account cannot edit (billing spec §5.4): the window keeps
  appending, nothing typed is lost, and the app drains again once editing resumes. `Capture.queued(context)` counts what
  waits (a refused drain's `.draining` file included; it reads the files, so off the main thread): the app's strip
  ("N captures are saved on this phone…") and the sign-out question. Files it cannot read make it answer null
  (reported under `AREA`, as a failed drain is): unknown, and Sign out asks rather than wipe them unasked.
- **A save's drain runs off the main thread** (`Capture.executor`, one daemon thread: the file reads and deletes), and only the
  sink is called on the main thread (the drain waits for its answer; inline when already on main). `Capture.drain(context)`
  (the app's start) is synchronous on the caller. `Capture.clear(context)` deletes `capture.queue` and `capture.queue.draining`:
  the app calls it when local data is wiped on sign-out.

## Non-obvious facts

- **A drain that throws** (the sink, the files) is reported (`Capture.AREA` = `capture.drain`, reliability spec §B):
  `drain` answers `pending = true` and a save's background drain ends; the entries stay queued (the `.draining` file)
  for the next drain, so a capture is never lost to a failure. `onMain` rethrows the sink's own exception, not the
  future's `ExecutionException`.

- `CaptureTiles.requestAdd` reports a `TileRequest` (added, already there, not added). Xiaomi's HyperOS may show no
  dialog and never call back: the app's Settings then explains the manual way (Quick Settings → pencil) after 1.5 s.

- **API branches:** `setShowWhenLocked` is API 27+ (the window flag on 26); `overrideActivityTransition` is 34+
  (`overridePendingTransition` below); `startActivityAndCollapse` takes a PendingIntent on 34+ and an Intent below;
  `requestAddTileService` is 33+ (`CaptureTiles.requestAdd` returns false below); the haptic is `CONFIRM` on 30+,
  `KEYBOARD_TAP` below; the keyboard-hidden-closes-the-window rule needs exact IME insets (30+; older APIs close with
  back twice); `textCursorDrawable` tint is 29+; the widget is one `RemoteViews(Map<SizeF, RemoteViews>)` on 31+ and
  picks by `OPTION_APPWIDGET_MIN_WIDTH` below; `xml-v31/quick_add_widget_info.xml` adds the cell size, the preview
  layout and the description.
- The window is `singleInstance` with its own `taskAffinity` and `excludeFromRecents`: it never pulls the main task
  over the lock screen. Translucent windows get no splash screen, and the theme has no animations.
- **Leaving closes and saves.** Back, a tap outside, the keyboard going away after it showed, Home and the screen
  turning off all save what was typed (a thought lost is worse than a stray task) and close the window. Done with
  blank input just closes; ＋ with blank input does nothing. A failed write keeps the window open with the text (on Done, Back, a tap outside and on stop alike). Once the window decided to
  close, nothing is saved again (`closed`: the IME hiding while it finishes must not write a second entry).
- "Capture without unlocking" (`CaptureSettings`, default on): when off and the keyguard is up, the window calls
  `requestDismissKeyguard` and builds the input only after it succeeded (cancel or error = finish).
- The palette is one string in SharedPreferences, cached in memory; `CapturePalette.save` refreshes the Quick add
  widgets when it changed. Without a saved palette the window follows the system's night mode (Default Light/Dark);
  a widget is not re-rendered on a night-mode switch until the app saves a palette or calls `QuickAddWidget.refresh`.
- The widget's shapes are white drawables tinted by `setColorFilter` (works on 26+); the corner is one of three
  drawables chosen from `cornerRadiusDp`.
- The ongoing notification is a plain notification (not a foreground service): on Android 14+ the user can swipe it
  away; a boot or an app update re-posts it while the preference is on.
- Tests are Robolectric (`robolectric.properties`: SDK 36; API 26 and 33 where a branch needs them). The API 34 tile
  branch and the real IME are not exercised on the JVM: `bench-android` and the emulator e2e own them.
