# M3b — Calendar Gestures Design

- **Status:** implemented 2026-11-15 on `m3b/calendar-gestures` (see the [plan's as-built deviations](../plans/2026-11-15-m3b-calendar-gestures.md#as-built-deviations) and [ADR 0012](../adr/0012-calendar-gestures.md)).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.1 (calendar), §5.2 (schedule
  rules), §8 (commands), §9.2 (gesture state machine), §12.1 (budgets), §13 (M3). Builds on
  [M3a](2026-11-14-m3a-calendar-grid-design.md) (the ribbon, cards, header lanes, `model/schedule`,
  `task.setSchedule`, the per-device `CalendarView`) and [M2b](2026-11-13-m2b-lists-sidebar-design.md)
  (`model/gesture`, `widgets/drag`, the touch hold). Adds ADR 0012 (§9).
- **Milestone split (owner, 2026-11-14):** M3a calendar grid → **M3b calendar gestures** (this).
- **Development is local-only.**

---

## 1. Intent

M3a shows scheduled tasks on an endless ribbon of days; changing a date still goes through the
editor's date panel. M3b makes the grid itself the way to plan: you draw a task where it belongs,
drag it to another time or day, pull its edges to change how long it lasts, and drop tasks from
the sidebar straight into the day. This is what makes todopia "calendar-first" (root
`AGENTS.md`) and what TickTick users expect from a planner.

**Goals**

- **Create** a task by dragging on an empty slot of the grid (any duration), by clicking an empty
  slot (the default duration), or by clicking an empty header cell (an all-day task). Each
  opens a **draft**: a dashed ghost card with a title field; `Enter` creates the task, `Esc` or an
  empty title leaves no trace (owner, 2026-11-15).
- **Move** a grid card to another time or day, and a header bar to other days.
- **Resize in time:** a grid card's top and bottom edges.
- **Stretch across days:** a header bar's left and right edges. Grid cards have no horizontal
  edges (owner, 2026-11-15).
- **Change kind by moving:** a grid card moved into the header becomes all-day; a header bar
  moved into the grid becomes timed with the default duration (owner, 2026-11-15).
- **Touch does everything** (owner, 2026-11-15): a 300 ms hold starts a gesture; a held card is
  **lifted** and shows round handles (top / bottom on grid cards, left / right on header bars), as
  in the iPhone's Calendar.
- **Drop from the sidebar** onto the grid (timed, at the drop slot, default duration) or the header
  (all-day, that day), on screens ≥ 768 px.
- **Resize the header** by dragging its bottom border, in whole lanes, per device.
- **The ghost** in Sorbet's dashed look (<https://better-design.com/design-systems/sorbet#week-calendar>),
  drawn with Loam's tokens.
- **Every gesture changes the store once, on commit**: one mutation, one undo step (invariants 3,
  4, 12).
- **Measure the touch-scroll cost of the drag sources' non-passive `touchmove`** (the M2b
  follow-up, HANDOFF §5) and keep it off the scroll path (§8.1).

**Non-goals (M3b)**

- Dragging from the calendar to the sidebar (to unschedule or change the list).
- Moving several tasks at once (multi-select).
- A task crossing midnight made by a gesture: in the grid, every gesture stops at 00:00 and 24:00;
  a cross-midnight timed task is made in the editor's date panel (§4.3).
- Keyboard equivalents of the gestures (move by keys, "go to slot") → M4's keyboard layer.
- A snap-step setting: the step is 15 minutes, `Alt` turns it off (foundation §9.2 says "setting";
  there is no such setting yet, and none is added).

**Non-goals (later)** — recurring occurrences (M5), dragging onto Month / Agenda views (the `⇧M`
seam).

**Anti-goals** (a failure even if it works)

- The store, a mutation or a re-render of other cards during a gesture (invariant 12): only the
  ghost moves, by `transform`.
- A drag that stutters with 500 tasks in the visible week, or that fights the ribbon's own
  scrolling (a settle or re-anchoring mid-drag, the view jumping on drop).
