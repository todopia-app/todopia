# Hide the night — design

Status: draft for the owner's approval (2026-11-30). Web first; Android and iOS follow as ports (§11).

## 1. Intent

People keep hours on the calendar's time grid they never plan in — almost always the hours they sleep. The owner sleeps
roughly 01:00–07:00; those six hours take a third of the grid and push the day apart. TickTick can hide hours, but its
collapsed range is a bare "0 AM / 8 AM" seam opened by an obscure handle (owner's screenshots, 2026-11-30).

todopia collapses the user's night into a thin **night strip**: the hours are still there, a click opens them, nothing
in them is lost, and the range is set by dragging its edges on the grid itself. The owner chose this (option A of three,
2026-11-30) after a clickable prototype; refinements happen on the real calendar.

### Goals

- A synced "Hide night" preference with a start and an end (the sleep range), wrapping midnight allowed (23:00–07:00).
- While on, each hidden piece of the day is a fixed-height strip across the grid; it shows how many items it hides per
  day; a click opens the night (all of it) until the user collapses it again.
- Nothing becomes unreachable: an item in the night is counted on the strip, revealed when selected or navigated to,
  and a drag held over the strip opens it so a task can be dropped at 03:00.
- The range is edited on the grid (two handles in the gutter while the night is open), in Settings → Calendar and in ⌘K.
- Off (the default) is exactly today's calendar: same DOM, same CSS path, same performance.

### Non-goals

- Several hidden ranges, per-weekday ranges, "working hours" shading. One night per user.
- Changing what a task stores: hiding is a view of the axis; no task, reminder or schedule changes.
- The home-screen widgets (they show a few hours around now) and the native clients in this round (§11).

### Anti-goals (a failure even if it "works")

- An item silently disappears (no count, cannot be reached by keyboard, search or drag).
- Zoom, scroll or a gesture stutters with the night on, or the calendar is any slower with it off.
- A gesture commits a time the user did not see (a drop inside a collapsed strip lands at a guessed minute).
- The view jumps when the night opens or closes (the content under the user's eyes must stay put).

## 2. The look and the behaviour

```
 gutter │ Sun      Mon      Tue      Wed
 12 AM  │                   ▒Party…
 ☾ 1–7  │░░░░░░░░░░░░░░░░░[1]░░░░░░░░░░░░░   ← the night strip (24 px), [n] = items hidden that day
      7 │────────────────────────────────
      8 │ [Run]
```

- **Strip:** 24 px tall at every zoom (`--night-strip`), a quiet hatched band in the theme's tokens (§9) across the
  whole grid, above the hour lines and below the cards. The gutter beside it reads `☾ 1–7` (the range in the gutter's
  label style: bare figures on a 12-hour clock, `23:00–07:00` style on a 24-hour clock, the minutes when not whole:
  `☾ 12:30–7`). A wrapped night (23:00–07:00) is two strips, 23–24 at the bottom and 0–7 at the top; the label sits on
  the strip holding the night's start, the other shows `☾` alone.
- **Count chips:** in each day column, on each strip, a chip with the number of items wholly inside that piece that day
  (tasks — open, done, won't do — repeat occurrences and external events; notes are never on the calendar). No chip at 0.
  The chip's accessible name: "3 items hidden at night".
- **Open:** a click (or Enter / Space on the strip, which is a button) opens the night: every hidden piece of every day
  expands to its real height, tinted by a faint night wash (`--night-wash`) so it still reads as night. The gutter shows
  two handles at the range's edges (`☾ 1 AM`, `☀ 7 AM`) and a "☾ Collapse" button at the top of the first piece. The
  open state is per device and forgotten on reload (plain `$state`, not persisted): the night is collapsed whenever the
  calendar mounts.
- **Anchoring:** opening or collapsing keeps the strip's top edge at the same place on screen (the content above stays,
  the content below moves). If the strip's top is above the viewport, the anchor is the first visible minute after the
  strip instead, so nothing the user is looking at moves.
- **Motion:** none on the grid in this round (instant, anchored). The opened night's wash and handles fade in (120 ms,
  none under reduced motion). Animating hundreds of cards' boxes would break the frame budget (§10); a smoother reveal
  can come later on the real calendar.
- **The owner's 2026-11-30 round** (*the owner's decisions, 2026-11-30*, from a screenshot of a 24-hour clock with the
  night 00:00–09:00 open; they supersede the "☾ Collapse" button and the handles' fade above):
  - *A handle is never clipped.* Centred on its line, a handle hangs inside the grid body instead wherever that would
    cross the body's top or bottom edge (the start of a night from 00:00 below the top line; the wake handle of a night
    ending at 00:00, which sits on the day's bottom line, 24:00, above it), its edge still on the line.
  - *No Collapse button over the hour labels.* Collapse is a small icon button (⌃, the icon set's `chevron-up`, named
    "Collapse night hours") attached right of the wake handle (☀); the Tab order is start handle → end handle →
    collapse; opening from the focused label focuses it, collapsing from it focuses the label. Collapsed, the label
    stays the open control. No night control covers an hour label but the one on its own line, whose time it shows.
  - *The open night's hours are dimmed:* its hour labels and hour lines (the line layer draws all 24 while a night is
    shown; the columns' gradient is off) at `--night-hour-opacity`, the wash kept; they follow a handle's live preview.
  - *Handles shown on the gutter's hover:* while open, the two handles and the collapse icon show while the pointer is
    over the gutter, one has the focus or a handle drags, and always on a coarse pointer; otherwise they are transparent
    but stay in the accessibility tree and the Tab order. They fade in and out over 120 ms, not under reduced motion.
  - *A smooth open and collapse, compositor-only:* the axis still switches at once, anchored. Just opened, a mask per
    piece in the ground's colour, above the day columns and under the grid's overlay, folds away towards the piece's
    foot (`transform: scaleY`, 200 ms ease-out), so the night appears to unfold; just collapsed, the strip settles in
    from its top edge (200 ms). Both as wide as the days on screen; no card box or layout is animated; neither under
    reduced motion. The budget case "the night opened and collapsed" holds every frame after the switch to ≤ 20 ms.

## 3. The axis

A pure model module `web/src/lib/model/time-axis.ts` (layer 3, no DOM) owns the mapping. Everything else asks it.

- `nightPieces(start, end): Piece[]` — the hidden minute ranges of a day, `[start, end)` or, when it wraps,
  `[start, 1440)` and `[0, end)`, sorted by start; `[]` when off.
- `TimeAxis = { pieces: Piece[]; collapsed: boolean }`; `IDENTITY` (no pieces) is today's axis.
- In collapsed space each piece is `STRIP_PX` tall; the day's height is `visibleMin · px + pieces.length · STRIP_PX`
  where `visibleMin = 1440 − hiddenMin`.
- `place(axis, m) → { vis: number; strips: number }`: visible minutes before `m` and strips before `m`, a strip counted
  fractionally while `m` is inside it (`(m − a) / (b − a)`). Open or identity: `{vis: m, strips: 0}`. This is the one
  shape both CSS and JS consume: `y = vis · px + strips · STRIP_PX`.
- `yAt(axis, m, px)` and its exact inverse `minuteAt(axis, y, px) → { minute; piece?: number }`: `piece` is set when
  `y` falls on a collapsed strip (the minute is then the proportional one, used only for display and the now line;
  gestures treat a strip hit specially, §5). `minuteAt(yAt(m)) === m` for every whole minute outside the strips and
  inside them in proportion; monotonic; total over `[0, dayHeight]`.
- `hiddenWhole(axis, start, end): number | null` — the piece an item `[start, end)` lies wholly inside (counted and not
  drawn), else null.
- `nextVisible(axis, m)` — `m`, or the end of the piece containing it (wrapping to the first visible minute).
- Pure, allocation-free in the hot functions (`place`, `yAt`, `minuteAt` run per card per render and per pointer move).

### 3.1 CSS: zoom still changes one variable

`--px-per-min` stays the only zoom variable, non-inherited, on `.body` (positioning contract, AGENTS.md). The body's
height becomes `calc(var(--vis-min) * 1px * var(--px-per-min) + var(--strips) * var(--night-strip))`; `--vis-min`
(1440 when off), `--strips` (0 when off) and `--night-strip` are ordinary inherited properties set on `.body` from the
axis — they change only when the axis changes, never on zoom. Children keep placing themselves in `%` of the body:

```
top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip))
        + var(--y-strips) * var(--night-strip))
```

with `--y-vis` / `--y-strips` from `place()` per card (and their bottom for the height). With the identity axis this is
`--start-min / 1440 · 100%`, today's formula, so **off keeps the current CSS path**: the identity case emits the
existing `top` / `height` declarations unchanged (a class on `.body`, `.night`, switches to the piecewise ones), and
the current tests and budgets hold as they are.

### 3.2 What is placed how (from the recon, 2026-11-30)

| Thing | Today | With the night |
|---|---|---|
| Body height, `minPx` zoom floor, `fitToHeight` | `1440 · px` | `visibleMin · px + strips · STRIP_PX`; floor `(box − strips·STRIP_PX) / visibleMin` |
| Card, EventCard, Draft (grid form) | `%` of 1440 | §3.1 vars; an item wholly in a collapsed piece is not rendered (counted) |
| An item crossing a piece's edge | — | one continuous box from `y(start)` to `y(end)` (the strip part proportional); cards draw above the strip |
| Hour lines | column gradient `100% / 24` | gradient when off; with the night on, one body-wide layer of ≤ 23 lines (not per column), lines inside collapsed pieces omitted |
| Hour labels | `h / 24 · 100%` | `place(h·60)`; labels inside a collapsed piece and on its edges omitted (the strip's label replaces them) |
| Now line / gutter dot | `%` of 1440 | `place(now)`: inside a collapsed piece it runs across the strip at its proportion |
| `pointAt`, zoom anchor (`anchoredScrollTop`), `firstTop`, `rows().y` (reveal, draft scroll), Ghost, group ghost | linear JS | `yAt` / `minuteAt` through `Ribbon.geometry().axis` |
| Rubber band | DOM rects | unchanged; hidden items have no rect and are not banded |
| Cascade packing | minutes | unchanged (an item crossing the strip packs by its minutes) |

## 4. Data

Synced preference (ADR 0011: a data result with `undo: false`, no undo step), additive proto, no protocol bump (an
older client ignores the fields — as `app_icon`, `cursor_size`):

| proto `UserSettings` | column | default | rule |
|---|---|---|---|
| `night_hidden = 31` bool | `night_hidden boolean not null default false` | off | — |
| `night_start_min = 32` int32 | `night_start_min integer not null default 1380` | 23:00 | 0–1425, multiple of 15 |
| `night_end_min = 33` int32 | `night_end_min integer not null default 420` | 07:00 | 0–1425, multiple of 15 |

Range rule (planner `settings.Validate`, mirrored in the web model): `start ≠ end`; the hidden length
(`(end − start) mod 1440`) is between 60 minutes and 18 hours, so at least 6 visible hours remain. Migration `00037`
(columns + CHECKs). (Written as fields 28–30 and migration 00035; renumbered when `main`'s app mascot took those.) The defaults are an agent's call (a common night); the owner sets their 01:00–07:00 by dragging.

Fields 31–33 go into the sync mask allowlists of the server and the web; the native allowlists get them when the ports
land (§11) — until then a native client neither shows nor writes them, and an older web client keeps them untouched.

## 5. Gestures

Gestures keep their minute math (`model/calendar-gesture.ts`); only `pointAt` changes.

- `pointAt` returns `{…, minute, nightPiece?: number}` from `minuteAt`. While `nightPiece` is set the point is on a
  collapsed strip.
- **Hold to open:** while any grid gesture (move, resize, draw, a move of the open draft, a sidebar → calendar drop, a
  group move, a copy, a touch-lifted drag) has its pointer on a collapsed strip for `NIGHT_HOLD_MS` (600 ms; 450 ms until
  the owner's 2026-11-30 decision below), the night opens **auto-opened**, anchored at the strip's top; the gesture
  continues on the opened axis (its next frame re-reads `pointAt`, the gesture holds the ribbon so nothing re-anchors
  under it). When the gesture ends (commit or cancel) an auto-opened night collapses again, anchored so the committed
  card stays where the user dropped it (if the card now lies wholly in the night, the strip's chip takes it); a cancel,
  or a drop that changes nothing, collapses it around the strip's top again, so the view returns to where it started.
  *Decided during implementation (Task 7):* a draw, or a move of the open draft, ending wholly inside an auto-opened
  night keeps the night open: the draft is an unsaved task being edited there, and collapsing would hide it.
- **Only the hold opens it** (*the owner's decision, 2026-11-30*, after using it: "when I move a task from the calendar
  up onto a day, the hidden night hours open; I want them not to open, so it is much easier to lift the task to a whole
  day — open only after some time, when I hover over it, preferably with some visualization"). It supersedes the two
  earlier amendments of the same day — the night opening at the drag's start for an item drawn across a collapsed piece
  (after the owner's report that such a card seemed to stretch), and opening as soon as a proposed slot crosses a
  collapsed piece (the controller's "the ghost never draws compressed") — and their edge auto-scroll guard. Now a
  gesture opens the night only by the hold above: passing over a strip quickly (a card lifted to the all-day header
  across a strip at the grid's top) never opens it, nor does dragging, resizing or group-moving an item drawn across a
  collapsed piece, nor a proposal that crosses one. Accepted trade-off: the ghost of a slot crossing a collapsed piece
  is drawn compressed on the strip part (its strip part squeezed into `STRIP_PX`), its time labels and gutter marks show
  the true times, and a move always keeps the duration (the committed schedule is exactly what was proposed).
- **The hold's visualization** (*the owner's decision, 2026-11-30*): while the pointer rests on a strip during a drag,
  that strip is marked (a subtle edge, `--night-hold-line`) and a fill (`--night-hold-fill`, the theme's highlight at a
  low strength) grows left → right across the days on screen over exactly `NIGHT_HOLD_MS` — one CSS animation of
  `transform: scaleX` on a child of the strip, compositor-only; when it is full the night opens. Leaving the strip
  earlier removes it at once (no fill shown), and the hold counts afresh on the next rest. Under reduced motion nothing
  grows: the fill stands full and still as a static highlight, and the night still opens after the delay. The fill is
  driven by the gesture controller's state (the piece it holds on); the open is the controller's timer, so it happens
  even while the night chunk (which draws the fill) has not landed.
- **No guessed minutes, no vanishing drops:** while the night is collapsed, a proposed slot (move, resize, draw, drop,
  group move, copy) is never wholly inside a piece. The pure gesture model gains one axis-aware step,
  `keepOutOfNight(axis, slot, from)` in `model/calendar-gesture.ts`, applied after the existing proposal: a slot wholly
  inside a piece is pushed to the piece's nearer side — its start to the piece's end when the pointer came from below, its
  end to the piece's start when it came from above (a resize keeps its fixed edge and stops at the strip). A slot that
  only crosses an edge is kept as proposed. The ghost shows exactly the committed time (an agent's call, from the builder
  check: clamping the pointer alone let a card grabbed near its bottom land wholly hidden as a sliver on the strip).
  *Decided during implementation (Task 7):* a long card that fits on neither side of the night (longer than the visible
  time left on the side it would be pushed to) lands on the nearest visible placement that crosses the strip's edge,
  never wholly inside the piece.
- **A press on a strip** is not a draw: a click opens the night; a drag that starts on a strip does nothing until it
  leaves the strip (then it draws from the edge it left by).
- **Group ghost:** a group move's members are placed per member with `yAt` (a uniform `dy` is wrong once a member
  crosses a strip); when the axis is the identity the uniform transform stays (today's path and budget).
- **Touch:** the hold-and-lift touch drag (ADR 0012) follows the same rules. *Decided during implementation (Task 7):*
  the hold counts from the moving touch reaching the strip (ADR 0012's two-touch model: the second touch drags
  the lifted card), not from the lift.
- **Handles:** the two gutter handles (night open only) drag in 15-minute steps along the open axis, clamped by the
  range rule (§4); the range previews live; one `calendar.nightHours {start, end}` on release, none on Esc / cancel.
  Keyboard: a focused handle moves 15 min with ↑ / ↓ (one command per key press).

## 6. Keyboard, selection and reveal

- **The reveal rule:** whenever the calendar reveals an item (scrolls it into view: today the keyboard's `j` / `k` and
  arrow moves with focus in the calendar, `task.shift`, the keyboard draft, and the paths that navigate the calendar to a
  task — a reminder notification's click opening a task or occurrence), and the item lies wholly in a collapsed piece,
  the night opens first (not auto-opened: it stays open), then the item is revealed. *Decided during implementation
  (Task 8):* a notification's click on a task wholly inside a collapsed piece opens the night (not auto-opened: it stays
  open) and reveals the task's day, as it does today, with the full editor opened over it. Paths that do not move the calendar
  today (a sidebar click, search's result list) do not open it. A pointer press or drag selecting a card never opens it,
  so a held drag's auto-collapse (§5) is not undone; editing the range so a selected item becomes hidden leaves it
  hidden (counted on the strip) — an agent's call from the builder check.
- The keyboard draft (`shift+c`): `draftSlot` returns `nextVisible(axis, slot)` while the night is collapsed (so 09:00 or
  "the next quarter hour" inside the night become the wake-up time). *Decided during implementation (Task 8):* when no
  visible time that fits the draft is left after it that day (a night to midnight, a wrapped night's morning),
  `draftSlot` keeps the original slot and the night opens for it.
- `task.shift` (⇧↑ / ⇧↓) moving a task into a collapsed piece opens the night (the reveal rule).
- The calendar's opening position: when "now" is inside a collapsed piece the strip sits at a third of the viewport.
- **Focus order:** the calendar stays one roving Tab stop over its items (M4c, ADR 0015); hidden items stay in the
  `j` / `k` reading order (built from data) and landing on one reveals it (the reveal rule). The roving stop's default
  (no selection yet) is the first item that is not hidden. *Decided during implementation (Task 8):* `j` / `k` from a
  hidden selected item steps to its neighbour (a hidden neighbour is revealed); Tab into the calendar with a hidden
  selected item reveals it (the night opens), the selection unchanged; a reveal asked for while a gesture holds the
  ribbon is not applied (the gesture keeps its axis, [ADR 0056](../adr/0056-piecewise-time-axis.md)). The night has its own Tab stop: the gutter's strip label
  (`☾ 1–7`, one per night, on the piece holding its start) is a button "Show night hours, 01:00–07:00, N items hidden"
  that opens the night; while open, the "☾ Collapse" button and the two handles take its place (Tab order: Collapse,
  start handle, end handle). The per-day chips are not focusable (their counts are in the label's name).

## 7. Commands and settings

All are registered commands (invariant 2), shown in ⌘K:

| id | title | kind |
|---|---|---|
| `calendar.toggleNight` | "Hide night hours" / "Show night hours" (variants) | data, `undo: false` |
| `calendar.nightHours` `{start, end}` | "Set night hours…" (⌘K opens the Settings section; handles and Settings run it with args) | data, `undo: false` |
| `calendar.toggleNightOpen` | "Expand night" / "Collapse night" (only while the night is hidden) | effect |

Settings → Calendar: a "Hide night hours" switch and, under it, "From" / "To" time fields (15-minute steps, the
`ui` time input), which run `calendar.nightHours`. Invalid ranges are refused with the rule's text, not saved.

## 8. Corner cases (each one a test)

1. Wrapped night (23:00–07:00): two strips, two chips per day, both open together. A timed item crossing local midnight
   (23:30–00:30) is a header bar today (`model/calendar.ts` `dayItems`) and stays one: not counted, never hidden (§8.7).
2. A night ending at midnight (22:00–00:00) or starting at it (00:00–08:00): one piece at the bottom / top, no zero-length
   second strip.
3. An item crossing an edge (00:30–03:00 with 01:00–07:00): drawn, continuous into the strip, not counted.
4. An item spanning the whole piece (00:30–08:00): drawn across the strip, not counted.
5. An item exactly on the piece (01:00–07:00): counted (wholly inside), not drawn.
6. Zero-duration and short items (`MIN_PACK_MIN`) inside: counted by their real minutes.
7. All-day items and header bars: never affected.
8. Repeat occurrences (virtual) and external events: counted and revealed like tasks; an event is read-only (no drag).
9. DST days (23 / 25 hours): the axis is in wall-clock minutes as the layout is; the strip covers the wall-clock range.
10. Now inside the night: now line across the strip; opening position (§6).
11. Zoom at the floor with the night on: the visible day fills the box; zooming in/out anchors at the pointer, also with
    the pointer on the strip (the strip does not scale).
12. Zoom while open, then collapse: anchored, no jump.
13. Changing the range or toggling the setting from another device (sync) while open, mid-scroll or mid-gesture: an
    active gesture keeps its axis until it ends (the ribbon is held); the scroll keeps the anchor; an open night stays
    open if still hidden.
14. The range edited so a selected item becomes hidden: the selection stays, the item is counted, the night stays
    collapsed; the next keyboard move from it reveals it (the reveal rule).
15. Drag into the night: hold opens; drop at 03:00; auto-collapse; the card counted on the strip.
16. Drag over the strip without holding: `keepOutOfNight` — a card grabbed anywhere (near its bottom included) lands just
    outside the strip, wholly visible; the ghost shows the committed time. Same for a group, a copy and a sidebar drop.
17. Resize a card's end into the night: same as 15/16.
18. Draw (create) starting on a strip: no draw; click opens; a drag leaving the strip draws from the left edge.
19. Group move with members on both sides of a strip: per-member ghosts; commit; one undo step.
19a. (Owner 2026-11-30.) A card lifted across a strip into the all-day header: the night never opens, the card becomes
    all-day. A card or group drawn across a collapsed piece dragged or resized, or a proposal crossing one: the night
    stays collapsed, the duration kept. Resting on a strip: the strip's fill grows and the night opens after
    `NIGHT_HOLD_MS`, not before; leaving the strip clears the fill at once; reduced motion: no growing fill, the night
    still opens after the delay; the night chunk not landed yet: the night still opens after the delay.
20. ⌥-drag copy into the night: as 15.
21. Sidebar → calendar drop onto a strip: as 15/16.
22. Rubber band across the strip: hidden items are not selected.
23. Keyboard draft at 09:00 inside a night 01:00–10:00: lands at 10:00.
24. `j` / `k` onto a hidden item, `task.shift` into the night, a notification click on a hidden task: the night opens,
    the card is revealed. A sidebar click on a hidden task: nothing opens. With no selection, Tab into the calendar
    lands on the first visible item, never on a hidden one.
25. Handles: cannot make the night shorter than 1 h or longer than 18 h, cannot make start = end; Esc cancels.
25a. (Owner 2026-11-30, §2.) A night from 00:00: the start handle wholly inside the body; one ending at 00:00: the wake
    handle on the bottom line, wholly inside, dragged from there without a jump. No control over an hour label but its
    own line's; the collapse icon on the wake handle, named, collapses; the open night's labels and lines dimmed; the
    controls shown on the gutter's hover or focus only; the unfold and the settle, none under reduced motion.
26. Day view, Multi-day (1–7) and Week: same behaviour; the strip spans the visible days.
27. Off: today's DOM and CSS (no `.night` class, no strip, no layer), proven by the existing tests unchanged.
28. A 12-hour and a 24-hour clock: the strip label and the handles follow the clock.
29. Demo (`/app/demo`): local-only engine — the preference works in memory (no server).
30. Reduced motion: no fades; the hold's fill does not grow (a static highlight).

## 9. Theme

New tokens in `ui/tokens.css` (and each theme sheet that needs them): `--night-strip` (24px), `--night-strip-bg`,
`--night-strip-line`, `--night-wash`, `--night-chip-bg`, `--night-chip-fg`, and (owner 2026-11-30, §5) the hold's
`--night-hold-fill` and `--night-hold-line`, and (owner 2026-11-30, §2) `--night-hour-opacity` (0.45: the open night's
hour labels and lines). Every theme round checks them (memory: a theme restyles every shape).
Defaults derived from `--muted` / `--border` (the hold's from the theme's highlight, `--brand`, at a low strength) so
themes without their own values look right.

## 10. Performance

- Off: zero cost — no new DOM, the identity axis short-circuits every function, the CSS path unchanged; budgets as today.
- On: per card two extra custom properties computed once per render from `place()` (O(pieces) ≤ 2); ≤ 2 strips per
  body (not per column); chips only on days with hidden items; one hour-line layer. Pointer moves call `minuteAt`
  (O(pieces)). Open / collapse is one class and variable change on `.body` plus an anchored `scrollTop`.
- The calendar budget suites run with the night on as well (500 cards, zoom frame, gesture frame, scroll): the same
  thresholds as off; the load cases also with a short wrapped night (23:30–00:30, nearly every card drawn). *Decided
  during implementation (Task 9):* the hold to open's own frame (the whole rendered window restyled on the open axis,
  50–83 ms measured) is held to the first-paint budget, as a far jump's first frame; every other gesture frame to
  ≤ 20 ms (ADR 0056 §5). The shell budget (183 KB gz with 182.26 used when this spec was written): the handles, the strip's label/chips and the Settings
  fields go in lazy chunks loaded when the preference is on (or Settings opens); if the shell still grows past the
  budget, an ADR raises it ([ADR 0055](../adr/0055-shell-budget-hide-night.md): on the branch Task 6 measured 185.26 KB with the strip UI lazy, Task 7's gestures across the night 187.16 KB, Task 8's reveal rule 187.61 KB, each after its review's fixes; after merging `main`'s app mascot and drawing polish (185 KB, ADR 0053) the shell measured 189.22 KB; after the crossing-drag fix and `main`'s top bar controls and tooltip (186 KB, ADR 0054) it measures 190.63 KB and its budget is 191 KB, the settings chunk's 14.5 KB, the band chunk's 3 KB, the night chunk's 4 KB; the owner's 2026-11-30 hover-to-open change removed the crossing opens: shell 190.22 KB, the night chunk 3.75 KB with the hold's fill; the owner's 2026-11-30 UX round (§2): shell 190.41 KB, the night chunk 4.28 KB, its budget 4.5 KB by ADR 0055's amendment).

## 11. Clients

- Web: this spec.
- Server: proto, migration, validation, mask — in this change, so the preference syncs and is validated.
- Android and iOS: ports in follow-up changes, test-for-test against the web's axis tests (the `time-axis` corpus moves
  to `proto/testdata/time-axis/` as JSON so all three run the same cases). Until then they show the full day.

## 12. Decisions recorded

- [ADR 0056](../adr/0056-piecewise-time-axis.md) "A piecewise time axis" (0055 is the shell budget; 0052–0054 are `main`'s): the
  positioning contract of the calendar's grid gains the night pieces (§3.1: `.body.night`, `--vis-min`, `--strips`,
  `--night-strip`, each item's `--y-vis` / `--y-strips` / `--y2-vis` / `--y2-strips`); zoom still changes `--px-per-min`
  alone; the axis shown and the axis requested (a change deferred while a gesture holds the ribbon); `Ribbon.showAxis`,
  the one way to apply an axis mid-hold (the hold to open and its collapse); gestures change the store once.

## 13. Left to the builder

The exact hatch / wash colours per theme (owner check), the chip's shape, the handle's look, file split inside
`features/calendar` (a `night/` folder is fine), the hold timer's implementation, and test file names.
