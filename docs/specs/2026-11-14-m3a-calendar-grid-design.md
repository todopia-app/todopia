# M3a — Calendar Grid Design

- **Status:** done (as built), 2026-11-15, on the branch `m3a/calendar-grid`, pending merge. The
  deviations from this text are marked "(as built, ruling Pn)" where they apply and listed in the
  plan's [As-built deviations](../plans/2026-11-14-m3a-calendar-grid.md#as-built-deviations).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.1 (calendar), §5.1–5.2
  (schedule, `user_settings`), §7.1–7.2 (stack, store), §8 (commands), §9 (calendar engine),
  §12.1 (budgets), §13 (M3). Builds on [M2c](2026-11-14-m2c-task-details-design.md) (the
  `TaskEditor`, its port and host, ADR 0008 coalescing, Vitest browser mode) and
  [M2b](2026-11-13-m2b-lists-sidebar-design.md) (the responsive shell, per-device view state,
  `model/gesture`, `widgets/drag`). Adds ADR 0011 (§8).
- **Milestone split (owner, 2026-11-14):** **M3a calendar grid** (this) → M3b calendar gestures.
- **Development is local-only.**

---

## 1. Intent

The planner gets its centre: a calendar. The tasks you have already scheduled appear as
cards on an endless ribbon of days. You set a task's date and time in the editor and it shows
up in the calendar at once. M3a builds the ribbon, everything it shows and the date panel. M3b
adds the pointer gestures that change tasks directly on the grid.

**Goals**

- **One endless horizontal ribbon of days** (owner: "like TickTick"). The view only sets how
  many days fill the width: **Day** (1, `d`), **Week** (7, `w`), **N days** (2–14, default 3,
  `m`). Free horizontal scrolling with the trackpad, wheel or a swipe settles on a day boundary.
  `←` / `→` move one period (1, 7 or N days) with an animation; `t` goes to today.
- **The time axis** runs vertically (00:00–24:00) and zooms with a trackpad pinch, `⌘`/`Ctrl` +
  wheel, or a two-finger touch pinch. Zoom is anchored at the pointer, range 0.25–4 px/min, and
  only changes `--px-per-min` (foundation §9.1).
- **Cards** in the look of Sorbet's week calendar, drawn with Loam's tokens (owner, HANDOFF §4):
  - a pastel card in the list's colour with a stronger left edge;
  - title and time range on two lines, truncated;
  - overlapping tasks packed side by side in columns;
  - a checkbox that completes the task;
  - click opens the compact editor beside the card, double-click opens the full one.
- **The header (all-day lane):**
  - all-day tasks and multi-day all-day bars;
  - timed tasks that cross midnight, drawn as bars (foundation §5.2);
  - packed into lanes, with "+N" when they overflow.
- **Calendar markers:** the today column is tinted and a current-time line is drawn.
- **A date panel in the editor** (owner: "in the spirit of TickTick"):
  - a schedule chip opens a panel with a month grid (click a day, or Shift-click / drag for a
    range);
  - an "All day" switch, start / end time fields with 15-minute suggestions;
  - quick buttons: Today / Tomorrow / Next week / Clear;
  - changes apply at once, and one panel session is one undo step.
- **Preferences synced per user** (new entity `user_settings`): week start, time format
  (24 h / 12 h), default duration. **View state per device:** view, N, zoom, header expanded.
  Owner, 2026-11-14: synced preferences, per-device view.
- **Temporal** through one module `core/time`. The polyfill loads before the app mounts, only
  where `globalThis.Temporal` is missing (Safari as of November 2026, see §9.2).

**Non-goals (M3b)**

- Create by dragging on the grid or clicking an empty header cell, move, resize in time,
  stretch across days.
- Resizing the header by its border; dropping a sidebar task onto the grid or header; the ghost
  card.
- Measuring the drag sources' non-passive `touchmove` cost (HANDOFF §4) moves to M3b, where the
  calendar's own drag sources appear.

**Non-goals (later)**

- Recurring tasks and faded occurrences, reminders → M5.
- Keyboard focus moving between cards (`j`/`k`), "go to date", `⌘K` → M4.
- Month / Year / Agenda views (the `⇧M` seam).
- A user time zone different from the device's (the `timezone` setting is a seam, §3.1).
- A manual theme switch.

**Anti-goals** (a failure even if it works)

- Scrolling or zooming that stutters, jumps or fights the browser's own momentum (Safari and iOS
  included).
- The header and the grid drifting apart, even by a frame, while scrolling.
- A full scan of all tasks on every change, or on every scrolled day.
- Re-rendering cards during a zoom.
- `⌘Z` undoing a zoom or a preference instead of the user's last task change.
- A time that shifts by an hour around a DST change, or an all-day task that moves a day when
  the device's zone changes.
- Loading Temporal in browsers that have it, or making the shell heavier by the polyfill.

## 2. Approaches (decided)

Decided with the owner in brainstorming (2026-11-14):