- A touch scroll on the grid that waits for the main thread because a card has a non-passive
  `touchmove`, or a scroll that turns into a gesture without the hold.
- An accidental task: a stray click that closes the editor and also opens a draft, or a draft
  left behind as an "Untitled task".
- `⌘Z` needing two steps to undo one gesture, or undoing a header-height change.
- A gesture that silently moves a task by an hour near a DST change, or rewrites a schedule the
  gesture did not change.

## 2. Approaches (decided)

Decided with the owner in brainstorming (2026-11-15):

| Question | Decision | Rejected |
|---|---|---|
| After drag-to-create | **Draft**: a ghost with a title field; `Enter` creates (one step), `Esc` / empty leaves nothing | Create "Untitled task" at once and open the compact editor (an abandoned draft stays, or needs a "closed empty → delete" special case and two undo steps) |
| Stretch across days | **Header bars only**; grid cards resize in time only; moving between grid and header changes the kind | Horizontal edges on grid cards (the card would jump into the header mid-gesture, being "across midnight"; edges too narrow for a finger) |
| Touch | **Everything**: hold 300 ms; a held card lifts and shows handles; after the touch gate, **two touches** (hold lifts, a second touch drags) | Create and move only, duration through the editor's time fields |
| Engine | **A:** the shared press core (`model/gesture`) + a pure calendar resolver (`model/calendar-gesture`) + the calendar's own DOM controller; **drop zones** in `widgets/drag` for sidebar → calendar | B: one generic 2-D drag engine for sidebar and calendar (rewrites M2b's tested drag layer for no gain A lacks); C: native HTML5 drag-and-drop for the sidebar (no touch, no control of the ghost, a second gesture system) |

My calls, accepted with the playback (owner: "all good"):

- A plain click on an empty grid slot opens a draft of the default duration at the 15-minute slot
  under the pointer. If the editor (popover or dialog) is open, that click only closes it.
- The draft's list is the one `task.create` already picks: the sidebar's target list, else the
  Inbox (Priority grouping: the Inbox at the grouping's target priority).
- In the grid, move and resize stop at 00:00 and 24:00 (§4.3).
- A timed bar crossing midnight moves in the header by whole days and keeps its times.
- The header's bottom border sets the collapsed height in whole lanes, per device; "+N" still
  expands it to fit every lane.
- Dragging from the calendar to the sidebar and multi-select are out of M3b.

Calls made while writing this spec (each can be corrected in review):

- **Draft blur:** pressing outside a draft with a typed title creates the task (typing is never
  lost); with an empty title it discards. `Esc` always discards.
- **After `Enter`** the draft becomes the real card; no editor opens (a click on the card opens it,
  as for any card).
- **Snap:** with the 15-minute step a duration is at least 15 minutes; with `Alt` the step is one
  minute and the minimum is 5 minutes.
- **A move keeps the grab offset:** the task's start follows the pointer minus where in the card it
  was grabbed, then snaps; its duration is kept.
- **Zoom is off during a gesture** (pinch and Ctrl-wheel are ignored until it ends), so the
  pointer's minute never changes under a moving ghost.
- **The header height** is 1–8 lanes; a border drag while expanded sets the lanes and collapses.
- **Lifted (touch):** a tap on the lifted card opens the compact editor; a tap elsewhere, a scroll
  or `Esc` lowers it. While lifted, dragging the body or a handle needs no second hold.
- **Header-cell drag** (builder check): a drag along the header from an empty cell makes a
  multi-day all-day draft over the days it covers; vertical movement is ignored (a drag from the
  header into the grid stays an all-day range). A click is one day.
- **Touch taps on empty space never create** (builder check): on a touch pointer a tap on an empty
  slot or header cell does nothing (it may close the editor); creating needs the hold, as on the
  iPhone. If the editor is open when the press starts, a tap only closes it and a hold still
  creates.
- **A timed bar keeps crossing midnight** (builder check): resizing a timed bar's edge cannot bring
  its end onto its start day; the end day is clamped to at least the day after the start (wall
  times kept), so the bar never turns into a grid card mid-gesture.
- **Wall-clock durations** (builder check): grid gestures keep the duration the user sees, in wall
  minutes: a 10:00–11:00 card dropped on a DST day is 10:00–11:00 there, and a card dropped across
  the skipped or repeated hour keeps the wall times under the ghost (a wall time inside the gap
  resolves with Temporal's `"compatible"` disambiguation). `model/schedule`'s panel transitions
  keep elapsed time; the gesture resolver has its own wall-time transitions.
- **A draft stays until resolved** (builder check): scrolling never drops it; the overlay is not
  windowed, so the draft keeps its place (by day index) even when its column leaves the window.
- **Mouse edges:** a grid card's resize zones are its top and bottom 6 px, a header bar's its left
  and right 6 px (cursor `ns-resize` / `ew-resize`); on a card shorter than 24 px only the bottom
  zone exists, on one shorter than 12 px none (move only; zoom in to resize). One of these 6 px
  zones (not the touch handles of a lifted card or bar, §5.3) dragged across its own axis is a move (owner report, 2026-11-15: a quick grab often lands in a zone, and
  the card snapped back): a card's top or bottom zone whose drag starts sideways (`|dx| > |dy|` at
  the 4 px threshold) moves the card, a bar's start or end zone whose drag starts vertically moves
  the bar; a tie stays a resize (`model/calendar-gesture` `directed`).
- **The drop point:** over the calendar, a drop is proposed at the release's own point (Chrome
  aligns `pointermove` to frames but dispatches `pointerup` at once, so a fast hand releases a frame
  ahead of the ghost, or before any frame showed it; owner report, 2026-11-15: the card snapped
  back). Released outside the calendar (the toolbar, the sidebar, beyond the window), the drop is
  the ghost's last proposal: what was shown happens (plan Review Focus 1).
