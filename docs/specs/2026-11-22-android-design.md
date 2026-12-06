# Android client — native app, home-screen widgets, lock-screen capture

Requested by the owner on 2026-11-22 ("a native Android app: as performant and light as possible, fast on cheap
devices, fast animations, as stable as possible with maximum test coverage, high code quality; widgets like
TickTick's but more convenient, customised and polished, in the app's theme, for a day or several days; a widget to
create a task straight from the lock screen, as fast as possible"). The owner went to sleep and delegated every
decision: the questions were asked in the chat with a default each, and the work proceeds on the defaults.
**Status:** implemented on `android/foundation` (worktree `../todopia-android`), whole-branch Opus reviews done and fixed; awaiting the owner's check and merge ([plan + as-built](../plans/2026-11-22-android.md#as-built-deviations)).
Decisions marked **(owner)** are the owner's words. **[agent]** marks every call made without the owner, with why and
what it costs if wrong, for the owner to check in the morning.

## 1. Intent

todopia is calendar-first and local-first: the web client reads and writes an in-memory store synchronously and
a sync engine exchanges Protobuf mutations and deltas with the Go server (foundation spec §3, §6). The foundation
reserved the seams for native clients from day one: a language-neutral Protobuf wire format, bearer tokens from the
session table, `apps/android` in the repository layout (foundation §4, §14).

The Android client brings the same planner to the phone in the owner's words: **instant** (the UI never waits, every
animation short), **light** (small APK, small memory, fast cold start on a cheap phone), **stable** (the domain and
sync logic is pure Kotlin under JVM tests, ported test-for-test from the web and the server, bound by the same shared
corpora), and **in the app's theme** everywhere, widgets included. Two things are its own and not the web's:
**home-screen widgets** that show the plan of a day or several days, and **capture from the lock screen** in a
fraction of a second.

## 2. Goals, non-goals, anti-goals

**Goals (v1, this branch)**

- Sign in with email + password (sign up with the 6-digit code, reset) and with Google / GitHub / LinkedIn through
  the browser; sign out the local-first way (ADR 0003); delete the account in the app (Play policy).
- The same sync protocol as the web (version 6): bootstrap, live deltas over the WebSocket, the outbox, per-entity
  rebase, offline edits that survive process death, HTTP fallback.
- **Calendar** — Day, 3 days and Week; timed cards in the time grid, the all-day lane, the now line, the day progress
  ring, weekend highlight; horizontal paging by the view's span, vertical scroll, pinch zoom of the time axis;
  long-press to lift a card and move it, its edges to resize it, long-press on an empty slot to draw a new task.
- **Tasks** — the sidebar as a screen: Inbox and the nested coloured lists with their tasks, grouping by List / Tag /
  Priority, "Completed (N)", subtasks to 10 levels, notes, won't do, backlog, trash (restore, delete forever, empty).
- **Task editor** — a compact sheet (checkbox | schedule | flag, title, description, subtasks, list, tags) that
  expands to full screen; the schedule panel (presets, month grid, time range, all-day, repeat, reminders);
  repeating tasks with "only this / all future / all unfinished".
- **Search** over titles and descriptions with `#tag`.
- **Undo** of every data command (a snackbar after destructive ones, and an undo / redo action).
- **Every theme** of the web (15 ids) with its colours, list palette, shapes and font; Single theme or Match system,
  synced through `user_settings` like the web.
- **Reminders** fired locally by the device (§11).
- **Widgets** (§9): *Day* (one day's agenda), *Days* (an agenda over 2–7 days), *Week* (columns of days),
  *Quick add*; all themed, configurable and resizable.
- **Lock-screen capture** (§10): a Quick Settings tile, the Quick add widget (lock-screen widget where Android allows
  it), a launcher shortcut and an optional ongoing notification, each opening a capture window over the lock screen
  that writes to Inbox.
- A release build ready for Google Play: AAB, R8, a baseline profile, signing from local properties, the store
  listing, privacy policy and data-safety answers drafted (§13).

**Non-goals (v1)** — each is a seam, not a refusal:

- Uploading attachments or recording voice notes (attachments are shown as chips that open the file; ADR 0022's
  upload queue comes in a later round) **[agent]** — cost if wrong: one round of work, nothing to undo.
- Picking task covers (a cover is shown on the editor strip only) **[agent]**.
- Multi-selection, duplicate by drag, the command palette, key sequences. A hardware keyboard gets the obvious keys
  (`c`, `⌘Z`) only.
- Drag between the calendar and the task list on a phone (they are not on one screen); dates are set in the editor.
  A tablet two-pane layout is a later round.
- Push (FCM) and the server's reminder queue for Android: reminders are local (§11).
- The archive of closed tasks older than 90 days (ADR 0014): v1 searches what the bootstrap brings **[agent]** —
  cost: an old done task is not found on the phone; the seam is the `archive` table (§5.3).
- The motto line, cursor size (no pointer on a phone), the theme pointers.

**Anti-goals**

- Never wait on the network for reading or writing user data (invariant 1).
- Never write the store except through a command's mutations (invariants 2–4).
- Never show the user's data over the lock screen: the capture window writes, it never reads.
- Never a heavy framework where a few lines do: no Material, no DI framework, no Room, no image library, no
  navigation library in v1 (§4.2).
- No "for now" divergence from the web's semantics: where the web and server define a rule (sort keys, recurrence,
  reminders, trash), the Kotlin port is bound by the same corpora and tests.

