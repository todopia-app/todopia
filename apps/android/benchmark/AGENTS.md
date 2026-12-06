# :benchmark

**What:** The macrobenchmarks and the baseline profile generator (spec §12.1, §4.2): a `com.android.test` module that
targets `:app`'s `benchmarkRelease` / `nonMinifiedRelease` build types and runs on a device or emulator. Not part of
`check`: `make bench-android` (apps/android/AGENTS.md "Benchmarks").

**Layer:** outside the layers (`layering.gradle.kts` `testModules`): nothing depends on it except `:app`'s
`baselineProfile(project(":benchmark"))`; it may use `:app` (the target) and `:core :proto :sync :auth` (the seeding).
**May import:** AndroidX test, UiAutomator, benchmark-macro, and the modules above.
**Must not import:** any layer-3+ module, `:feature:*`.

## Invariants

- Journeys (`Journeys.kt`) find things by resource id (the tags `:app` sets), content description and visible text,
  never by pixels; credentials and the server come from instrumentation arguments (`tp.email`, `tp.password`,
  `tp.server`), never from source.
- `SeedTasks` is idempotent and only ever tops the account up (500 "Bench n" tasks).
- Benchmarks run only on a build that is not debuggable (the plugin's `benchmarkRelease`); a debug run skips them.

## Non-obvious facts

- The instrumentation argument `androidx.benchmark.suppressErrors=EMULATOR` is set in the module's `defaultConfig`:
  the budgets are measured on the `tp-lowend` emulator (spec §12.1), so numbers are relative, not a phone's.
- `UiObject2.fling` waits 5 s for a scroll accessibility event the Compose calendar never sends, so the journeys
  inject `UiDevice.swipe` (few steps over a long stretch: the ribbon turns it into a fling).
- A Compose node shows to UiAutomator as a `TextView` / `View` pair: the text is on a child, the click on the parent
  (so `By.text(...).clickable(true)` never matches; click the text node).
- Capture's `CaptureActivity` is exported only in the benchmark builds' manifests (`am start` cannot start a
  non-exported activity); `StartupTimingMetric` gives its first frame, `TraceSectionMetric("capture.start")` its
  `onCreate`. The keyboard-visible time is not a metric (the IME is another process).
- `timeToFullDisplayMs` ends at the end of the frame that carries (or follows) `reportFullyDrawn()`: the app reports
  inside a draw (`:app` `MainShell`, `FullyDrawnReporter`), never between frames, or the metric waits for an unrelated
  later frame (UiAutomator's next poll redraws ~0.8 s later).
- `StartupBenchmark` adds a `TraceSectionMetric` (sum) per `:app` start-path section (`tp.session.open`,
  `tp.session.ready`, `tp.session.start`, `tp.reminders.fires`, `tp.snapshot`); a renamed section must be renamed in
  both. `scripts/android-bench-report.py` prints them under each start row. The calendar's data builds are the trace
  sections `cal.day` / `cal.header` (read them in the Perfetto traces the runs leave).
- A macrobenchmark cold start drops the page cache: the database read is a real disk read, which the prepared store
  overlaps with the activity's start.