- **A lost capture is not a cancel** (mouse, pen): Chrome may release the pointer capture when the
  button goes up and send no `pointerup` (owner's logs, 2026-11-15). The next pointer event
  decides: a move with no button or a new press anywhere is the release (the drop at the last point
  shown); a move with the button down goes on dragging. Until then the drag is frozen (no
  auto-scroll, no new point: a scroll meanwhile moves no drop), and `Esc` cancels with no release
  awaited (the button is up). A window blur still cancels. The sidebar's drag (`widgets/drag`)
  does the same, except that its drop is resolved again at the last pointer position against the
  current scroll (a wheel scroll while lost, with no pointer move, can move its drop; a follow-up).

## 3. What exists and what changes

- **`model/gesture`** (M2b) already decides press / drag / click / touch hold / scroll. It gains
  one additive option (builder check): `down` may carry `hold: false`, making a touch press behave
  like a mouse press (drag after 4 px, no hold, no scroll output) — used on a lifted card's body
  and handles (§5.3). Its tests and `AGENTS.md` follow. Foundation §9.2's creating / moving / resizing states are what the caller makes of
  `dragging` from where the press started (its own header comment). The lifted state is the
  calendar's (§5.3), not the core's.
- **`widgets/drag`** (M2b) drives the sidebar's drags inside one scroller. It gains drop zones
  (§6) and is otherwise unchanged.
- **`task.setSchedule`** (M3a) already writes one schedule UPDATE (and backlog → todo). Gestures
  run it with a fresh `session` per gesture, so each gesture is its own undo step.
- **`task.create`** gains an optional `schedule` (§7).
- **`CalendarView`** (per device) gains `headerLanes` (§5.6).
- **`Ribbon`** gains a hold that suspends its rest work during a gesture (§5.5).

## 4. Model (`lib/model`, layer 3)

### 4.1 `model/calendar-gesture.ts` (pure, no DOM)

The calendar's meaning of a gesture, unit-tested like `model/drop`. Inputs are ribbon coordinates
already converted by the DOM layer: a **point** is `{ day: epochDay; minute: number }` (fractional
minute of the device zone's wall clock) in the grid, or `{ day; header: true }` in the header.

```ts
type Press =
  | { kind: "slot"; at: GridPoint }                       // empty grid slot
  | { kind: "headerCell"; at: HeaderPoint }               // empty header cell
  | { kind: "card"; id: string; part: "body" | "top" | "bottom"; at: GridPoint }
  | { kind: "bar"; id: string; part: "body" | "start" | "end"; at: HeaderPoint }
  | { kind: "sidebar"; id: string };                      // a drop-zone drag (§6)

type Proposal =
  | { kind: "draft"; schedule: Schedule }                 // create: shown as the dashed ghost
  | { kind: "change"; id: string; schedule: Schedule }    // move / resize / drop
  | { kind: "none" };                                     // nothing would change, or not allowed

function propose(press: Press, task: Task | undefined, pointer: Point,
                 o: { snap: boolean; zone: string; defaultDurationMin: number; now: Instant }): Proposal;
```

- **Create (slot):** the range between the press minute and the pointer minute, either direction,
  snapped (floor for the earlier end, ceil for the later), at least the minimum duration, clamped
  to 00:00–24:00 on the press day (a drag into another column keeps the press day). A click
  (no drag) gives `[floor15(press), + default duration]`, clamped to end ≤ 24:00 (shifted earlier
  if needed).
- **Create (header cell):** all-day from the press day to the pointer's day (either direction;
  a click = one day); the pointer's vertical position is ignored.
- **Move card in the grid:** start = pointer minute − grab offset, snapped; duration kept; day =
  the pointer's day; clamped so that 00:00 ≤ start and end ≤ 24:00.
- **Move card into the header:** all-day on the pointer's day (one day).
- **Move bar in the header:** shifted by whole days (pointer day − grab day), span kept; a timed bar
  keeps its wall times and its duration.
- **Move bar into the grid:** timed on the pointer's day, start = the pointer minute snapped,
  default duration, clamped to the day.
- **Resize top / bottom:** the edge follows the pointer minute, snapped, the other edge fixed;
  at least the minimum duration; within the card's own day (the pointer's day is ignored).
