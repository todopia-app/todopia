# apps/android — the native Android client

The Android app of todopia: the same local-first planner as the web, with home-screen widgets and lock-screen
capture. Spec: [docs/specs/2026-11-22-android-design.md](../../docs/specs/2026-11-22-android-design.md); decisions:
[ADR 0043](../../docs/adr/0043-android-client.md) (architecture), [ADR 0044](../../docs/adr/0044-native-sessions.md)
(bearer sessions); plan: [docs/plans/2026-11-22-android.md](../../docs/plans/2026-11-22-android.md).

**Quality bar (owner):** maximum performance (fast on cheap phones; measure against the spec's §12.1 budgets),
maximum stability (never lose unsent edits or captures, no crash from synced data) and every change covered by tests
that fail without it — see the root `AGENTS.md`, "Product quality bar". Before a merge: `make check-android`.

## Toolchain

- JDK 21 (`brew install openjdk@21`), the Android command-line tools (`brew install --cask android-commandlinetools`)
  with `platforms;android-37.2`, `build-tools;36.1.0`, `platform-tools`, `emulator` and an arm64 system image.
- `export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`;
  `local.properties` (gitignored) holds `sdk.dir=/opt/homebrew/share/android-commandlinetools`.
- AGP 9.5 (built-in Kotlin: no `kotlin-android` plugin), Kotlin 2.4, Gradle 9.9 (wrapper), compileSdk 37.2,
  targetSdk 36, minSdk 26. Versions live in `gradle/libs.versions.toml`; conventions in `build-logic/`
  (`todopia.jvm`, `todopia.android.library`, `todopia.android.application`, `todopia.android.compose`,
  `todopia.android.test`, `todopia.android.baselineprofile`, `todopia.android.play`, `todopia.wire`,
  `todopia.serialization`, `todopia.ktlint`).

## Commands (from apps/android)

```bash
./gradlew :sync:test                 # one module's tests (the loop)
./gradlew :app:assembleDebug         # debug APK (talks to http://10.0.2.2:8180, the host's dev server)
./gradlew :app:assembleRelease       # R8 release APK (unsigned unless keystore.properties exists)
./gradlew check                      # every module: ktlint, Android Lint, unit + Robolectric tests
./gradlew ktlintFormat               # fix formatting
```

From the repository root: `make check-android` (the Android gate, not part of `make check`), `make bench-android`
(the macrobenchmarks, below) and `make play-upload TRACK=alpha` (a release to a Play testing track, below).

## Benchmarks (`:benchmark`, `make bench-android`)

`make bench-android` (`scripts/android-bench.sh`, on power only, before a release; the budgets are spec §12.1) needs the
dev server on the host (port 8190; the emulator sees it as `http://10.0.2.2:8190`) with the demo account
(`TP_BENCH_EMAIL` / `TP_BENCH_PASSWORD`), and a device: a running emulator, or it boots the AVD `tp-lowend`
(2 GB RAM, 4 cores, 720×1600, headless) and kills it at the end. In order:

1. **Seed** (`SeedTasks`): tops the account up to 500 scheduled "Bench n" tasks (timed, a few all-day, over ten weeks)
   through the real sync engine run on the device; idempotent (it counts the prefix).
2. **Generate the profile** (`BaselineProfileGenerator` through `:app:generateBaselineProfile`, on the
   `nonMinifiedRelease` build): sign in, scroll the calendar, page the days, switch Day / 2 days / 3 days, the Tasks tab,
   the capture window. The plugin writes `baseline-prof.txt` and `startup-prof.txt` to
   `app/src/main/generated/baselineProfiles/` (committed; R8 rewrites them for the release APK, which carries the
   binary profile and `profileinstaller`). Regenerate when the startup path or the calendar's structure changes a lot.
3. **Measure** on the `benchmarkRelease` build (R8, the profile installed): `StartupBenchmark` (cold and warm, with the
   profile and with `CompilationMode.None`, `timeToFullDisplayMs` = `MainShell`'s report through the
   `FullyDrawnReporter`: the store hydrated and the frame that draws the calendar with its cards; the `tp.*` start-path
   trace sections summed), `CalendarScrollBenchmark` (`FrameTimingMetric` while scrolling, paging and switching the
   view), `CalendarNightBenchmark` (hide the night: the same frames with the account's night 23:00–07:00 switched on by
   `SeedNight` before and off after, and the hold to open: a card rested on the strip until the night opens, then a
   system `input motionevent CANCEL`, so nothing is written), `CaptureStartupBenchmark` (the capture window's cold and warm start, and its `capture.start` trace section).
   `scripts/android-bench-report.py` prints the table against the budgets.

**Last run** (2026-11-23, A5.4; `tp-lowend`, `-gpu host`, 500 tasks, medians over 15 starts / percentiles over all
frames): cold with the profile 586 ms (budget 700; p95 912, one emulator outlier of 15), without it 636, fully compiled
611; warm with the profile 132 ms (budget 200; p95 198), without it 189; capture 347 ms cold / 140 ms warm. Frames
(CPU ms) p95: scrolling the hours 20.6, paging the days 23.9, switching the view 38.1 (budget 16, none > 32).

**The emulator's floor** (same AVD and run, measured by throwaway benchmarks): an empty Compose activity in this app's
process starts in 338 ms cold / 91 ms warm; a 200-row Compose `LazyColumn` scrolls at p95 23.1 ms (p99 35.6, 11 % of
frames over 16.7 ms) and the system Settings list at p95 33.7 ms. The render thread's GL calls cross the emulator's
pipe (`flush commands` + `eglSwapBuffers` ≈ 10–20 ms a frame whatever is drawn), so the frame budget cannot be met on
this AVD by any app: scrolling and paging are at the floor; the view switch (a menu window, then a new set of columns
composed and their text measured) is the one figure above it. Read a run's numbers against the floor, not the budget.

`benchmarkRelease` and `nonMinifiedRelease` are the baseline profile plugin's build types, local only: their
`SERVER_URL` is `-Ptp.devServerUrl` (default `http://10.0.2.2:8190`), their manifests
(`app/src/<type>/AndroidManifest.xml`) allow cleartext to 10.0.2.2 and export `CaptureActivity` (so `am start` can
open it); `release` has none of it. The journeys find things by the resource ids `:app` tags (`calendar`, `tasks`;
`testTagsAsResourceId`), content descriptions and visible text. Credentials and the server come from instrumentation
arguments (`tp.email`, `tp.password`, `tp.server`); nothing is hard-coded in Kotlin.

## Device smoke suite (`make android-smoke`)

The gate before every install on the owner's phone (docs/specs/2026-11-23-android-reliability-design.md §A): the
scenarios of `app/src/androidTest/kotlin/com/todopia/app/smoke/` run on a real Android runtime against the R8 build.
`make android-smoke` (`scripts/android-smoke.sh [-s SERIAL] [Class or Class#method …]`):

1. **Device**: `TP_DEVICE` / `-s`, else the only connected one, else it boots the AVD `tp-lowend` (and kills it). An
   emulator reaches the host's server as `10.0.2.2`, a phone through `adb reverse tcp:8191` (localhost).
2. **Server and account**: `TP_SMOKE_PORT` (8191); when nothing listens there it runs its own server from the checkout
   on `todopia_smoke` (created in the dev Postgres if missing; never the owner's database) and makes the account
   `TP_SMOKE_EMAIL` / `TP_SMOKE_PASSWORD` (default `smoke@todopia.test`) from the captured sign-up mail.
3. **Build**: `:app:assembleSmoke :app:assembleSmokeAndroidTest -Ptp.smokeServerUrl=…`.
4. **Seed**: `:seed:run` (a JVM program on the host, `seed/AGENTS.md`) tops the account up to ≈5 000 tasks shaped like
   the owner's and puts the fixtures back; idempotent, seconds.
5. **Run**: installs both APKs (`pm grant` notifications, `appwidget grantbind` for the widget scenario), lists the
   scenarios, runs them in one instrumentation; a crash ends it, the crashed scenario is recorded with the crash
   buffer and the next round starts after it. Prints the table and every failure's stack retraced (each frame by its
   `r8-map-id` through `mapping/smoke` or `mapping/smokeAndroidTest`). Exit 0 only when all passed.
6. **Expired account** (billing spec §5.4): `ExpiredSmokeTest` runs last, in a round of its own, with the account's
   access ended by the server's dev-only `worker dev-billing-set --email … --access-until <an hour ago>` on
   `TP_SMOKE_DATABASE_URL`, and given back (`--access-until none`) after it and on exit: the strip, a refused completion
   with its notice, New task opening no field, a task still opening to read.

**The `smoke` build type** (`app/build.gradle.kts`): `initWith(release)` (R8, resource shrinking, the same rules), id
suffix `.smoke` (installs beside the owner's app, its own data), the debug key (the test APK must share the
signature), `SERVER_URL` from `-Ptp.smokeServerUrl` (default `http://10.0.2.2:8191`), cleartext to 10.0.2.2 / localhost
(`src/smoke/`), `testBuildType = "smoke"`. AGP shrinks the test APK against the app's mapping
(`proguard-smoke-test.pro`: rules for the test APK only).

**What the app keeps for its tests** (`build-logic/.../SmokeKeepRules.kt`): the test APK carries only the tests and the
test libraries; what they share with the app (Compose, androidx.tracing, coroutines, the lifecycle) is the app's, which
R8 shrank for its own use. `trace<Variant>TestReferences` runs R8's `tracereferences` over the test APK's classes against
the app's and hands the `smoke` variant exactly the members the tests reference (≈1 500 lines of generated rules, no
hand-written keep rule); the app's own code and everything else shrinks as in `release`. Rules are kept without
`allowobfuscation` (R8 synthesizes `DefaultImpls` methods whose mapping the test APK cannot apply), and a kept part of a
Kotlin multifile facade (`CollectionsKt__IterablesKt`) keeps its facade's package (else `IllegalAccessError`).

**Why in-process** (spec §A [agent]): the Compose test rule drives the app inside its own process through semantics
and touches it dispatches itself; nothing goes through the shell's input injection, which a Xiaomi phone refuses
without "USB debugging (Security settings)". UiAutomator from another process would need that toggle.

Scenarios find things by the app's string resources (any locale), roles, test tags and accessible names, never by
pixels; fixtures are the seed's "Smoke …" tasks at the top of the Inbox. The suite is not part of `check`.

## Publishing to Google Play (`make play-upload TRACK=…`)

Releases reach Play's testing tracks through the Play Developer API, not the Console: the Gradle Play Publisher plugin
(`com.github.triplet.play`, pinned in `gradle/libs.versions.toml`, applied by the `todopia.android.play` convention;
the `play {}` block of `app/build.gradle.kts`).
Only the `release` variant publishes (`smoke` and the profile builds have no publish tasks); the default track is
`alpha` (the closed test "Closed testing - Alpha"), status `completed`, a versionCode Play already has fails the upload.
Without a service account key nothing changes for a build: the plugin's tasks exist and fail asking for credentials.

**The one-time setup (owner):** in Google Cloud, a project → enable the "Google Play Android Developer API" → a service
account (no Cloud role needed) → Keys → a JSON key, saved as `apps/android/play-service-account.json` (gitignored; or
anywhere, with `TP_PLAY_SERVICE_ACCOUNT=<path>`). In the Play Console → Users and permissions → Invite new users →
the service account's e-mail (`client_email` in the key) → App permissions → `app.todopia` with only "Release apps to
testing tracks" and "Manage testing tracks and edit tester lists"; no account permissions, no production rights. The
upload key (`keystore.properties`) signs the bundle as for a manual upload. The very first upload of an app cannot go
through the API (done: 1.0.0 and 1.0.1 were uploaded in the Console).

**Each release:** bump `tp.versionCode` and `tp.versionName` (`gradle.properties`), write the release notes
(`app/src/main/play/release-notes/<language>/default.txt`, or `<track>.txt` for one track; 500 characters at most),
commit, then from the repository root:

```bash
DRY_RUN=1 make play-upload TRACK=alpha   # the plan (app, version, track, notes, keys), nothing built or uploaded
make play-upload TRACK=alpha             # the four release gates (check-android, test-android-sync, android-smoke, bench-android), then the upload
```

`scripts/android-play-upload.sh` refuses without a track, refuses `production` (a Console step), refuses a dirty tree
(what ships is what is committed; `bench-android` regenerates the baseline profile, so commit it and rerun with
`SKIP_GATES=1`, which skips the gates only when they passed on that very commit). An agent asks the owner before a
real upload, as before any push or deploy.

**The store listing** can live in `app/src/main/play/listings/<language>/` (`title.txt`, `short-description.txt`,
`full-description.txt`, `graphics/phone-screenshots/1.png`, …; the plugin's layout): `./gradlew
:app:bootstrapReleaseListing` downloads the live listing there (it first empties `app/src/main/play/`, release notes
included: restore them from git), `./gradlew :app:publishReleaseListing` uploads it. It is not part of
`make play-upload`, and the listing is not in the repository yet (the maintainer's notes hold it).

## Layering

`core · proto` (1) → `sync · auth · ui` (2) → `model` (3) → `commands` (4) → `components` (5) → `feature/*` (6) →
`app` (7). `feature/covers` is the cover picker the app hosts (list covers, 2026-11-23). The table is `layering.gradle.kts`; the build fails on a violation or on a module missing from it.
Features never depend on features: they meet in `:app` (navigation, intents by action string).

## Invariants

1. **The store is main-thread confined.** `Engine` (the store) is read and written on the main thread only;
   hydrate, persistence, network decoding and search index building run on background threads and hand results back.
2. **The UI never waits on the network or the disk** for user data (root invariant 1).
3. **Every data change is a command's mutations** through `Runner` → `Engine.mutate` (root invariants 2–4).
   No feature writes the store or calls a sync endpoint.
4. **Pure modules stay pure:** `core`, `proto`, `sync`, `auth`, `model`, `commands` import no `android.*`, read no
   wall clock or default zone directly (an injected `Clock` / `ZoneId`).
5. **Ports are faithful:** a Kotlin file that ports a web or server file names it in its header; shared corpora under
   `proto/testdata/` bind both; a rule that changes there changes here in the same change.
6. **The capture window never reads user data** (it shows over the lock screen) and loads no Compose, no store and
   no network in its start path.
7. **Gestures write the store once, on the drop**; a drag moves its ghost by `graphicsLayer` only (root invariant 12).
8. **A failure is caught at a seam only** (docs/specs/2026-11-23-android-reliability-design.md §B): a feature's
   background job (a supervised scope whose `CoroutineExceptionHandler` calls `Faults.isolate`, or `Faults.guard`
   around a loader), a command's computation (`Runner`), and the crash journal's handler. There the failure is reported
   (`:core`'s `Faults`, the app's journal) and the feature degrades (search unavailable, a cover in its colour, a silent
   sound); a `CancellationException` and a VM error (`Faults.isFatal`) always pass through. Nowhere else: no
   `runCatching` or `catch (Throwable)` around feature code, no wrapper around composition or event handlers (the device
   smoke suite covers those). Everything else that throws is a crash, which the journal records.

## Non-obvious facts

- **The launcher label is Todopia** (`app_name`), capitalised under the icon although the brand is todopia
  everywhere else; iOS shows the same (ADR 0041 amendment).
- **The crash journal** (`:app` `journal/`, reliability spec §C): every crash and isolated failure is a text file in
  `Android/data/<package>/files/journal` (pullable by `adb` on a release build), one `tp-journal` logcat line, the
  last 50 entries / 1 MB; Settings → About → Error journal shows them. R8 names every frame of a minified build
  `r8-map-id-<id>` (the `SourceFile` attribute is not kept, `LineNumberTable` is); every minified variant archives its
  mapping at `apps/android/mappings/<id>/mapping.txt.gz` (gitignored, outside `build/`, the newest 20) after packaging
  (`todopia.android.mappings`, `archive<Variant>Mapping`); `scripts/android-crashes.sh [-s serial] [-p package]`
  pulls the journal and retraces each entry with its own mapping.

- Wire generates `todopia.sync.v1.List`; import it as `import todopia.sync.v1.List as PbList` where
  `kotlin.collections.List` is in scope. `google.protobuf.Timestamp` is `com.squareup.wire.Instant`
  (= `java.time.Instant`), `FieldMask` is `com.squareup.wire.FieldMask`.
- AndroidX libraries of late 2026 require compileSdk 37.1+: `Sdk.COMPILE = 37`, `Sdk.COMPILE_MINOR = 2`
  (`build-logic/src/main/kotlin/Catalog.kt`).
- Plugins are applied only through `build-logic` conventions (a plugin applied by id in a module's build file is not
  on the right classloader: Wire needs KGP's classes).
- Kotlin compiles in-process (`gradle.properties`): parallel worktrees each run one JVM.
- The baseline profile plugin makes its build types after the DSL is final: `:app` names their manifests and sets
  their `SERVER_URL` on the variant (`androidComponents.onVariants`), not in `buildTypes`/`sourceSets`.
- `UiObject2.fling` waits 5 s for a scroll event the Compose calendar never sends: the journeys inject
  `UiDevice.swipe` instead.
- **Never hold a reference to a local function in `rememberUpdatedState` or another structural-equality state**:
  `::update` of a local `fun update()` equals every other `::update`, whatever the closure captured, so the state keeps
  the first one and the code runs the first composition's values forever (the Tasks drag lifted the wrong row this way).
  Hold callbacks by identity (`mutableStateOf(value, referentialEqualityPolicy())`, `:feature:tasks`'s `rememberLatest`)
  or pass a lambda. (A composable parameter is not affected: a child given `::submit` gets the new one.)
- JVM tests read the repository root from the system property `tp.repoRoot` (set by the conventions).
- A runaway unit test ends itself (`build-logic/.../UnitTests.kt`): its worker exits on the first OutOfMemoryError
  (`-XX:+ExitOnOutOfMemoryError`), and a test task fails after 10 minutes. A test that swallows an OutOfMemoryError
  (`runCatching` does) keeps a full heap thrashing, and the JVM then ignores SIGTERM, the only stop Gradle sends.
  On 2026-11-23 a worker left by a killed run burned every core this way for 8 h. A worker that still hangs needs
  `kill -9`. After a session's Gradle work, check `pgrep -fl GradleWorkerMain`.