| Question | Decision | Rejected |
|---|---|---|
| Split | M3a grid, M3b gestures | One milestone (huge branch and review); three (settings and Temporal apart: too fine) |
| Horizontal navigation | Endless ribbon, like TickTick | Pages (one period at a time, Google Calendar) |
| Date in the editor | One panel in the spirit of TickTick (month grid, All day, times, quick buttons) | Separate date and time chips (a multi-day range is awkward) |
| Ribbon engine | **A:** one native scroller on both axes, sticky date row + header + hour gutter, windowed columns on a finite canvas re-anchored at rest | B: two scrollers, the header follows by `transform` (lags a frame on iOS/Safari); C: own `transform` scrolling with own inertia (re-implements momentum, freezes on long tasks) |
| What syncs | Preferences synced (`user_settings`), view state per device | Everything synced (phone and laptop fight over view and zoom; the foundation's literal §5.1) |

My calls, accepted with the playback (owner: "all ok"):

- Done tasks stay on the grid, faded and struck through.
- Scheduled subtasks are cards of their own.
- On a narrow screen, the first run starts in Day.
- Timed tasks render in the device's current zone.
- A timed task remembers the zone it was scheduled in (`tz`).
- The polyfill is a separate chunk with its own size budget.

Calls made while writing this spec:

- Preferences are not undoable (ADR 0011, §8).
- The ribbon opens at today on every start.
- The vertical scroll on first show puts the current time at a third of the height (as built:
  the first window always holds today, so there is no "08:00" case).
- "+N" expands the header for this device.
- Header lanes never move while the user scrolls; they repack when the scroll comes to rest (§6.4).
- Playwright gains a WebKit project for the calendar specs (§10.1).

Calls made after the builder check (each marked "builder check" where it applies):
- Editing a timed schedule works in the device zone's wall time and rewrites `tz` to the device
  zone (§5.2).
- A range picked with All day off is one timed task from the first day's start to the last
  day's end (§5.2).
- The client mirrors the planner's span limits (§5.2).
- The collapsed header has a fixed height; the expanded one is sized at rest (§6.4).
- The popover stays where it is when its own card moves (§6.3).
- The gate's frame budgets bind in Chromium; WebKit checks correctness (§9.1).

## 3. Server

### 3.1 Proto (additive only, `buf breaking` green)

```proto
enum EntityKind { …; ENTITY_KIND_USER_SETTINGS = 5; }
enum TimeFormat { TIME_FORMAT_UNSPECIFIED = 0; /* follow the locale */ TIME_FORMAT_H24 = 1; TIME_FORMAT_H12 = 2; }
message UserSettings {
  string id = 1; string workspace_id = 2; string user_id = 3;
  uint32 week_start = 4;            // 0 = follow the locale, 1–7 = ISO weekday (1 Monday … 7 Sunday)
  TimeFormat time_format = 5;
  uint32 default_duration_min = 6;  // 5–1440, a multiple of 5
  google.protobuf.Timestamp created_at = 7; google.protobuf.Timestamp updated_at = 8;
}
```

- A new `oneof` arm `UserSettings user_settings` in the mutation patch and in the change row,
  and `repeated UserSettings user_settings` in `Snapshot`. Field numbers are the next free ones.
- Fields of foundation §5.1 left out:
  - `default_view`, `multiday_count`, `zoom_px_per_min`, `header_height_px` are per-device view
    state (§2);
  - `timezone`, `default_list_id`, `theme` are seams. Adding them later is additive.

### 3.2 Migration `00009_user_settings.sql`

- **Table `user_settings`:**
  - `id uuid PK`, `workspace_id → workspace ON DELETE CASCADE`, `user_id → app_user ON DELETE
    CASCADE` (as built: the user table is `app_user`);
  - `week_start smallint NOT NULL DEFAULT 0 CHECK (0–7)`;
  - `time_format smallint NOT NULL DEFAULT 0 CHECK (0–2)`;
  - `default_duration_min integer NOT NULL DEFAULT 60 CHECK (5–1440 and % 5 = 0)`;
  - `created_at`, `updated_at`, `UNIQUE (workspace_id, user_id)`.
- **No `deleted_at` / `trash_batch_id`.** A settings row is never trashed. It lives and dies with
  its member.
- **Backfill:** one row per existing `member`. No change rows are written: every client
  re-bootstraps once because its stored kind set changes (web `sync/AGENTS.md`, lifecycle 2),
  so it gets the row from the snapshot.
- **sqlc queries:** get, insert, update, by workspace (bootstrap).

### 3.3 Planner (`planner/settings`, added to `layering.Blocks`)

- `Validate`:
  - `week_start` 0–7;
  - `time_format` 0–2;
  - `default_duration_min` 5–1440 and a multiple of 5 → else `CodeInvalid`.
- **Ops:** only UPDATE. CREATE, DELETE, RESTORE and PURGE → `CodeInvalid`. The row is created by
  the server (§3.4).
- **Ownership:** an UPDATE of a row whose `user_id` is not the mutating user → `CodeForbidden`.
  This is the sharing seam; in v1 a workspace has one member. If the codec's facts do not carry
  the mutating user today, the plan adds it.

### 3.4 Codec, provisioning, bootstrap

- **Codec** `sync/entity/user_settings.go` (the recipe in `server/internal/sync/AGENTS.md`):
  mask `week_start, time_format, default_duration_min`. `user_id` and `workspace_id` are
  server-owned.
- **Provisioning:** `CreatePersonalWorkspaceTx` also writes the owner's settings row with the
  defaults (`planner/workspace.NewPersonal` returns it) and its CREATE change, next to the
  Inbox's.
- **Bootstrap** adds the workspace's settings rows.
- **Account deletion:** the FK walk covers the table (M2c §3.6). The test's expectations gain it.

### 3.5 Tests

- **Planner unit:** the value table; op rules; a foreign user is forbidden.
- **Codec / engine integration:**
  - provisioning writes the row and its change;
  - UPDATE masks;
  - CREATE / DELETE / RESTORE / PURGE rejected;
  - bootstrap includes the row.
- **Convergence test:** the generators gain settings updates (concurrent edits of different
  fields both win, the same field: the later arrival); a new coverage floor.

## 4. Sync engine (web, `lib/sync`)

- **New kind:**
  - `mutate` accepts `USER_SETTINGS`;
  - a `settingsStore` with an index by user, IndexedDB kind name `user_settings`;
  - the stored kind set becomes `list,tag,task,task_tag,user_settings` (one re-bootstrap per
    client);
  - public read `settingsOf(userId)`.
- **Multi-key indexes:** `EntityStore` indexers may return several keys
  (`(e) => string | readonly string[]`; an empty array = not indexed). Index maintenance diffs
  the old and new key sets.
- **The task store gains a `day` index.** Its keys are UTC epoch-day buckets covering the
  schedule, so the index does not depend on any time zone:
  - `all_day`: the epoch days of `start_date … end_date` (floating dates read as UTC);
  - `timed`: the UTC epoch days from `start_at` to `end_at`;
  - `none`: no key.
  - A schedule spanning more than 62 days gets the single key `long` instead, which every
    range query also reads.
- **Public read** `tasksInDays(fromEpochDay, toEpochDay)`: the union of the buckets plus
  `long`. It is reactive per bucket and includes trashed rows; selectors filter.

## 5. Model (`lib/model`, layer 3)

### 5.1 Time (`core/time`, layer 1) — the only place Temporal is touched

Pure helpers over `Temporal` types:
- the device zone (`Temporal.Now.timeZoneId()`), with an injectable clock and zone for tests;
- pb `Timestamp` ↔ `Instant`;
- `PlainDate` ↔ ISO string ↔ epoch day;
- the local day of an instant in a zone;
- minutes since local midnight (wall clock);
- the week start of a date for an ISO weekday;
- the locale's week start (`Intl.Locale#getWeekInfo` / `weekInfo` where present, else Monday)
  and hour cycle;
- formatting honouring the 24/12 h preference (as built: `formatTime` is hand-built, not
  `Intl.DateTimeFormat`, and takes the end of a day, minute 1440, as `24:00` / `12:00 AM`;
  `formatDay` takes the English weekday and month names from `Intl` once, styles `short` "16",
  `date` "16 Nov", `chip` "Mon 16 Nov", `header` "Mon 16", ruling P4);
- parsing typed times (`9`, `930`, `9:30`, `9:30pm`, `21:30`).

`core/time` imports nothing above `core`, and no other module imports `Temporal` directly
(lint rule). *(As built, ruling P1: `core/time` also exports `nowInstant()`, so panels and
commands get "now" without naming Temporal.)*

### 5.2 Schedules (`model/schedule.ts`)

```ts
type Schedule =
  | { kind: "none" }
  | { kind: "allDay"; start: string; end: string }                       // ISO dates, inclusive
  | { kind: "timed"; startAt: Temporal.Instant; endAt: Temporal.Instant; tz: string };
```

- **Reading and writing:**
  - `scheduleOf(task)`;
  - `setSchedule(task, s)` → one UPDATE masking `schedule_kind` and the five schedule fields, the
    other kind's fields cleared;
  - a backlog task given a date also gets `status: todo` (mirrors `planner.Normalize`);
  - an unchanged schedule → no mutation.
- **Panel transitions (pure):**
  - *all-day on* turns a timed schedule into the local dates it covers;
  - *all-day off* turns an all-day schedule into its first day at the next round hour after now
    if that day is today, else 09:00, for the default duration (as built, ruling P10: on today
    the start is capped at 23:00, so the task stays on its first day; late in the evening it
    may start up to 59 minutes in the past);
  - picking a day keeps the time of day and the duration;
  - changing the start keeps the duration;
  - changing the end before the start is refused (the field shows the error);
  - quick presets: Today, Tomorrow, Next week = the next week start, Clear;
  - a new timed schedule uses the device zone as `tz`.
- **Zone of edits** (builder check):
  - every transition of a timed schedule (a new day keeping the time of day, a new start
    keeping the duration, a range) works in the **device zone's** wall time;
  - writing it sets `tz` to the device zone, because the task is shown in that zone, so its
    wall times are the ones the user sees and edits;
  - a schedule merely read is never rewritten.
- **A range with All day off** (builder check, as TickTick): `startAt` = the first day at the
  start time, `endAt` = the last day at the end time. It is one timed task that crosses
  midnight, so it renders as a header bar (§5.4). Turning All day on maps it to the dates it
  covers. The chip names each end by its own day (as built, ruling P14):
  `Mon 16 Nov 10:00 – Wed 18 Nov 11:00`.
- **Limits** (builder check), mirroring `planner/task`:
  - an all-day span may be at most 366 days, compared as the planner does;
  - a timed task may last at most 14 days;
  - `end > start` for timed, `end ≥ start` for all-day.

  The panel refuses a pick that breaks one: the range does not extend, the time field shows
  the error. `task.setSchedule` is unavailable for such a schedule, so the server never sees
  one from this client.

### 5.3 Preferences (`model/settings.ts`)

- `preferences(engine, userId)` → `{ weekStart: 1–7; hour12: boolean; defaultDurationMin }`
  with the locale defaults filling `0` / `UNSPECIFIED`, and the defaults alone while no row is
  loaded.
- Builders `setWeekStart`, `setTimeFormat`, `setDefaultDuration` (one-field UPDATEs; nothing
  when unchanged).

### 5.4 Calendar selectors and layout (`model/calendar.ts`, pure, memoized)

- **`dayItems(engine, day, zone)`** → the live, non-backlog tasks of one local day, from
  `tasksInDays` over the UTC buckets that the local day can touch (day − 1 … day + 1):
  - timed tasks inside that local day → **grid items** `{ id, startMin, endMin }` (wall-clock
    minutes; a task ending exactly at midnight ends at 1440);
  - all-day tasks and timed tasks crossing a local midnight → **header items** with their local
    start and end day;
  - done tasks included, flagged.
- **`mergeHeader(perDay)`** (as built, ruling P16, replacing the planned `headerItems(engine,
  window)`): merges the header items of the per-day `dayItems` into one list. The calendar builds
  its header from per-day, memoized `dayItems`, never from one read of the whole window (a
  21-day read of 2100 tasks cost ~5 ms, mostly proxy reads); only `layoutHeader` (~0.1 ms) re-runs
  on a window change, a rest or a task change.
- **`layoutDay(items)`** → `{ id, column, columns }` (foundation §9.3):
  - overlapping items packed greedily by start, then longer first, then id;
  - `columns` is the size of the item's overlap cluster;
  - for packing, an item is never shorter than 15 minutes (the card's minimum height).
- **`layoutHeader(range, items, prev?)`** → `{ id, lane, startCol, span }` plus the overflow
  per day for a lane limit (as built, ruling P15: `lanes` holds only the bars with
  `lane < maxLanes`, `overflow` counts the rest, keyed by epoch day, and `laneCount` counts every
  lane, so a caller cannot draw a bar that does not fit):
  - bars sorted by start, then longer first, then id, and packed greedily;
  - with `prev` (the last assignment), bars that are still in range keep their lane while that
    lane is free and new bars take the lowest free lane;
  - a full repack happens only when the caller asks (§6.4).
  - **Amendment (2026-12-15, ADR 0075):** no `prev`; every bar is packed from its own start, never clipped at the
    range's left edge, given the bars from `headerPackStart(range.from)` on, so its lane does not depend on the range.
- **DST:** a card's position is wall-clock minutes. On a fall-back day an item in the repeated
  hour overlaps its neighbour; on a spring-forward day the skipped hour is empty. Accepted, as
  in other calendars.
- **Ribbon geometry** (`model/ribbon.ts`, pure): the canvas origin day and span, day ↔ x,
  the visible day range from `scrollLeft` and the width, the rendered window (visible ± one
  viewport), the snap target, and when to re-anchor and by how many days (§6.2).

## 6. Web UI

### 6.1 Layout

```
 ‹ ›  Today   November 2026                     [Day | Week | 3 days ▾]
┌──────┬────────┬────────┬────────┬────────┬────────┬─────
│      │ Mon 16 │ Tue 17 │▒Wed 18▒│ Thu 19 │ Fri 20 │ Sat…   ← sticky date row
├──────┼────────┴────────┼────────┼────────┼────────┼─────
│ all  │ ███ Conference  │▒       │ ██ Report      │         ← sticky header (all-day lanes, "+N")
│ day ⌄│                 │▒       │                │
├──────┼────────┬────────┼────────┼────────┼────────┼─────
│ 09:00│ ▌Call  │        │▒       │        │        │
│ 10:00│ ▌9–10  │ ▌Review│▒━━━━━━━│ ← now line (today only; a dot in the gutter)
│ 11:00│        │ ▌10–12 │▒       │        │        │       ← today tinted
└──────┴────────┴────────┴────────┴────────┴────────┴─────
  sticky hour gutter      ← one scroller, both axes →
```

- **The calendar is `features/calendar`, mounted in the shell's main area.** It replaces the
  "Calendar coming soon" placeholder. On narrow screens it is the "Calendar" pane.
- **The toolbar** sits above the scroller and holds:
  - `‹` / `›` (`calendar.prev` / `calendar.next`) and "Today";
  - the month and year of the left visible day (two months when the window spans two);
  - a `ui/Segmented` with Day / Week / "N days ▾". The third segment's menu picks N 2–14.

### 6.2 The ribbon (approach A)

- **Structure.** One scroller (`overflow: auto`, both axes) holds a canvas
  `(2R + 1) × colW` wide, with R = 366 days around the origin day, and
  `24 × 60 × pxPerMin` tall plus the header.
  - The date row and the header are `position: sticky; top: 0` inside it, so they scroll
    horizontally with the grid in the same compositor scroll.
  - The hour gutter is `position: sticky; left: 0`; the corner is sticky on both axes.
- **Column width** is a CSS variable `--col-w = (scroller width − gutter) / days`. A
  `ResizeObserver` and a view change update it and keep the left visible day in place.
  **Amendment (2026-12-15, ADR 0075):** as built the columns had been whole px with the remainder in the gutter, which
  made a resize slide the grid back and forth; they are now the exact share (a fraction of a px) with a fixed 64 px
  gutter, a day's edge counting as reached within a px (engines store scroll offsets on device pixels). The day boxes
  are placed in % of the canvas, whose width alone is px, so a width change restyles none of the cards.
- **Windowing.** Only the rendered window is in the DOM: the visible days plus one viewport
  of days on each side, one `DayColumn` per day keyed by its date. Each column is absolutely
  positioned at `left: calc(var(--day-index) * var(--col-w))`. The window is recomputed when
  the visible range crosses a day boundary, at most once per frame.
- **Snapping** (as built, rulings P23 and P24; real-Safari fixes 4b99cae and 18e4b1b). The
  scroller settles on a day after a free scroll or a swipe, by engine:
  - **WebKit** (has `GestureEvent`) keeps CSS `scroll-snap-type: x mandatory`, but on
    2R + 1 static `.snap` marks (each as tall as a day), not on the day columns. With the columns
    as snap areas, Safari re-snapped after a layout to the area at its old index; the windowed
    columns shift indices as they are added and dropped on the left, so the ribbon drifted one
    column per frame to today − 366.
  - **Chromium and Firefox** have no CSS snap. The momentum is native; at rest, if the scroll is
    off a day edge, a smooth settle goes to the nearest edge (`onrest` fires once, at the edge).
    Chromium's own snap animation replaced the OS momentum and ignored a finger touching the
    trackpad; without it, a touch stops the momentum.
  - Chrome sends no event when fingers rest or lift (the last event is the momentum's last wheel
    and `scrollend`), so the settle starts about 180 ms after the rest, even while fingers are
    still down (owner's decision, ruling P24).
    Since 2026-11-21 a fling caught by fingers on the trackpad (its `scrollend` within 50 ms of
    a wheel of ≥ 6 px) settles after 50 ms, gliding on to the edge in one motion rather than
    stopping and moving under the held fingers; other rests keep the delay (owner-approved polish).
    Since 2026-11-22 that settle goes to the next edge in the fling's direction, never back, and
    a wheel stops a running settle: the catch also starts each swipe of a long fast scroll, which
    the pull back to the nearest edge and a settle swallowing the swipe made jerky (owner-approved).
  - Cost: an Android flick settles on the nearest day, not the next one. Firefox is not tested
    and takes the Chromium path.
- **Re-anchoring.** When the scroll is at rest (`scrollend`, else a 150 ms idle timer: Safari
  has no `scrollend`) and the left visible day is more than R/2 days from the origin, the
  origin moves by k whole days and `scrollLeft` by `k × colW`, in one frame, before paint, so
  nothing visibly moves. It never runs during a scroll or a momentum phase.
- **Keys and buttons.**
  - `←` / `→` and `‹` / `›` scroll by one period with `scrollTo({ behavior: "smooth" })` to a
    day boundary.
  - `t` / "Today" goes to today's position (in Week, the week start containing today; in Day
    and N days, today on the left).
  - `d` / `w` / `m` change the view, keeping the left day. Switching to Week aligns to the week
    start containing the left day.
- **Vertical position.** On first show the current time is at a third of the scroller's height
  (as built: the "or 08:00 when today is not visible" case is unreachable, because the first
  window always holds today, and the constant was removed). The vertical scroll is kept while
  scrolling horizontally and across view changes.
- **Zoom** (foundation §9.1). Sources:
  - `wheel` with `ctrlKey` (trackpad pinch in Chromium and Firefox) or `metaKey`;
  - Safari's `gesturestart` / `gesturechange`;
  - two touch pointers on the grid.

  *(As built, commit 4b99cae: in WebKit, detected by `GestureEvent`, the wheel listener is
  attached only while Ctrl/⌘ is held, from a window capture `keydown` / `keyup`, dropped on blur.
  A permanent non-passive wheel listener made Safari scroll on the main thread, and the trackpad
  scrolling was jerky; Safari's pinch comes as gesture events, so it needs none. Chromium and
  Firefox attach it always, because their pinch is an unannounced Ctrl+wheel. Cost: a Ctrl/⌘ wheel
  needs one rendered frame after the key goes down in WebKit.)*

  Each changes `--px-per-min` on the scroller inside a rAF and adjusts `scrollTop` so that the
  minute under the pointer, or the pinch centre, stays put. Rules:
  - range 0.25–4 px/min;
  - the page itself never zooms (`touch-action: pan-x pan-y` on the scroller,
    `preventDefault` on the zoom wheel and the gesture events);
  - no component re-renders during a zoom: cards read `--start-min` / `--dur-min` and the
    variable;
  - the value is persisted to the per-device view state when the pinch ends (debounced 300 ms).

### 6.3 Cards

- **Placement.** A grid card sits at `top: calc(var(--start-min) * var(--px-per-min))` and
  `height: max(calc(var(--dur-min) * var(--px-per-min)), <15 min worth>)`. Its `left` and
  `width` come from `layoutDay`, with a small gap and an inset from the column edge.
- **Content and colour:**
  - the list's hue: `--pop-<hue>-surface` with a 3 px left edge in the hue's strong token;
  - a list without a colour (the Inbox by default) uses the neutral card surface;
  - the checkbox, the title (one line, ellipsis), and the time range on the second line in
    the preference's format;
  - cards too short for two lines show the title and the start time on one line;
  - done cards: lower opacity and the title struck through.

  The exact token pairs are added to `tokens.test.ts`'s contrast list, in both themes.
- **Header bars:**
  - one line: checkbox and title;
  - a bar that continues beyond the window shows a cut edge;
  - a timed bar crossing midnight shows its start time before the title;
  - "+N" in a day cell expands the header to fit every lane (per device; the gutter's `⌄`
    collapses it again). The collapsed header shows 2 lanes.
- **Interaction.**
  - The card body is a button with `data-task-id`. A click runs `task.open {id}` (compact,
    anchored to this card) and a double-click runs `task.open {id, mode: "full"}`.
  - The checkbox runs `task.toggleDone`.
  - `Enter` / `Space` on a focused card = click. Tab order (as built, ruling P18): the header,
    then by day, then the start time. A Tab handler in the spec's order (by day, then the header)
    is a seam for M4's keyboard layer. Off-screen buffer days are out of the Tab order
    (`tabindex="-1"`, ruling P21: focusing one would scroll it into view and the snap would
    settle a period away); the set updates at rest. **Superseded by M4c** ([spec](2026-11-16-m4c-selection-design.md)
    §7.2, A13): the calendar is one Tab stop and `j` / `k` walk a reading order by day, then the header.
  - The editor host's anchor lookup already takes the pressed or focused element carrying
    `data-task-id`. A card anchors the popover on its side away from the sidebar, flipping when
    there is no room (the anchor says which placement it prefers). Pressing another card while
    the popover is open re-targets the popover instead of closing it, as task rows do.
  - **The open task's own card moves** (builder check), e.g. its date changes in the panel:
    - the popover stays where it is, at the anchor's last rect, as M2c does for an unmounted
      anchor;
    - the calendar does not scroll by itself, because moving the view under the user's hands is
      worse;
    - if the card is re-rendered inside the window, the popover re-anchors to it only on the
      next `task.open` (a click), never by itself.
    - As built (rulings P19 and P22): the host drops the anchor when the open task's
      schedule changes, so the popover stays at its last rect until the next `task.open`. It
      applies to calendar anchors (`[data-task-item]`) only; a sidebar row does not move, so its
      anchor is kept.
- **Today and now.** The today column and its date get the tint. The now line is drawn in the
  today column only. It updates each minute and on `visibilitychange` (which also re-reads the
  device zone; a changed zone rebuilds the day items).

### 6.4 Header lanes while scrolling

`layoutHeader` runs for the rendered window. While the user scrolls, the window grows and
shrinks at its edges and bars keep their lanes (`prev`). When the scroll comes to rest, the
header repacks once for the window. Lanes may then tighten, but never while anything moves.

**Header height** (builder check):
- **Collapsed:** a fixed height of 2 lanes, whatever the content, empty included. M3b makes
  this height resizable per device. "+N" shows for the days whose bars do not fit in the
  visible lanes.
- **Expanded:** the height fits the lanes of the **rendered window** and is recomputed only at
  rest, together with the repack. While scrolling it never changes, so the grid never jumps
  vertically. If a bar entering during the scroll needs a lane beyond the height, that day shows
  "+N" until the scroll rests.
- The height is a CSS variable on the scroller, so a change moves the sticky header and the
  grid together in one frame.

**Amendment (2026-11-17, owner: "there must be a vertical scroll here").** Every lane is rendered;
when the bars need more lanes than the height shows, the lanes scroll vertically inside the sticky
header (their own `overflow-y: auto` box, scrollbar hidden, a soft fade at the bottom while lanes
are below). The per-day "+N" is gone. The height rules above stand: collapsed it is the per-device
`headerLanes` (M3b §5.6); expanded it fits the lanes of the window at the last rest, **at most 8**
(`MAX_HEADER_LANES`), and the rest scroll; a bar entering during a scroll beyond the height is in
the scroll until the rest. The corner's `⌄` / `⌃` shows while expanded, or while expanding would
show more lanes. The lanes box is a scroll container only while it overflows: as one it is the bars'
sticky reference, so a bar's title then sticks at the left day of the last rest (it follows the
scroll until the next rest) instead of the grid's edge live. *(Superseded 2026-12-16, owner bug: scrolled back, a
title stood at its bar's far end. The ribbon now gives the header its scroll offset on every scroll event and the
title sticks at the grid's edge live in both cases.) (Superseded again 2026-12-16, owner: titles sliding along the
edge while scrolling read as jitter. Nothing sticks: a bar's title sits at its bar's start and scrolls with it.)* Hit-testing is unchanged (the day comes
from x; the ghost and the header draft stay in lane 0 of the header overlay, above the scroll).