## 3. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Kotlin + Jetpack Compose (foundation, no Material) + RemoteViews widgets**, the web's engine ported to pure Kotlin modules | Compose is the platform's UI toolkit, fast with a baseline profile and R8; foundation-only keeps the APK small and the look ours; pure-JVM domain/sync modules test in seconds without a device | **chosen [agent]** |
| B | Kotlin + Android Views | Lightest runtime and fastest cold start, but a hand-made calendar, sheets and animation code are far more code to keep correct; slower to evolve | rejected; Views are used only where they win — the capture window and widgets |
| C | A cross-platform shell (WebView of the SPA, or Flutter / React Native / Compose Multiplatform for iOS too) | One codebase for iOS later; but a WebView is not native or instant on a cheap phone, Flutter and RN add a large runtime, and none of them gives native widgets or a lock-screen window | rejected (the owner asked for native and light) |

Within A, the domain and sync layers are pure Kotlin/JVM (no Android imports), so they are portable to Kotlin
Multiplatform for an iOS client later without a rewrite (a seam, not built).

## 4. Architecture

### 4.1 Modules and layering

`apps/android/` is one Gradle build. Layers mirror the web's (root `AGENTS.md`): a module depends only on modules in
lower layers; features never depend on each other. The table lives in `apps/android/layering.gradle.kts` and the
build fails on a violation (`./gradlew checkLayering`, part of `check`).

```
7 app                      :app (Application, MainActivity, navigation, the object graph, manifest wiring)
6 feature/*                :feature:calendar :feature:tasks :feature:editor :feature:search
                           :feature:account :feature:capture :feature:appwidget :feature:reminders
5 components               :components   (shared composite UI: TaskRow, ListRow, ScheduleChip, sheets)
4 commands                 :commands     (registry, runner, undo/redo — pure Kotlin)
3 model                    :model        (domain: rules, schedule, recurrence, repeat, reminders, calendar layout,
                                          sidebar rows, search — pure Kotlin)
2 sync · auth · ui · platform
                           :sync (engine, rebase, outbox, transport, persistence — pure Kotlin)
                           :auth (account HTTP client, session — pure Kotlin)
                           :ui   (design system: tokens, themes, type, icons, primitives — Android)
                           :platform (Android adapters: SQLite driver, connectivity, clock, haptics, sound)
1 core · proto             :core (ids, sort keys, time helpers — pure Kotlin), :proto (Wire-generated wire types)
```

Pure-Kotlin modules (`core`, `proto`, `sync`, `auth`, `model`, `commands`) use the `kotlin("jvm")` plugin: no Android
SDK on their classpath, unit tests on the JVM in seconds. `:benchmark` (macrobenchmark + baseline profile) is a test
module outside the layers.

### 4.2 Libraries (the whole list)

Kotlin 2.4, AGP 9.5 (built-in Kotlin), Gradle 9.9, JDK 21 toolchain, compileSdk 37, targetSdk 36, **minSdk 26**
(Android 8.0: `java.time` without desugaring; ~97 % of active devices) **[agent]**.

| Need | Library | Why this one |
|---|---|---|
| Wire format | **Wire 7** (Square), generated in Gradle from `proto/` | Idiomatic Kotlin data classes, small runtime; generation reads the repository's `proto/` directly, so there is no checked-in Kotlin to drift (ADR 0043) |
| UI | Compose BOM (runtime, foundation, ui, animation), activity-compose, lifecycle-runtime-compose | Platform toolkit; **no Material 3** — the design system is ours (Loam and its themes), and Material adds size we would override anyway |
| Network | OkHttp 5 (HTTP + WebSocket) | The standard, used on the JVM in tests too |
| JSON (auth API) | kotlinx.serialization | Type-safe, small; the sync wire is Protobuf |
| Persistence | androidx.sqlite (`SQLiteDriver`): the framework driver on Android, the bundled driver in JVM tests | Real SQLite in JVM tests; no Room, no annotation processing |
| Concurrency | kotlinx.coroutines | Background hydrate, persistence writer, timers |
| Widgets | androidx.core-remoteviews (`RemoteViewsCompat`) | Collection widgets without a `RemoteViewsService` on every API level |
| OAuth | androidx.browser (Custom Tabs) | The system browser, as the providers require |
| Start-up | profileinstaller + baseline profile | Compose's main cost on a cheap phone is JIT; a profile removes most of it |
| Fonts | ui-text-google-fonts (downloadable fonts) | A theme's font costs 0 bytes of APK; the system font until it arrives (§8.4) |
| Tests | JUnit 4, kotlin-test, Robolectric, compose-ui-test, androidx.test, macrobenchmark | One runner everywhere (Robolectric needs JUnit 4) |