- **Resize bar start / end:** the edge's day follows the pointer's day; `start ≤ end`; an all-day
  bar stays within the planner's 366-day span; a timed bar keeps its wall times at both ends, its
  end day stays at least one day after its start day (it keeps crossing midnight, §2), and it
  stays within the 14-day limit (M3a §5.2).
- **Sidebar drop:** grid → timed at the pointer minute snapped, default duration, clamped; header →
  all-day that day. A task already scheduled is rescheduled the same way.
- **Times** are device-zone wall times; a written timed schedule gets `tz` = the device zone (the
  M3a rule for edits, §5.2 there). Moves and resizes keep **wall-clock** start, end and duration
  (§2), computed through `core/time` (never minutes × 60 000 on instants), so a DST day keeps
  the wall times the user dropped on; a wall time that does not exist (spring forward) resolves
  with Temporal's `"compatible"` disambiguation, then the minimum duration applies.
- A proposal equal to the current schedule (`sameSchedule`) or breaking `validSchedule` is
  `none`: the ghost shows it as not allowed, and a drop does nothing.

### 4.2 Snapping

`snapMinute(m, snap)` → the nearest multiple of 15 (snap on) or a whole minute (off). Minimum
duration `MIN_GESTURE_MIN` = 15 with snap, 5 without (§2).

### 4.3 The midnight rule

In the grid a timed task stays within one local day: every proposal clamps to 00:00–24:00, and a
card already crossing midnight is a header bar, never a grid card. Making a cross-midnight timed
task is the date panel's job.

## 5. The calendar (`features/calendar`)

### 5.1 Press targets

The DOM layer decides the `Press` from the pressed element:
- a grid card's `.card` body / its resize zones (`data-part="top|bottom"`); a header bar's body /
  zones (`data-part="start|end"`);
- an empty slot = a press on a day column's background (not on a card);
- an empty header cell = a press in the header box on no bar;
- the checkbox, "+N" and the corner's `⌄` are never gesture sources (their own click wins), as
  `widgets/drag`'s `NO_DRAG_SELECTOR` does for rows.

### 5.2 The gesture controller (`gestures.svelte.ts`)