**Amendment (2026-12-15, owner: bars appeared and vanished as the calendar scrolled; ADR 0075).** The window's repack
at rest is gone, and with it the lane memory while scrolling. Packed from the window's left edge, a bar's lane
depended on the bars of the days off screen to the left, so a rest after a scroll of one day moved bars that stayed on
screen, into the lanes the collapsed header hides and out of them. The header is now packed from where the chain of
bars reaching into the window begins (`headerPackStart`): a bar has the same lane wherever the ribbon is, scrolling,
at rest or resized. A change of the bars still packs at once (the amendment below).

**Amendment (2026-11-18, owner: a day's bars follow one another, no gaps).** Bars keep their lanes
only while the window moves (a scroll: bars entering or leaving at its edges). A change of the bars
in a window at rest (a drop, a delete, a new bar) repacks at once, like a rest, so a bar moved away
leaves no empty lane behind. The corner's label and `⌄` share one row on the first lane at every
height: stacked, at one lane they overflowed the header and the toggle sat under the border's
resize zone, out of reach.

### 6.5 The date panel (`widgets/SchedulePanel`)

```
┌────────────────────────────────┐
│ [Today] [Tomorrow] [Next week] │
│ ‹      November 2026         › │
│ Mo Tu We Th Fr Sa Su           │  ← week start from preferences
│ …  16 [17 18 19] 20 …          │  ← range: Shift-click or drag
│ All day                  (●  ) │
│ Starts  [ 10:00 ▾]             │  ← typed or picked (15-min list)
│ Ends    [ 11:00 ▾]  1 h        │
│ [Clear]                        │
└────────────────────────────────┘
```

- **The chip.** The editor's chip row gains a schedule chip in M2c's reserved place. It reads:
  - `📅 No date`;
  - `Mon 16 Nov` (an all-day day);
  - `16–18 Nov` (a range);
  - `Mon 16 Nov · 10:00–11:00` (timed);
  - `Mon 16 Nov 10:00 – Wed 18 Nov 11:00` (timed across days, ruling P14).

  It opens the panel in a `ui/Popover`; inside the full editor and on narrow screens, the same
  popover over the dialog.
- **Behaviour.**
  - Every change runs `task.setSchedule` at once. The panel's runs share the coalesce key
    `sched:<taskId>:<panelSessionId>` (ADR 0008), so one `⌘Z` undoes the whole panel session.
  - The month grid is keyboard-navigable: arrows move by day, `PageUp` / `PageDown` by month,
    `Enter` picks, `Shift+Enter` extends the range.
  - Time fields accept typing (`core/time` parsing) and offer a 15-minute list starting at the
    current value. The end list shows durations ("30 min", "1 h", …).
  - `Esc` closes the panel first, then the editor (M2c's innermost-layer rule).
- **Components.** The month grid and the time field are data-agnostic `ui/` components
  (`ui/MonthGrid`, `ui/TimeField`); the panel binding them to a task is `widgets/SchedulePanel`.

### 6.6 Commands

| Id | Args | Kind | Notes |
|---|---|---|---|
| `task.setSchedule` | `{ id; schedule: Schedule; session: string }` | data | Coalesced per panel session. Unavailable when unchanged, or for a timed schedule with `endAt ≤ startAt`. |
| `calendar.dayView` / `calendar.weekView` / `calendar.daysView` | `void` | effect | (as built, ruling P17, replacing `calendar.view {view}`: a shortcut carries no arguments. **Folded back by M4c**, ADR 0015 / A7: `calendar.view {view}` with key bindings `d` / `w` / `m`.) Titles "Day view" / "Week view" / "N days view"; shortcuts `d` / `w` / `m`. |
| `calendar.setDays` | `{ n: 2–14 }` | effect | Sets N and switches to the "days" view. |
| `calendar.today` | `void` | effect | `t`. |
| `calendar.prev` / `calendar.next` | `void` | effect | `←` / `→`; "Previous period" / "Next period". |
| `calendar.zoomIn` / `calendar.zoomOut` / `calendar.zoomReset` | `void` | effect | For the palette (M4); no shortcut (`⌘=` / `⌘-` belong to the browser). Pinch and wheel update the same per-device value through the port, without a command per frame; the final value is written once. |
| `calendar.toggleHeader` | `void` | effect | "+N" / `⌄`. |
| `settings.weekStart` | `{ day: 0–7 }` | data, not undoable | 0 = "Locale default". |
| `settings.timeFormat` | `{ format: "locale" \| "24h" \| "12h" }` | data, not undoable | |
| `settings.defaultDuration` | `{ min }` | data, not undoable | 15, 30, 45, 60, 90, 120 in the UI; any valid value through the command. |

- **When.** The `calendar.*` commands are available on the home route while the calendar is
  shown (wide screens always; narrow screens on the calendar pane). Their single-key shortcuts
  follow the keymap's existing rule (off while typing).
- **New context.** `CommandContext` gains `calendar: CalendarView`, the per-device view state
  implemented by `app` like `SidebarView`: view, days, zoom, header expanded, and
  `scrollTo(target: { today } | { by: periods })` answered by the mounted calendar.
- **Settings screen.** It gains a "Calendar" section (week start, time format, default duration)
  whose controls run the settings commands.

### 6.7 Per-device view state (`app/calendar-view.svelte.ts`)

- `{ view, days, pxPerMin, headerExpanded }` in `localStorage` (`tp.calendar`), parsed by a pure
  `model/calendar-view.ts` (as `sidebar-view`). A broken value falls back to defaults.
- Defaults: Week on wide screens, Day on narrow ones (first run only); 3 days; 1 px/min;
  collapsed header.

## 7. Temporal loading (`app/main.ts`)

- Before mounting, if `globalThis.Temporal` is missing, `await import("temporal-polyfill/global")`.
- The import is a separate chunk with a `size-limit` entry (≤ 22 KB gz; ~19.6 KB per its
  README). It never enters the shell chunk, and browsers with Temporal never fetch it.
- No `modulepreload` for it (Chromium would fetch it needlessly).
- Pinned exact version.
- Types come from the TypeScript lib (`esnext.temporal`) or the polyfill's types; the plan picks
  whichever `svelte-check` accepts.

## 8. ADR 0011 — preferences and view state

- **Synced preferences.** `user_settings` holds synced preferences only. View state (view, N,
  zoom, header height and expansion) is per device. Amends foundation §5.1's field list and §2.1
  "persisted per user" for zoom.
- **Settings are not undoable.** A `data` command result may carry `undo: false`. The runner
  then sends its mutations as usual but pushes no undo entry and leaves the history untouched: it
  neither ends a coalescing run (ADR 0008) nor clears redo. A reject of such a mutation rolls it
  back and shows the usual notice.
- Amends invariant 4 ("one command = one undo step") in root `AGENTS.md`: "…; a preference
  change is no undo step (ADR 0011)". Foundation §6.7 and §8.2 point to it.

## 9. Verifications

### 9.1 Ribbon — the plan's first task, a gate

A spike on the branch, kept as the e2e budget test:
- the scroller of §6.2 with sticky date row, header and gutter;
- windowed columns, mandatory snap, re-anchoring;
- `--px-per-min` zoom;
- 500 static cards in the visible week plus the buffers.

Pass criteria (builder check: the frame budgets bind in Chromium only, where frame timing is
trustworthy; headless WebKit's synthetic scrolling and rAF timing are not, so WebKit checks
correctness and the owner's Safari check covers Safari's smoothness):

1. **Chromium:** a horizontal scroll across 30 days and a smooth `←`/`→` period jump keep every
   frame ≤ 20 ms. As with the drag budget (HANDOFF §5), a flaky reading is rerun alone before
   it counts.
2. **Chromium:** a zoom from 1 to 4 to 0.25 px/min keeps frames ≤ 20 ms with no card re-render
   (counted).
   *As built (owner, 2026-11-14, ruling G3):* the first two frames of a zoom gesture may take
   ≤ 34 ms (one missed vsync, from a cold layout pass of 9–14 ms after a pause); every later
   frame stays ≤ 20 ms. The zoom variable is a registered, non-inherited `@property` set on the
   canvas only, and cards are placed in % of their column. `content-visibility` on the columns
   was tried and dropped: it skipped nothing and hurt the scroll criterion.
3. **Chromium and WebKit:** the header never misaligns from the grid while scrolling (sampled
   positions equal each frame).
4. **Chromium and WebKit:** re-anchoring after a long scroll leaves the left visible day and its
   pixel offset unchanged.
5. **Chromium and WebKit:** zoom keeps the minute under the pointer in place, and snapping
   settles on a day boundary.

Then the owner checks in real Safari on a Mac with a trackpad, and on an iPhone if at hand.
Playwright cannot synthesise trackpad momentum, gesture events or iOS scrolling. The checks:
pinch, momentum with snap, re-anchoring after a long fling, the sticky header with no lag.
This is the foundation §15 Safari pinch item.

If any of these fails: stop, report, and propose an alternative to the owner. No workaround is
built.

*(As built: the owner's check in real Safari (macOS 27, trackpad) found two defects that
Playwright's WebKit did not reproduce, both fixed (4b99cae): the ribbon drifted to today − 366 on
load and on Today (§6.2 Snapping), and the scroll was jerky (§6.2 Zoom). Playwright's WebKit
ships Temporal (§9.2) and has native scrolling unlike Safari's, and it reproduced neither; real
Safari is the check. The tool was console probes in Safari's Web Inspector (a timeline of
`scrollLeft`, wheel and `scrollend` events, A/B of a passive wheel listener); safaridriver could
not connect from the Claude app. The final Safari check (smooth scroll, pinch zoom, Today) and
Chrome's trackpad touch passed. The Android two-pointer pinch under `touch-action: pan-x pan-y`
(a possible `pointercancel`) was not device-checked, and no iPhone check is recorded.)*

### 9.2 Temporal

Re-checked 2026-11-14:
- Chrome/Edge 144+ and Firefox 139+ ship Temporal;
- Safari stable (26.x) and every iOS browser do not;
- it is in Safari Technology Preview since mid-2026.

So the polyfill is needed (§7), and the Playwright WebKit run exercises it.

*(As built, ruling P5: the last half is wrong. Playwright's WebKit ships Temporal, so the
polyfill is not exercised there. The polyfill path is pinned by `e2e/temporal-polyfill.spec.ts`,
a Chromium e2e in the mock project that deletes `globalThis.Temporal` with an init script, asserts
that the polyfill chunk is requested and that the app mounts. Node tests get Temporal from
`test/setup-temporal.ts`, which imports the polyfill only where it is missing, ruling P2.)*

## 10. Testing and budgets

### 10.1 Tests

- **Go:** §3.5.
- **Vitest (node):**
  - `core/time`: conversions, local day of an instant around DST in `Europe/Berlin` and
    `America/New_York`, week start per ISO day and locale, typed-time parsing table, 24/12 h
    formatting;
  - `model/schedule`: transitions, backlog → todo, masks, unchanged → nothing;
  - `model/settings` defaults;
  - the multi-key index (diffing, `long`, bucket math);
  - `dayItems` (zones, midnight crossing → header, done flagged, trashed and backlog
    excluded);
  - `layoutDay` and `layoutHeader` (packing, `prev` stability, overflow counts);
  - ribbon geometry (window, snap, re-anchor);
  - `calendar-view` parsing;
  - commands (`task.setSchedule` coalescing and undo, `calendar.*` availability,
    `settings.*` leave the undo stack untouched, redo kept);
  - the runner's `undo: false`.
- **Vitest (browser):**
  - `ui/MonthGrid`: keyboard, range, week start;
  - `ui/TimeField`: typing, list, invalid;
  - `widgets/SchedulePanel`: each transition runs one coalesced command, `Esc` order.
- **Playwright:**
  - The Temporal polyfill path is pinned by a Chromium e2e with `Temporal` deleted
    (`e2e/temporal-polyfill.spec.ts`, ruling P5; see §9.2).
  - The calendar specs live in `e2e-auth/` and also run in a new `auth-webkit` project: the
    real server stack, like `auth`, with `browserName: "webkit"` and a `testMatch` for the
    calendar specs. Budget specs run in Chromium only (§9.1). This adds a prerequisite:
    `pnpm exec playwright install webkit`.
  - Flows:
    - schedule a task in the editor panel (timed, all-day, a range, clear) and see the card or
      bar appear and move;
    - one `⌘Z` undoes the panel session;
    - click a card → compact editor beside it; double-click → full;
    - complete from a card;
    - `d` / `w` / `m` and N;
    - `←` / `→` / `t` positions;
    - `Ctrl`+wheel zoom anchored at the pointer;
    - reload keeps view, N and zoom;
    - a week-start change in settings re-aligns Week, reaches a second browser context, and is
      not undone by `⌘Z`;
    - a phone viewport opens Day and swipes one day with snap;
    - overlapping cards side by side;
    - "+N" expands the header.

### 10.2 Budgets (foundation §12.1, production runtime per ADR 0009)

- **Shell** ≤ 150 KB gz (today ~103 KB); the polyfill chunk ≤ 22 KB gz; the editor chunk is
  unchanged.
- **Scroll and zoom:** 60 fps, no frame > 20 ms, with 500 tasks in the visible week (§9.1,
  then re-run on the real calendar with seeded tasks).
- **First calendar paint:** from the store being ready to the first painted week with 500 tasks
  in view plus the buffers ≤ 100 ms (part of the 500 ms warm start).
- **One task change** (e.g. a delta moving a card) → the affected day re-laid out and painted
  ≤ 16 ms p95. `dayItems` + `layoutDay` for a day of 100 tasks ≤ 2 ms p95.
- **Index:** applying a change to a task re-indexes it in ≤ 0.1 ms p95. A `tasksInDays` query
  for a 21-day window over 10 000 tasks ≤ 1 ms p95.

**As built** (rulings G2, G3, P20, P25; measured in Task 12 on the production build, headless
Chromium, an M-series Mac, `calendar-budget.spec.ts` and the Node budgets):
- **The load.** The frame and paint budgets bind at the spec's load: 500 tasks in the visible
  week (ruling P25, owner). Ruling G2's reading, 500 tasks in view *plus the buffers* (~72 cards
  on every rendered day, ~1500 cards in the DOM), is a stress run that is printed, not asserted,
  in the ribbon harness. On the real app at that density the first paint is ~150 ms and a zoom
  misses about every other frame (~28 ms of main thread per frame, mostly paint of ~1500
  positioned cards); scroll holds and a moved card stays ≤ 11 ms. Narrowing the rendered window
  or hiding the buffer columns during a zoom would fix it and is not built.
