# Android reliability: device smoke suite, fault isolation, crash journal

**Status:** approved by the owner 2026-11-23 ("да" to the three measures); implementation on agent branches.

## Why

Two crashes reached the owner's phone on 2026-11-23 although 2 200+ unit and Robolectric tests were green:

- Search: a regex with the JVM's `(?U)` flag; Android's ICU engine refuses it (`PatternSyntaxException`).
- Selecting text in a description: a custom `Clipboard` in `LocalClipboard`; the real platform checks its type,
  Robolectric does not (`IllegalArgumentException`).

Every test runs on the JVM; none runs on a real Android runtime, none on the R8-minified build. The gap is where the
platform, ICU, R8 and the real data (4 800 tasks, 30 000-character descriptions) differ from the JVM. More JVM tests
cannot close it. The owner: "I don't like that tests don't cover every scenario and the app crashes."

## Goals

1. No build reaches the owner's phone without passing real scenarios on a real Android runtime, on the minified build.
2. A failure in one feature's background work does not close the app: the feature degrades, the rest works.
3. Every crash and every isolated failure is recorded on the device with a stack that can be retraced, without the
   owner having to connect a cable at the moment it happens.

Non-goals: a third-party crash service (no data leaves the device; a server endpoint can come with production);
catching exceptions inside composition (Compose has no error boundary; goal 1 covers it).

## A. Device smoke suite [agent decisions marked as such]

- **What:** 15–25 instrumented scenarios that drive the real app on a device: every screen opens (calendar in each day
  count, Tasks, editor at both sizes, search with results, settings, backlog, trash, cover picker); typing Markdown
  (`# привет` + a line), selecting it by long press and copying; the format bar; completing and undoing; a reorder drag
  in Tasks; a calendar drag; the left swipe to place; rotation to landscape and back (the wide layout, the panel's
  resize); themes light and dark; the lock-screen capture window; a widget update. Each scenario asserts "no crash and
  the expected element is there", plus the scenario's own outcome where cheap.
- **Build:** a build type (e.g. `smoke`) that is the release build (R8 on, the same rules) with an application id
  suffix so it installs beside the owner's app and never touches his data, talking to the local dev server.
- **Data:** a dedicated smoke account on the local server, seeded once with a dataset shaped like the owner's
  (≈5 000 tasks, nested lists, long descriptions with Markdown, covers, repeats, notes) — generated, not his data.
- **How it drives the app [agent]:** in-process instrumentation (Compose/Espresso test APK against the minified app)
  works on Xiaomi without the "USB debugging (security settings)" toggle, which blocks shell input injection;
  UiAutomator from a separate test process may need it. Choose what runs on the owner's phone as it is.
- **Gate:** `make android-smoke` builds, installs, runs the suite on the connected device (or the AVD), and prints a
  pass/fail table with any crash's retraced stack. The lead runs it before every install on the owner's phone.

## B. Fault isolation

- Every feature's background work runs in a supervised scope with an exception handler that reports to the journal
  (C) and puts the feature in a degraded state the UI can show ("Search is unavailable right now"), instead of
  killing the process: the search index, cover loading and the picker, sounds and moments, widgets, reminders, the
  capture drain, attachment-like loaders, the sync engine's non-fatal paths.
- Commands: the runner turns an exception while computing a command's mutations into a reported failure and a
  notice ("Couldn't do that"), with nothing applied (mutations are computed before they reach the engine, so nothing
  is half-written). An exception after the engine applied is a real bug and still crashes (state must stay sane).
- No blanket `catch (Throwable)`: errors are caught at these seams only, `CancellationException` rethrown, `Error`
  subclasses that mean a broken VM (`OutOfMemoryError`, `StackOverflowError`) not swallowed.

## C. Crash journal

- An uncaught-exception handler (installed first in `Application.onCreate`) writes the crash — stack, thread, app
  version and build type, R8 mapping id, device, OS, time — to the app's external files dir (`adb pull`-able on a
  non-debuggable build) and to logcat under one tag, then hands over to the platform's handler. Isolated failures (B)
  go to the same journal, rotated (last N).
- Next start after a crash: a quiet notice "The app closed after an error — the report is saved", and Settings →
  About → the journal (view, copy, clear).
- Retrace: release builds keep line numbers (`-keepattributes SourceFile,LineNumberTable`,
  `-renamesourcefileattribute SourceFile`) and every build archives its `mapping.txt` by mapping id;
  `scripts/android-crashes.sh` pulls the journal and retraces it with the matching mapping.

## As-built notes (B, C; branch `android/faults`)