No DI framework (a hand-written `AppGraph` with lazy fields), no navigation library (a small typed back stack), no
image library (covers and attachment previews go through OkHttp's cache and `BitmapFactory` with sampling).

### 4.3 Threading model

The web is single-threaded; the Android client keeps that model for the store: **the engine and the store are
confined to the main thread.** Commands run on the main thread and apply their mutations synchronously (the
optimistic apply is a map update and a rebase of the touched entities — microseconds). Everything slow is off the
main thread and hands its result back:

- **Hydrate** (process start): a background coroutine reads SQLite into fresh maps, then the main thread swaps them in.
- **Persistence**: changes are queued and written by one background writer in one transaction per frame (16 ms
  coalescing, like the web's per-frame flush); flushed at once on `onStop` and `onTrimMemory`.
- **Network**: OkHttp threads decode frames off the main thread; the decoded message is posted to the main thread.
- **Search** builds and queries its index on a background thread.

The store exposes plain listeners and a revision counter per entity kind; `:ui` adapts them to Compose state, so
a composable that reads tasks recomposes when the task revision moves and not otherwise. Selectors (a day's items, a
list's rows) are memoised on the revisions they read.

### 4.4 Data flow (one edit)

```
tap ✓ → command task.toggleDone (main) → mutations → engine.mutate
      → visible store updated (sync)  → revision++ → Compose recomposes the row (same frame)
      → outbox row + entity rows queued → writer thread → SQLite (next frame)
      → transport sends Push → PushResult ack → Delta → confirmed row replaced, pending re-applied
      → widgets and reminders recompute (debounced 500 ms, off the frame)
```

## 5. Sync client

### 5.1 Port of the web engine

`:sync` is a port of `web/src/lib/sync/engine.ts`, `rebase.ts`, `outbox.ts` and `transport.ts`, preserving their
semantics exactly (the reference: `.superpowers/android/ref-sync-protocol.md`, and the files themselves):

- per kind a `confirmed` map (server rows with their rev) and a `visible` map = `rebase(confirmed, acked + outbox)`;
- `mutate` is synchronous: validate, append to the outbox, recompute the touched entities, emit, pump;
- push batches of ≤ 100 mutations and ≤ 1 MiB, one in flight; resend unacked on reconnect;
- results by `client_mut_id`: ack keeps masking until the cursor reaches it; reject rolls back and is reported;
- deltas: drop stale, restart on a gap, replace confirmed rows with the full post-image (ADR 0001), tombstone purges,
  stop masking a mutation whose own change arrived, cursor monotonic, prune acked;
- bootstrap replace keeps the outbox; bootstrap on first start, on `ResetRequired` / 409, and when the known kind set
  changes (`kinds:<ws>` meta, the web's `SNAPSHOT_SHAPE`);
- batch RESTORE / PURGE overlay every confirmed row of the batch (ADR 0016);
- the UUIDv7 generator is monotonic and floored to the newest restored outbox id (outbox order after restart).

What the web needs and a single native engine does not is left out: tombstone rev guards against other tabs,
`archiveGen`, Web Locks (ADR 0002's cross-tab risk does not exist here). The archive pull (ADR 0014) is not in v1.

### 5.2 Transport

The web's state machine, timers included: Hello `{protocol_version: 6, client_id, [{workspace_id, since}]}`,
HelloAck within 10 s, an application `Ping` every 25 s (the server's 60 s read deadline is reset only by frames),
dead after 60 s without a frame, a push without a result for 60 s reconnects, backoff `min(30 s, 0.5 s·2ⁿ)·(0.5..1.5)`
reset after 10 s stable, HTTP fallback after 3 WebSocket failures (`/sync/pull` every 5 s, WebSocket retried each
minute), halt on upgrade-required / 426 and on 401 / 403 / 404 / close 4401 (session lost). Android adds: pause the
socket when the app has been in the background for 30 s and nothing is pending, reconnect on foreground and on
connectivity regained (`ConnectivityManager` callback) **[agent]** — the web keeps a tab's socket open; a phone must
not hold a radio awake. Pending mutations made in the background (capture, widget checkboxes, notification actions)
are pushed by a short expedited job (WorkManager is not used; a foreground-less `JobScheduler` job with a network
constraint, a few lines).

Every request carries `Authorization: Bearer <token>` and `X-TP-Protocol: 6`; no `Origin` header (§6).

### 5.3 Persistence (SQLite, `todopia.db`, WAL)

```
entity  (kind INTEGER, id TEXT, data BLOB, rev INTEGER, PRIMARY KEY (kind, id)) WITHOUT ROWID
outbox  (client_mut_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, data BLOB NOT NULL) WITHOUT ROWID
meta    (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID     -- client_id, cursor:<ws>, kinds:<ws>, account
archive (seam, not created in v1)
```

`data` is the Protobuf bytes of the confirmed row (or of the mutation). Hydrate reads everything once; the store is
the only reader afterwards. One writer thread; `synchronous=NORMAL`. A schema version in `PRAGMA user_version`; a
version the app does not know (a downgrade) wipes the database and bootstraps again (the server is the authority).

## 6. Server changes (ADR 0044)

Additive and small, in the blocks that already own them (the full study: `.superpowers/android/ref-auth.md`):

1. **Bearer tokens.** `identity/session.Middleware` reads `Authorization: Bearer <token>` first; when the header is
   present it is authoritative (a bad bearer is unauthenticated, no cookie fallback) and no cookie is ever set for
   it. Same `Resolve`, same sliding expiry, same hub registration and 4401 revocation. `Info.Bearer` records it.
2. **Token issuance.** Sign-in, sign-up verify and reset confirm answer `Me + {"token": …}` and set no cookie when the
   request carries `X-TP-Client: native`. That header also replaces the `Origin` check on `/api/auth/*` and on the
   other three Origin-guarded routes when the request is bearer-authenticated: a browser cannot send a custom header
   cross-site without a CORS preflight the server never answers, and a bearer is not ambient. Web responses are
   unchanged byte for byte.
3. **OAuth from a Custom Tab.** `GET /api/auth/oauth/{p}/start?intent=signin&client=native&challenge=<S256>`
   records the app's PKCE challenge in the flow cookie and asks the provider for its account chooser
   (`prompt=select_account`, Google and GitHub); the callback then sets no session cookie and redirects to
   the configured `TP_NATIVE_REDIRECT_URI` with a one-time `code` (or `error`). In production that is the verified
   Android App Link `https://todopia.app/api/auth/oauth/native` (https on the public origin, enforced at start-up;
   the server serves `/.well-known/assetlinks.json` from `TP_ANDROID_APP_LINKS` and a static "Return to the todopia
   app" page at that path); a custom scheme such as `com.todopia.app:/oauth` is allowed in development only (any
   app can claim one, RFC 8252 §8.1); empty = native OAuth off. `POST /api/auth/oauth/exchange {code, verifier}` deletes the
   handoff row (single use, 60 s), checks `sha256(verifier) == challenge` in constant time, creates a session and
   returns `Me + token`. Migration: `auth_handoff (code_hash PK, user_id, challenge, expires_at)`, cleaned by
   `worker prune` and by account deletion. Linking a provider from the app is not in v1.

Tests: Go unit tests for the middleware and the handlers, integration tests for the handoff (single use, expiry,
wrong verifier, deleted account), and the existing account-deletion test extended to the new table.

## 7. Domain port (`:core`, `:model`, `:commands`)

Ported from the web, file by file, with their tests (the reference: `.superpowers/android/ref-domain.md`):

- `core/order.ts` (base-62 fractional keys, `evenKeys`), `model/order.ts` (`keyForDrop`, rebalance, ADR 0006);
  `core/id.ts` (monotonic UUIDv7) and the UUIDv5 link id with the shared Go/TS vector.
- `model/schedule.ts`, `task.ts`, `backlog.ts`, `note.ts`, `subtasks.ts`, `reminders.ts`, `settings.ts`, `list.ts`,
  `tag.ts`, `task-tag.ts`, `trash.ts`, `header-order.ts` — the mutation builders and client rules.
- `model/recurrence.ts` and `repeat.ts` against `proto/testdata/recurrence/{parse,expand,occurrences}.json`; the
  attachment references against `proto/testdata/attachments/refs.json`. A corpus case that fails fails the build.
- The reminder fire time from the **server's** `planner/series/fire.go` (the web never computes it), against its Go
  vectors re-expressed as a Kotlin test table and `occurrences.json` (§11).
- `model/calendar.ts` (`dayItems`, `layoutDay`, `layoutHeader`, `headerOrder`, occurrences), `ribbon.ts`,
  `calendar-view.ts`, `core/time.ts` formatting (`formatTimeRange` drops a repeated AM / PM).
- `model/sidebar.ts`, `sidebar-view.ts` (rows, grouping, Completed (N), hide scheduled by default).
- `commands/runner`, `invert.ts` (inverse from the pre-image over the pure rebase), coalescing (ADR 0008), and the
  command definitions of §2's goals with the web's ids (`task.toggleDone`, `task.setSchedule`, `list.create`, …).
  The registry is the only way the UI changes data (invariant 2); a setting is a command.

`java.time` stands in for Temporal: `ZonedDateTime.ofLocal(ldt, zone, null)` is "compatible" disambiguation. Device
tzdata may differ from the server's for a few zones (ADR 0018's caveat); the corpora use zones where they agree.

## 8. UI

### 8.1 Navigation (phone)

```
┌──────────────────────────────┐  Top bar: month label · view switch (Day / 3 days / Week) · Today · search
│ Nov 2026      ▢ 3d   Today 🔍 │
├────┬─────────────────────────┤  Date row (weekday, number, progress ring), all-day lane (resizable)
│    │ MON 23  TUE 24  WED 25  │
│ AD │ ▬▬ Trip ▬▬▬▬▬▬▬▬▬       │
├────┼─────────────────────────┤
│ 9  │ ▌Standup                │  Time grid: cards with the list's colour edge, the now line
│ 10 │ ▌Design review  ▌Gym    │
│ 11 │ ━━━━━●━━━━━━━━━━━━━━━━ │
├────┴─────────────────────────┤
│  Calendar     Tasks     ＋   │  Bottom bar: two destinations and New task
└──────────────────────────────┘
```

Two destinations — **Calendar** (home) and **Tasks** (the sidebar as a screen) — and **＋** (new task: on the shown
day in Calendar, in the shown list in Tasks). Search opens from the top bar; Settings, Backlog and Trash from the
Tasks screen's menu. Predictive back, edge-to-edge, the IME inset handled. **[agent]** — a bottom bar keeps both
surfaces one tap away on a phone; the web's right sidebar has no room beside a 360 dp calendar.

### 8.2 Calendar

Port of the web's geometry (the reference: `.superpowers/android/ref-themes-ui.md` §3): gutter 56 dp (the web's
84 px is for 13 px labels on a desktop; a phone's narrow columns need the room) **[agent]**, 1 dp/min by default
(pinch 0.25–4, kept per device), date row, all-day lanes of 28 dp, the cascade layout of overlapping cards, header
bars, the now line, the day progress ring, weekend highlight; a card's title in 600 weight, its time range without a
repeated AM / PM, the short-card rules by height.

Drawing: the grid (hour lines, day separators, weekend wash, the now line) is drawn in one `drawBehind`; cards are
lightweight composables placed by a custom `Layout` from the pure layout functions; a gesture's ghost moves by
`graphicsLayer` translation only — no recomposition and no store write until the drop (invariant 12). Paging: a
horizontal pager of spans (the view's day count) with a fling that snaps to a span; vertical scroll shared across
pages; the scroll position restored per device.

Gestures (touch, the web's M3b touch model): tap a card → compact editor; tap its checkbox → complete; long-press a
card → lift (haptic) → drag to move in 15-minute steps (5 with a second finger held **[agent]**), across days with
edge paging; the lifted card shows top and bottom handles to resize; long-press an empty slot → a draft of the
default duration that the same drag extends → release opens the editor with the title focused; tap an empty all-day
cell → an all-day draft. One command per drop (`task.setSchedule` / `task.headerMove`).

Hide the night (the web's [spec](2026-11-30-hide-night-design.md), ADR 0056; ported 2026-11-30, [plan](../plans/2026-11-30-hide-night-android.md)):
the grid places everything on the piecewise time axis (`:model` `view/TimeAxis.kt`, the shared corpus
`proto/testdata/time-axis/`), the collapsed night a 24 dp strip with per-day counts and the gutter label, open by a tap,
the open night's handles (15-minute steps, one `calendar.nightHours` per release) and collapse button always shown (no
hover on a phone), a drag resting 600 ms on a strip opening it under the gesture, `keepOutOfNight` on every proposal,
"Show in the calendar" opening it for a hidden task; Settings → Calendar has the switch and From / To. The home-screen
widgets keep the full day.

### 8.3 Tasks, editor, search, settings

- **Tasks**: the web sidebar's rows (lists with their tasks inline, collapsible, nested, coloured), grouping from the
  ⋯ menu, hide scheduled tasks by default, Completed (N), long-press a row to drag it within or across lists (one
  `task.move`), swipe a row: right completes, left schedules (opens the date panel) **[agent]**.
- **Editor**: a bottom sheet in the compact form (the web popover's anatomy) that drags up to full screen; the
  description is edited as Markdown text and rendered (headings, emphasis, lists, checkboxes, links, tables as text,
  `att:` chips) when not focused **[agent]** — TipTap is a browser editor; a native rich editor is a later round.
- **Search**: a full-screen field over an in-memory index (title, description, tags), results as task rows, `#tag`.
- **Settings**: Appearance (theme, Single / Match system), Calendar (week start, time format, default duration,
  highlight weekends, day progress), Tasks (hide completed, hide notes, title case), Reminders (defaults, exact
  alarms, notifications), Completion (sound, celebrations), Widgets & lock screen (add the QS tile, the ongoing
  notification), Account (email, sign out, sign out everywhere, delete account), About.

### 8.4 Design system and themes

`:ui` holds the tokens of every theme as Kotlin values (from the web's CSS; the reference has every colour): core
colours, the eight list hues (surface / ink), shapes (`radius-control`, `-card`, `-check`, `-menu`), card edge and
shadow, won't-do opacity. A theme is data; components read tokens only. Fonts are downloadable Google Fonts per theme
(Inter, Literata, Rubik, Nunito Sans, Lora, IBM Plex Sans, Shantell Sans, Source Serif 4 (PT Serif until 2026-11-28, ADR 0048), Merriweather, Philosopher,
Fira Sans, Alegreya Sans, Geist, Commissioner), the system sans / serif until a font arrives or where Google Play
services are missing **[agent]** — bundling fourteen font families would add megabytes. Icons are the web's Feather
set as vector drawables. Interface text 15 sp, titles 18 sp, touch targets 44 dp.

Motion: everything ≤ 200 ms on the emphasis easing (the web's `cubic-bezier(.165,.84,.44,1)`); press feedback in the
same frame; the completion moment ≤ 360 ms — the check draws in 150 ms with a spring on the box and a burst tinted
with the theme's brand; every theme with a moment of its own (the web's `--moment`: snow, blot, petals, sparkle, leaves,
glow, compass, latte, oil, meteor, ghost, fireflies, glitch) plays it instead of the spring and the burst, over the page
for the web's 540 ms (owner 2026-11-23: each theme's moment, as on the web); system "remove animations" turns them off.
The completion sound plays the user's choice (Bubble / Glass / Off), replaced by the shown theme's own voice unless Off,
and the day-closed fanfare while Celebrations are on: the web's synths rendered on the device once per pitch, Christmas's
recorded bells bundled (27 KB); silent while the ringer is on vibrate or silent.

## 9. Widgets

All widgets are RemoteViews (fast to update, no Compose in the launcher process), drawn in the theme the app shows
(or a theme picked per widget), with a background opacity and a text size in the configuration screen. A tap on a
task opens it in the app; a tap on its checkbox completes it in place (API 31+ check responses; a broadcast below).

| Widget | Default size | Content |
|---|---|---|
| **Day** | 4×2, resizable to 2×2 – 5×6 | Header: weekday + date, the day progress ring, ＋. All-day items, then timed items in time order with time ranges and the list's colour edge; done items faded; a scrolling list; "Nothing planned" with ＋ when empty. Configurable day: Today (default) or Tomorrow |
| **Days** | 4×3 | The agenda of 2–7 days (default 3) grouped under day headers, the same rows |
| **Week** | 4×2 | 3, 5 or 7 day columns side by side, each with its date and up to as many chips as fit (time + title, the list colour); a tap on a column opens the calendar on that day |
| **Calendar** | 4×4, any size from 2×2 | The app's time grid: Auto (by width) or 1–7 day columns, hour bands from the hour before now ("Earlier" folds the rest), cards with the cascade, all-day lanes, the now line; ‹ › Today and a day-count chip; a card's tap opens a sheet over the home screen that moves (drag, shifts, day arrows), stretches (grips), completes and opens the task, an empty hour adds one there ([spec](2026-11-25-android-calendar-widget-design.md)) |
| **Quick add** | 1×1 and 4×1 | A ＋ (1×1) or a field-like pill "Add a task…" (4×1) that opens the capture window; lock-screen category where the launcher supports it |

Updates: after any data change (debounced 500 ms while the app runs), at local midnight and on time / zone changes
(one inexact alarm), when the app starts, and Android's 30-minute minimum period as a safety net. A widget update in a
cold process hydrates the store in the background (`goAsync`) and builds the views; the target is ≤ 50 ms warm.

## 10. Lock-screen capture

Android does not put third-party widgets on a phone's lock screen except in its newer hub mode (Android 16 QPR2+,
while charging) and on tablets; it does allow a **Quick Settings tile** and activities that **show when locked**.
So capture has four entry points, all opening the same window:

1. A **Quick Settings tile** "New task" — reachable from the lock screen with one swipe; Settings offers to add it
   (`requestAddTileService`, API 33+).
2. The **Quick add widget** — on the home screen, and on the lock-screen hub where the system shows widgets.
3. A **launcher shortcut** (long-press the icon → New task), which Samsung users can also set as a lock-screen
   shortcut.
4. An optional **ongoing notification** "New task" (off by default), visible on the lock screen.

The **capture window** is a plain-View activity (no Compose, no store, no network in its start path), translucent,
`showWhenLocked`, a single text field at the bottom with the keyboard up in its first frame. "Done" on the keyboard
saves and closes; the ＋ button saves and clears for the next task; back or a tap outside closes. It never shows any
existing data, so it works without unlocking **(default proposed in chat; the owner can turn it off: "Capture
without unlocking" in Settings)**.

Saving appends one line (a fresh task id, the title, the capture time) to a small queue file with an `fsync`, and
returns — the window is gone in the same frame. The app then drains the queue into `task.create` commands into Inbox
(on the spot when the store is loaded, otherwise after a background hydrate), idempotently by the task id, and a
short job pushes it. Budgets: tile tap → keyboard visible ≤ 250 ms warm and ≤ 600 ms cold on the low-end benchmark
device; Done → window gone ≤ 16 ms.

## 11. Reminders (local)

The device computes every reminder's next fire with the server's semantics (`planner/series/fire.go`): eligible only
for a live `todo` task with a schedule; timed = occurrence start − `before_min`; all-day = the start date −
`days_before` at `minute` in the user's zone; occurrences of a due-mode series beyond the current one; a fire more
than an hour late is not delivered. The user's zone on Android is the device zone; the app writes it to
`user_settings.timezone` when reminders are on and it differs, as a notifying browser does (ADR 0018) **[agent]**.

One alarm is armed for the earliest fire (re-armed after firing and after every debounced data change, on boot, on
time / zone change and on app update): `setExactAndAllowWhileIdle` when the user has granted exact alarms
(`SCHEDULE_EXACT_ALARM`, asked in Settings and when the first reminder is set), otherwise `setWindow` with a
one-minute window **[agent]**. The notification: the task title and when (the web's format), the list as the body,
actions **Complete** and **Snooze 10 min** (snooze is device-local), a tap opens the task; lock-screen visibility
private (the title is hidden until unlock). `POST_NOTIFICATIONS` is asked when the first reminder is set.

## 12. Quality

### 12.1 Budgets (measured on the release build; the low-end profile is an emulator with 2 GB RAM and 4 cores)

| Budget | Target |
|---|---|
| Download size, arm64 (AAB → APK) | ≤ 6 MB |
| Cold start to the calendar with data (TTFD) | ≤ 700 ms low-end, ≤ 350 ms on a mid-range phone |
| Warm start | ≤ 200 ms |
| Capture: tile → keyboard | ≤ 250 ms warm, ≤ 600 ms cold |
| Frame time while scrolling / dragging the week with 500 tasks | p95 ≤ 16 ms, no frame > 32 ms |
| Tap → visual response | the same frame |
| Hydrate 10 000 tasks | ≤ 300 ms low-end |
| Java heap with 10 000 tasks | ≤ 64 MB |
| Search, 10 000 tasks | < 10 ms |

The size budget runs in `check-android`; the time budgets are macrobenchmarks in `bench-android` (an emulator: on
power only, before a release).

**Hide the night, measured 2026-11-30** (`make bench-android` on the AVD `dp-lowend`, 2 GB / 4 cores, 720×1600, 60 Hz,
an own bench server for the branch, 500 tasks, the profile regenerated; CPU ms per frame over all frames of 10
iterations; read against the emulator's floor, apps/android/AGENTS.md "Benchmarks"):

| Journey | frames | p50 | p95 | p99 | max | > 16.7 ms | > 32 ms |
|---|---|---|---|---|---|---|---|
| Night off: scroll the hours | 798 | 2.4 | 5.5 | 6.5 | 9.1 | 0.0 % | 0.0 % |
| Night off: page the days | 1 506 | 4.4 | 5.2 | 6.3 | 8.9 | 0.0 % | 0.0 % |
| Night off: Day / 3 days / Week | 465 | 4.9 | 22.0 | 25.0 | 28.0 | 13.5 % | 0.0 % |
| Night on (23:00–07:00): scroll the hours | 739 | 1.6 | 5.7 | 8.8 | 64.4 | 0.5 % | 0.3 % |
| Night on: page the days | 1 498 | 4.5 | 5.6 | 7.9 | 21.3 | 0.1 % | 0.0 % |
| Night on: hold a card on the strip (lift, carry, rest 1 s, the night opens, cancel, it collapses) | 717 | 5.3 | 25.5 | 47.6 | 77.9 | 10.7 % | 2.6 % |

Starts in the same run: cold with the profile 462 ms median (p95 565; budget 700), warm 91 ms (p95 178; budget 200),
capture 159 / 51 ms. Scrolling and paging with the night on stay at the night-off figures (two frames of 739 over
32 ms while scrolling, at most 64 ms). The hold's open and its collapse are the frames the web accepts as a jump's first
frame (ADR 0056 §5: every rendered item restyled on the new axis): held to the first-paint budget (≤ 100 ms), measured
at most 77.9 ms; the hold journey's p95 (25.5 ms; a first run of the same journey alone measured p95 9.7, max 63.3)
also carries the lift and the drag of a card, which no night-off benchmark measures yet.

### 12.2 Tests

- **Pure Kotlin (JVM):** every ported function with the web's and the server's cases; the shared corpora; the
  engine against an in-process fake server (acks, rejects, deltas, gaps, resets, restore / purge batches, restart
  with an outbox) and a **convergence property test** (N engines, random mutations, disconnects and reconnects,
  seeded; all converge to the server) — the web's most important test, ported; the transport state machine on a
  virtual clock; persistence on the bundled SQLite.
- **Against the real server:** `make test-android-sync` runs the JVM sync tests against the Go server and Postgres
  (as the web's `test:sync`): sign up through the dev helper, bootstrap, push, receive deltas, bearer auth, 4401.
- **Android (Robolectric, JVM):** widgets' RemoteViews builders, the capture queue and its drain, alarm scheduling,
  notification content, the SQLite framework driver, Compose screens with compose-ui-test (structure by semantics,
  never pixels — root `AGENTS.md` "Tests that survive design changes").
- **Instrumented (emulator):** sign-in → calendar, create on the calendar, move by drag, capture from the tile over
  a locked device, a widget's checkbox. `make test-android-e2e`, on power, before a merge.
- **Quality gates:** `make check-android` = layering, ktlint, Android Lint (warnings as errors), all JVM and
  Robolectric tests, the release build with R8, the size budget. Not part of `make check` (the battery: a full
  Android build is minutes of every core) — run when `apps/android` changed and before merging it **[agent]**.

## 13. Release

- `applicationId` `app.todopia` (the Play listing's id; `com.todopia.app` was taken on Play, 2026-12-02 — the
  namespace and the code's packages stay `com.todopia.app`) **[agent]**, name "todopia", the adaptive icon from
  `docs/design/brand/logo.webp` on `#F4F1EA`; `versionCode` / `versionName` in `apps/android/gradle.properties`.
- Release build: R8 full mode, resource shrinking, the baseline profile, no debug logging; signing from
  `apps/android/keystore.properties` (gitignored) or `TP_ANDROID_*` environment variables — the key itself is the
  owner's (Play App Signing with an upload key).
- The server URL: `https://todopia.app` in release, `http://10.0.2.2:8180` (the emulator's host) in debug, and a
  debug-only override in Settings. The production server does not exist yet (owner); the app is ready for it.
- Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`,
  `RECEIVE_BOOT_COMPLETED`. Nothing else.
- `docs/android/` (shipped with this branch): the Play listing (English and Russian), the privacy policy draft, the
  data-safety answers (account email and the user's own content, sent to todopia's server over TLS, deletable in
  the app), the release checklist.

## 14. Delivery

One branch, one plan (`docs/plans/2026-11-22-android.md`), subagent-driven (HANDOFF §3), in phases:
**A1** foundation (the Gradle build, `core`, `proto`, `sync`, `auth`, the server change) → **A2** domain and commands →
**A3** UI (design system, calendar, tasks, editor, search, settings, sign-in) → **A4** widgets, capture, reminders →
**A5** performance and release. Nothing is merged into `main` or pushed without the owner's yes.

## 15. Definition of done

- [ ] Every goal of §2 works on the emulator against the local server, offline and online.
- [ ] `make check-android` green; `make test-android-sync` green; the instrumented flows green.
- [ ] The budgets of §12.1 measured and recorded in the plan's As-built.
- [ ] `apps/android/AGENTS.md` and every module's `AGENTS.md`; root `AGENTS.md`, HANDOFF and this spec's status
      updated; ADRs 0037 and 0038.
- [ ] Server: `make check-go` green, `buf breaking` untouched (no `proto/` change).