- **Zoom (G3).** The first two frames of a zoom gesture ≤ 34 ms (one missed vsync); every later
  frame ≤ 20 ms. At the spec's load the first two measured 16.5–33.4 ms, later frames ≤ 16.8 ms,
  with 0 card mutations.
- **First paint:** 46–60 ms (≤ 100), measured from the hydration's last IndexedDB read, so an
  upper bound of "store ready → painted week".
- **Scroll:** a 30-day scroll plus `t`, `→`, `←`: every frame ≤ 16.8 ms. A far `t` (an instant
  jump, ruling P20) is held to the first-paint budget: its first two frames ≤ 100 ms (measured
  33–50 ms), later frames ≤ 20 ms, because the jump paints a week the ribbon has not rendered,
  which is first-paint work; spreading it over frames would show columns popping in.
- **One task change:** p95 7.3–8.6 ms (≤ 16). `dayItems` + `layoutDay` for a 100-task day: p95
  0.85 ms (≤ 2).
- **Index:** re-indexing one task p95 ~0.025 ms (≤ 0.1). `tasksInDays` for 21 days: 0.25 ms
  through `$derived` after the ordered reads sort plain copies of the rows instead of the `$state` proxies (it measured 0.86–0.98 ms before, and
  flaked about 1 run in 4). Reading three days a column at a time, as the calendar does, is
  ~0.1 ms. At 100 tasks a day over 23 buckets it was 1.44 ms before that change.