**B.** The seam is `:core`'s `Faults` (pure: `FaultReporter`, `install`, `report`, `isFatal` = `VirtualMachineError`,
`isolate`, the inline `guard`); the app installs the journal as the reporter. A feature's handler is one line,
`CoroutineExceptionHandler { _, e -> Faults.isolate(AREA, e) }` (no coroutines in `:core`). A VM error is rethrown,
not reported: it reaches the thread's uncaught handler and is journaled once, as the crash. Per feature: search
(`search.index`: build, update and query guarded; "Search is unavailable right now" / «Поиск сейчас недоступен» with
Try again, which rebuilds the index from scratch); covers (`cover.load`: no image, the colour; `cover.search`: a failed
search); sound (`sound`: the player is silenced; a plain executor, so a fatal error still crashes); moments (`moment`:
the layer stops playing them); widgets (`widget.*`, the scope's handler; the launcher keeps the last views); reminders
(`reminders.hook`, the scope's handler; the alarm stays armed from the stored fires); capture (`capture.drain`: the
entries stay queued; `:feature:capture` now depends on `:core`, for this only); the app's main and IO scopes
(`app.main`, `app.io`), the hydrate (`session.hydrate` → the store is recreated), the prewarm and font threads; the
engine reports what it already survived (`sync.listener`, `sync.rejectListener`, `sync.hydrate`, `sync.link` for a
non-network link failure, `sync.persistence`). Commands: `Runner` isolates everything before `sink.mutate`
(`available`, `run`, stamping, the inverse; also an undo's or redo's) as `RunOutcome.Failed` + `addFailureListener`
→ "Couldn't do that" / «Не удалось выполнить», nothing sent; an exception from inside the engine's apply, a nested
run (ADR 0005) and VM errors still propagate (the engine may hold part of the step; the history would no longer match
the store). No attachment loaders exist on Android yet.

**C.** `:app` `journal/`: `JournalCrashHandler` installed first in `Application.onCreate`, chaining to the previous
handler; `JournalReporter` writes isolated failures on its own thread, the same failure (area, class, message, top
frame) once a minute. One file per entry in `getExternalFilesDir("journal")`, rotated to 50 entries / 1 MB, one
`tp-journal` logcat line each. **Retrace [agent]:** instead of `-renamesourcefileattribute SourceFile`, the rules keep
`LineNumberTable` and not `SourceFile`, so R8 (9.5, verified on the release dex) names every frame
`r8-map-id-<pg_map_id>`: an entry's own frames name its mapping (the journal's `mapping:` line; a stack without such
a frame takes the build's own id, read from a frame of the app at the first write). The `todopia.android.mappings`
convention gzips each minified variant's `mapping.txt` to `apps/android/mappings/<id>/` (gitignored, outside `build/`
so a clean keeps it, the newest 20) after `package<Variant>` / `bundle<Variant>`; `scripts/android-crashes.sh [-s
serial] [-p package] [-d dir]` pulls the journal and runs the SDK's `retrace` (else the Gradle cache's R8 jar) on each
entry's stack with its mapping (the header is printed as is: retrace would read `os:` as an obfuscated class). The
notice and the screen: next start, "The app closed after an error — the report is saved" once; Settings → About →
"Error journal" (newest first, expandable, Copy all, Clear).

## Tests

- A: the suite itself, plus a canary scenario that fails if a forbidden call (a custom `Clipboard`, a `(?U)` regex)
  is reintroduced and exercised.
- B: unit tests that a throwing background job reports and degrades, that a throwing command applies nothing and
  shows the notice, and that cancellation and VM errors pass through.
- C: a Robolectric test of the handler (file written, chain called) and of the journal's rotation and retrace input.

## As-built: A. Device smoke suite (agent, 2026-11-23, branch `android/smoke`)

**Gate:** `make android-smoke` = `scripts/android-smoke.sh [-s SERIAL] [Class or Class#method …]` (details in
`apps/android/AGENTS.md` "Device smoke suite"): picks the device (`TP_DEVICE` / `-s` / the only one / boots `tp-lowend`),
uses or starts a smoke server on 8191 (`todopia_smoke`, created if missing; the account made from the captured
sign-up mail), builds, seeds, installs, runs, prints the table and every failure's stack retraced per frame by its
`r8-map-id` (`mapping/smoke`, `mapping/smokeAndroidTest`; `scripts/android-smoke-report.py`). A crash ends one
instrumentation round; the crashed scenario is recorded with the crash buffer and the next round starts after it. A
failed scenario's semantics tree goes to logcat (`SmokeTree`) and to the run's temp directory.

**Driver [agent]: in-process.** The scenarios are the app's own instrumented tests (`app/src/androidTest/.../smoke/`,
Compose test rule v2 on `MainActivity`), run in the app's process against `testBuildType = "smoke"`. Every touch is
dispatched inside the process (the Compose rule, or `dispatchTouchEvent` on the window for the calendar hold), Back
through the activity's dispatcher, the capture window and the widgets through in-process intents and an ordered
broadcast: nothing uses the shell's input injection, which a Xiaomi phone refuses without "USB debugging (Security
settings)". A separate UiAutomator process was rejected for that reason. Words come from the app's resources, so the
suite runs in English and Russian.