One controller per calendar, attached to the ribbon's scroller (one delegated `pointerdown`, no
listener per card):
- feeds `model/gesture` with pointer samples and runs the touch-hold timer (as `widgets/drag`);
- on `start`: pointer capture on the scroller (cards may unmount while auto-scrolling), `hold()`
  on the ribbon (§5.5), zoom suspended, the source card dimmed in place (a class on it, nothing
  else re-renders);
- per animation frame: auto-scroll (both axes, §5.4), convert the pointer to a point, call
  `propose`, and place the ghost if the proposal changed;
- on `drop`: run exactly one command (§7) for a `change`, or open the draft for a `draft`; release
  the hold; on `cancel` (`Esc`, `pointercancel`, lost capture) nothing changes;
- on `click`: a card → `task.open {id}` (as today); a double-click → `task.open {id, mode: "full"}`;
  an empty slot or header cell → a draft (unless the press closed an open editor, §5.7);
- `Esc` during a gesture is handled in the capture phase and stopped, so it never reaches the
  editor or the keymap (M2b's rule).

### 5.3 Touch: hold, lift, handles

- A touch that moves more than 8 px before 300 ms is a scroll (M2b's slop): no gesture. A touch
  tap on empty space creates nothing (§2).
- *Superseded by [ADR 0094](../adr/0094-phone-lists-under-the-calendar.md) (2026-12-23): a hold carries the card in the same touch.*
- **Two touches** (owner, 2026-11-15, after the touch gate, §8.1): a hold never turns into a drag
  in the same touch. The browser decides at `touchstart` whether a touch may scroll, so a drag
  that starts mid-touch cannot reliably stop the scroll without slowing every touch scroll.
- **Hold on an empty slot** → a draft of the default duration at the 15-minute slot under the
  finger (no range in the same touch; the draft's handles set the duration once it is created as
  a card, or the date panel does).
- **Hold on a card or bar** → it **lifts** (a raised shadow, handles shown). Movement in the same
  touch after the hold is ignored (the browser may scroll; the card stays lifted).
- **While lifted:** a new touch on the body moves it and a new touch on a handle resizes it, both
  without a hold (these two elements take `touch-action: none` while lifted, and their presses go to
  `model/gesture` with `hold: false`, §3). A tap on the body opens
  the compact editor and lowers it; a tap elsewhere, a scroll, or `Esc` lowers it. One card is
  lifted at a time.
- **Handles:** round, 10 px visible, a 44 px hit target, centred on the top and bottom edge of a
  grid card or the left and right edge of a header bar.
- The calendar adds no `touchmove` listener anywhere: a touch that may drag (a lifted body or
  handle) is known at its `touchstart` through `touch-action: none`, so the browser never starts a
  scroll for it, and every other touch scrolls on the compositor.

### 5.4 The ghost and the draft

- **The ghost** (`Ghost.svelte`): a dashed card in Sorbet's style (a dashed 1.5 px border in the
  list's strong hue, its pastel surface at reduced opacity, the time range or the dates as its
  text). It lives in an overlay layer of the ribbon's canvas, above the columns and the header,
  positioned by `transform: translate(...)` and sized by CSS variables; it never belongs to a
  column (it crosses them, and columns are windowed). In the header it has the bar's shape. A
  `none` proposal shows the ghost at the last allowed place with a "not allowed" style.
- **The draft** is a ghost that stays after the drop, with a title `<input>` focused in it (a
  grid draft or a header draft). It is calendar UI state, not data: nothing is in the store until
  `Enter`. It scrolls with the canvas and stays until resolved, even when its column leaves the
  rendered window (§2).
  `Enter` runs `task.create {title, schedule}` (§7) and the real card replaces it. `Esc` discards;
  a press outside discards an empty one and creates a titled one (§2). Starting another gesture
  first resolves the open draft the same way.
- **Accessibility:** the draft's input has the label "New task, {day}, {range}"; the lifted card
  announces "Lifted. Drag to move, use the handles to change the time" once (an `aria-live`
  region).

### 5.5 Ribbon hold and auto-scroll

- `Ribbon` exports `hold(): () => void`. While held, a rest does no settle, no re-anchoring and no
  `onrest`; the window still follows the scroll (auto-scroll must render the days it reveals).
  Releasing the last hold runs one rest, which settles on the nearest day edge where there is no
  CSS snap. In WebKit (CSS snap), auto-scroll turns `scroll-snap-type` off while held and back on
  at release (the harness does the same in M3a).
- **Auto-scroll:** within 40 px of the scroller's top or bottom (below the sticky rows) it
  scrolls vertically, within 40 px of the left (right of the gutter) or right edge horizontally,
  at up to 20 px a frame (`widgets/drag`'s `autoScrollSpeed`, applied per axis). Horizontally only once the pointer
  has rested in the strip for 600 ms (owner, 2026-12-24: every task dragged in from the sidebar crosses it, and the days
  slid under it); when the pointer leaves the strip, days that scrolled glide onto the nearest day edge, still held.

### 5.6 Header height

- `CalendarView.headerLanes` (1–8, default 2 = M3a's fixed height) in `tp.calendar`. A broken or
  missing value falls back to 2 (`parseCalendarView`).
- The header's bottom border (a 6 px zone, `row-resize` cursor; a 44 px target on a coarse pointer)
  is a drag source: the height follows the pointer in whole lanes live, by the `--header-px`
  variable only (M3a §6.4: the variable moves header and grid in one frame), and the drop runs
  `calendar.setHeaderLanes {n}` once. While expanded, the drop also collapses.
- `calendar-state`'s `COLLAPSED_LANES` becomes the view's `headerLanes`.
- **Amendment (2026-11-17):** the border sets the visible height; bars needing more lanes scroll
  inside the header (M3a §6.4 amendment), so an expanded header is at most 8 lanes and a drag of its
  border starts from that height. Header gestures read no lane offset: the day is the pointer's x,
  the part is the DOM's, and the ghost and draft sit in lane 0 of the header overlay.

### 5.7 The editor while gesturing

- A press on an empty slot or header cell while the editor is open closes it (the host's outside
  press, unchanged; `ui/Popover` closes on a touch's lift, not its down); if that press stays a
  click, nothing else happens; if it becomes a drag (or a touch hold), the create gesture runs.
  The controller reads "an editor is open" at `pointerdown` from the editor port (the host
  already knows it), not from the press's outcome.
- Moving or resizing the open task's card keeps the popover at its last rect (M3a rulings P19,
  P22).

## 6. Drop zones (`widgets/drag`)

Sidebar → calendar crosses two features, which may not import each other (root `AGENTS.md`). The
sidebar's drag stays the drag; the calendar registers a zone that the drag consults when the
pointer is outside the sidebar's scroller.

```ts
interface DropZone<Item> {
  element(): HTMLElement | undefined;            // hit area (its client rect)
  accepts(item: Item): boolean;
  /** The pointer is over the zone (client px), once per frame while it moves or auto-scrolls. */
  over(item: Item, x: number, y: number): { allowed: boolean };
  leave(): void;
  /** The drop over the zone; the zone runs its one command. */
  drop(item: Item, x: number, y: number): void;
}
interface DropZones<Item> { register(zone: DropZone<Item>): () => void }
function createDropZones<Item>(): DropZones<Item>;
```

- `app` creates one registry per engine (`DropZones<DragItem>`) and passes it to `Sidebar` and
  `Calendar` as a prop.
- `createDrag` gains an optional `zones`. Each frame, a pointer outside its own scroller is
  hit-tested against the zones' rects; over a zone the drag hides its own row ghost and indicator
  and calls `over` (the zone draws its own ghost and auto-scrolls itself); leaving calls `leave`; a
  drop over a zone calls the zone's `drop` instead of `resolve` / `drop`. Pointer capture stays on
  the sidebar's scroller (hit-testing uses rects, not event targets).
- The calendar's zone accepts `{ kind: "task" }` items of live tasks (lists are rejected), and maps
  the pointer through the same `propose({kind: "sidebar"})`.
- Narrow screens show one pane, so no zone is ever under the pointer there; nothing special is
  done.

## 7. Commands

| Id | Args | Kind | Notes |
|---|---|---|---|
| `task.create` | `+ schedule?: Schedule` | data | One CREATE carrying the schedule fields (`createTask` gains `schedule`); unavailable for an invalid schedule. The draft runs it. One undo step; undo hard-deletes (invariant 11). |
| `task.setSchedule` | unchanged | data | Move, resize, drop: `session` = a fresh id per gesture (one undo step each, never coalesced with a panel session). |
| `calendar.setHeaderLanes` | `{ n: 1–8 }` | effect | "Set all-day lane height"; per-device, no undo (UI state, ADR 0011). The border drag runs it once on drop. |

Typing in the draft, lifting, and the ghost are UI state, not commands (no data change, nothing to
undo). The draft's `Enter` and `Esc` are the input's own keys, like the sidebar's new-task input.

## 8. Verifications

### 8.1 The touch gate — the plan's first task

M2b left a non-passive `touchmove` on every drag source (it cancels the scroll once the hold has
made a drag). The calendar adds sources on every card. The gate measures and decides before any
gesture is built:

1. **Measure** in Chromium with touch emulation (CDP `Input.dispatchTouchEvent`, a mobile
   viewport): a touch scroll that starts on a sidebar row and on a calendar card, with the
   listener (a) on every source as today, (b) only on the pressed source from `pointerdown` until
   the press ends, (c) none. Record whether the scroll is blocked by the main thread (a long task
   injected during the scroll should not stall it) and the frame times.
   Also (d): no `touchmove` listener, and the scroller's `overflow` locked (`hidden` on the
   scrolling axes) from the hold until the press ends. Browsers decide a touch sequence's
   cancelability at `touchstart`, so (b) may well fail (builder check); (d) does not depend on it.
2. **Decide:** the first of (b), (d) that reliably stops the scroll after the hold and leaves the
   scroll path free is used by both the sidebar and the calendar. If neither works, stop and report
   to the owner with the numbers before any touch gesture is built (a listener per card or on the
   scroller would put every touch scroll on the main thread, an anti-goal). The plan orders the
   mouse gestures and drop zones before the touch tasks, so this stop blocks only touch.
3. **The owner checks on an iPhone if at hand** (Playwright cannot synthesise iOS touch
   scrolling): hold a card (it lifts), then drag it (it moves without the page scrolling); a quick
   swipe on a card scrolls the calendar.

**Outcome (2026-11-15).** Neither (b) nor (d) passed: (b) depends on whether the listener reaches
the scroll thread before the first move (the calendar card scrolled in 5 of 5 runs); with (d) the
browser still starts a pan (touch-action is fixed at `touchstart`) and cancels the pointer. Today's
(a) works but delays a touch scroll that starts on a source by the main thread (~100 ms under a
100 ms busy task) and loses to a scroll when the finger jitters 1–2 px before the hold. The owner
chose the **two-touch** model for the calendar (§5.3), which needs no listener. The sidebar keeps
M2b's (a) unchanged; its scroll delay and jitter are a follow-up (HANDOFF §5).

### 8.2 Tests

- **Vitest (node):** `model/calendar-gesture` — every press kind × grid / header, snapping with
  and without `Alt`, the minimum duration, the midnight clamp, the grab offset, the 366-day and
  14-day limits, `none` for unchanged and invalid, the default-duration click, a DST day in
  `Europe/Berlin` (a move across the skipped and the repeated hour keeps the dropped wall time);
  `createDropZones` (register, hit-test order, leave); `model/gesture`'s `hold: false`; `task.create` with a schedule (one CREATE,
  undo); `calendar.setHeaderLanes` (clamp, no undo entry); `parseCalendarView` with `headerLanes`.
- **Vitest (browser, Chromium and WebKit):** the gesture controller on the calendar harness:
  synthetic pointer sequences (mouse and `pointerType: "touch"`) for create, move, resize (both
  kinds), grid ↔ header, cancel by `Esc` and `pointercancel`; the store is unchanged until the drop
  (zero engine mutations counted) and changes once on it; no card other than the source
  re-renders during a drag; the ribbon does not settle or re-anchor while held and settles once
  after; the lift and handles; the draft (Enter, Esc, blur with and without a title).
- **Playwright (`e2e-auth/`, projects `auth` and `auth-webkit`):** draw a task and name it; click a
  header cell and name it; move a card to another day and time; resize top and bottom; stretch a
  bar; move a card into the header and a bar into the grid; drop a sidebar task on the grid and on
  the header; resize the header and reload (kept); one `⌘Z` per gesture; `Esc` mid-drag; a second
  browser context sees each change. A touch flow (Chromium, mobile viewport, CDP touch): hold to
  create a default-duration draft, hold to lift then a second touch moves it, resize by a handle, a
  swipe on a card scrolls.

### 8.3 Budgets (foundation §12.1, production runtime, ADR 0009)

- **Drag with 500 tasks in the visible week:** moving a card across the week and resizing it, with
  vertical and horizontal auto-scroll, keeps every frame ≤ 20 ms (Chromium; `calendar-budget.spec.ts`
  seeding as M3a; a flaky reading is rerun alone first). During the drag, zero card mutations
  other than the source's class and zero store mutations.
- **Commit:** from `pointerup` to the moved card laid out at its new place and painted ≤ 16 ms p95
  (the interaction-to-paint budget).
- **Shell size** ≤ 150 KB gz (126 KB at M3a).

## 9. ADR 0012 — calendar gestures

Records where M3b refines foundation §2.1 and §9.2:
- drag-to-create (and a click on an empty slot or header cell) opens a **draft** that creates the
  task on `Enter`, instead of creating it and opening the mini popover;
- **stretching across days is for header bars only**; moving between the grid and the header
  changes the schedule's kind;
- **grid gestures stop at midnight**; cross-midnight timed tasks come from the date panel;
- touch gestures start with the 300 ms hold, and a held card is **lifted** with handles (a state
  of the calendar's controller beside §9.2's machine); moving or resizing it is a second touch
  (the touch gate, §8.1: a drag cannot start reliably mid-touch without slowing touch scrolling);
- the snap step is a constant 15 minutes (no setting), `Alt` → one minute;
- sidebar → calendar goes through `widgets/drag` drop zones, so features stay independent.

Foundation §2.1 and §9.2 get a pointer to it.

## 10. Layering

- **Web:** `model/calendar-gesture.ts`; `widgets/drag/zones.ts`; `features/calendar/gestures.svelte.ts`,
  `Ghost.svelte`, `Draft.svelte` (or the ghost with a draft mode — the plan decides), the handles in
  `Card.svelte` / `HeaderLanes.svelte`. No new directory, so the layering table only gains files in
  existing layers; `features/calendar` still imports no other feature.
- **Server:** none. No proto or migration change (the schedule fields exist).
- **Docs:** `AGENTS.md` of `model`, `widgets`, `features/calendar`, `features/sidebar`, `commands`,
  `app`, root (status), in the same commit as each change.

## 11. Carried items

| Item | M3b |
|---|---|
| Touch-scroll cost of non-passive `touchmove` (M2b) | measured by the gate, §8.1; the calendar needs no listener (two touches); the sidebar keeps M2b's, a follow-up |
| The dashed ghost card (M3a §12) | §5.4 |
| Header height fixed at 2 lanes (M3a §6.4) | resizable, §5.6 |
| R8 during a settle (M3a follow-up) | not M3b; stays open |

## 12. Definition of done

- Everything in §4–§7 is implemented; the tests and budgets of §8 are green; `make check` is green.
- The touch gate (§8.1) is decided (two touches), and the owner has checked the gestures in real Safari with a
  trackpad and mouse (and on an iPhone if at hand).
- ADR 0012 is written; foundation §2.1 and §9.2 point to it; root `AGENTS.md` status is updated.
- Every touched `AGENTS.md` is updated; HANDOFF is updated (M3b done, next: M4 spec).