- **Size:** shell 126.06 KB gz (≤ 150); the Temporal polyfill chunk 19.33 KB (≤ 22); the editor
  chunk 144.39 KB (≤ 145). The shell budget counts every chunk the shell entry loads (app and ui,
  ruling P6); the schedule panel, `MonthGrid` and `TimeField` are statically in the shell.

## 11. Layering

- **Server:** `planner/settings` (layer 3), the codec in `sync/entity`. `layering.Blocks` gains
  the planner package.
- **Web:**
  - `core/time.ts`;
  - `model/schedule.ts`, `model/settings.ts`, `model/calendar.ts`, `model/ribbon.ts`,
    `model/calendar-view.ts`;
  - `ui/MonthGrid.svelte`, `ui/TimeField.svelte`;
  - `widgets/SchedulePanel.svelte`;
  - `commands/defs/calendar.ts`, `commands/defs/settings.ts`;
  - `features/calendar/` (new feature directory with its `AGENTS.md`: `Calendar.svelte`,
    `DayColumn.svelte`, `HeaderLanes.svelte`, `Card.svelte`, `NowLine.svelte`, the
    ribbon / zoom controllers as `.svelte.ts`);
  - `app/calendar-view.svelte.ts`.
- **Rules:**
  - a lint rule forbids `Temporal` outside `core/time` and `app/main.ts`;
  - `features/calendar` never imports `features/sidebar` (existing rule).