**Build type `smoke`:** `initWith(release)` (R8, resource shrinking, the release rules), `.smoke` id suffix, `-smoke`
version suffix, the debug key (the test APK must share the signature), `SERVER_URL` from `-Ptp.smokeServerUrl`
(default `http://10.0.2.2:8191`), cleartext to 10.0.2.2 / localhost / 127.0.0.1 (`src/smoke/`). The unit tests stay on
debug (AGP 9 follows `testBuildType` for host tests too; `beforeVariants` keeps them on debug).
**Testing the minified app:** AGP shrinks the test APK against the app's mapping (`proguard-smoke-test.pro`, test APK
only). What the tests share with the app is the app's, shrunk for its own use (the first run died on
`androidx.tracing.Trace`), so the `smoke` variant gets generated keep rules: build-logic `SmokeKeepRules.kt` runs R8's
`tracereferences` over the test APK's classes against the app's (≈1 650 lines, every member the tests reference, nothing
by hand). Two R8 traps found and handled: with `allowobfuscation` the test APK cannot apply the mapping of a method R8
synthesizes (`ContinuationInterceptor$DefaultImpls`), so the rules keep names; a kept Kotlin multifile part
(`CollectionsKt__IterablesKt`) needs its facade kept in its package (else the app fails at start, `IllegalAccessError`).
The app's own code shrinks exactly as in release.

**Data:** `:seed` (a JVM program on the host through the real sync engine — `SeedTasks`' approach without the device):
5 000 generated tasks over 12 custom lists four deep, subtasks three deep, notes, done, won't-do and backlog tasks,
repeating series (due and completion), descriptions up to ~30 000 characters of Markdown, list and task covers (a fixed
Unsplash-shaped cover), six tags, timed and all-day tasks within three weeks of the device's today; one fixture per
scenario that writes ("Smoke …", top of the Inbox), reset field by field every run; one trashed task; last run's
captured tasks trashed. Idempotent (`DatasetTest`); a full seed takes ~4 s.

**Scenarios (26):** Calendar: day counts 1–3 in portrait and 4 / Week in landscape; paging and Today; pinch to the floor
and back. Tasks: scrolling the whole list (>1 000 rows) and back; collapse / expand; the "+" subtask draft; a reorder
by long press and drag with Undo; completion with the Undo notice. Placement: left swipe → tap a slot → scheduled →
Undo; a card's hold and drag with Undo. Editor: half / full size with the cover strip; breadcrumbs and Back to the
previous task; typing `# привет` + `фвафыв`, long press, copy (the clipboard holds the source Markdown); every format
bar button; a checklist toggle; the cover picker. Screens: search with results and opening one; Settings themes (Single
theme: Default Dark, Paper, Midnight, Default Light; back to Match system); Backlog; Trash. Device: landscape panel
resize / hide / show and back to portrait; the capture window saves a task that reaches the app (found by Search); a
widget update broadcast for every widget (bound ids when `appwidget grantbind` is allowed). Canary: the runtime refuses
`(?U)`; Search builds its index over the Markdown descriptions; a long press on description text and a copy.

**Found on the first runs (real bugs, fixed on this branch):**
1. Rotating to landscape with several days crashed: `IllegalStateException: Size(-7 x 1156) is out of range` in
   `TimeGrid.kt` `HourLabels` (`layout(gutterW, …)`): `measureColumns` returned a negative gutter for a pane laid out
   narrower than its days. Fixed in `:model` (`gutterW` ≥ 0, `RibbonTest`).
2. Back from a breadcrumb or a subtask closed the editor instead of returning (the owner's 2026-11-23 rule): the
   host's `BackHandler` was composed outside the sheet, whose own Back registers inside its layout (later), so it was
   never asked. Fixed: `EditorActions.canGoBack` / `back()`, the handler in the sheet's content
   (`TaskEditorSheetTest.backReturnsToTheTaskTheEditorCameFromBeforeItCloses`).

**Results on `tp-lowend`** (Android 17, 720×1600): the last full run passed 25 of 26 in 68 s of scenarios (≈3 min with
the incremental build, seed and install); the one failure was the calendar drag scenario's own driver, since reworked
(both clocks driven a frame per step) and then green in four consecutive runs of its class. **Not done:** a full green
run after that last change (stopped to save the owner's battery); a run on the owner's phone; a check that the canary
fails when `(?U)` or a custom `Clipboard` is put back (not run: each needs an R8 build).