- **Docs:** every touched `AGENTS.md` (proto, planner, sync, sync/entity, web sync, core, model,
  ui, widgets, commands, features, features/account, app, root) is updated in the same commit as
  its change.

## 12. Carried items and where they land

| Item | M3a |
|---|---|
| Temporal (M2c §9.2) | done here (§7, §9.2) |
| Safari pinch (foundation §15) | gate task + the owner's manual check (§9.1); done, it found and fixed two Safari defects (§9.1) |
| Sorbet look (HANDOFF §4) | cards and header bars (§6.3); the dashed ghost card is M3b |
| Touch-scroll cost of non-passive `touchmove` (M2b) | M3b |
| Windowing helper from `Sidebar.svelte` | not needed: the ribbon windows by day columns with its own geometry (`model/ribbon`), and the sidebar's row windowing stays where it is |

## 13. Definition of done

- Everything in §3–§8 is implemented, the tests and budgets of §10 are green, and `make check`
  is green (now with the WebKit project).
- The owner has done the Safari manual check (§9.1).
- ADR 0011 is written; root `AGENTS.md` invariant 4, status and prerequisites (WebKit) are
  updated; foundation §5.1, §6.7 and §8.2 point to ADR 0011.
- Every touched `AGENTS.md` is updated. HANDOFF is updated (M3a done, next: M3b spec).
