# ADR 0056 — A piecewise time axis

- **Status:** Proposed (awaiting the owner's check with the branch `feature/hide-night`).
- **Context:** [Hide the night](../specs/2026-11-30-hide-night-design.md) §3, §5, §10, §12. Amends the calendar's
  positioning contract (`web/src/lib/features/calendar/AGENTS.md`, from the [foundation design](../specs/2026-11-11-foundation-design.md)
  §9.1's "one variable" zoom and M3a's `%`-of-the-day placement) and the ribbon's gesture API of
  [ADR 0012](0012-calendar-gestures.md). Root invariant 12 ("calendar gestures change the store once … zoom changes
  only `--px-per-min`") is kept unchanged. The shell budget the feature needed is [ADR 0055](0055-shell-budget-hide-night.md).

## Context

The calendar's time grid places everything in a linear day: a card's `top` is `--start-min / 1440` of the body, the
body is `1440 px × --px-per-min` tall, and a pinch changes `--px-per-min` on the body alone, so a zoom step restyles
one element and re-lays out the rest (ruling G3, the zoom budget). The JS side (`pointAt`, the zoom anchor, ghosts,
the keyboard's reveal) multiplies minutes by the px per minute.

Hide the night folds the user's sleep range (one range, wrapping midnight allowed) into thin **strips**: each hidden
piece of the day is `STRIP_PX` (24 px) tall at every zoom, while the visible minutes keep scaling. A strip that does
not scale cannot be expressed by `--px-per-min` alone, and a linear `minute × px` puts every gesture, label and
reveal at the wrong place. The owner's bar also holds: off must be today's calendar exactly (same DOM, same CSS
path, same performance), zoom and gestures must not stutter with the night on, and no gesture may commit a time the
user did not see.

## Decision

1. **One pure mapping, `model/time-axis`.** `TimeAxis = { pieces, collapsed }` (`IDENTITY`: no pieces, today's
   axis); `axisOf(night, open)`, `nightPieces`, `place(axis, m) → { vis, strips }` (visible minutes and strips before
   `m`, a strip counted in proportion while `m` is inside it), `yAt(axis, m, px) = vis·px + strips·STRIP_PX` and its
   exact inverse `minuteAt(axis, y, px) → { minute, piece? }`, `hiddenWhole`, `nextVisible`, `pieceOf`, the range
   rule `validNight`. Allocation-free in the hot functions; the identity short-circuits. Everything that places on
   the grid or reads a point from it asks this module, never `minute × px`. Its cases are a shared corpus,
   `proto/testdata/time-axis/`, that the Android and iOS ports run test-for-test.
2. **The positioning contract gains the night pieces.** While the axis shown is not the identity (collapsed, with
   pieces), the grid body carries the class `.night` and the ordinary inherited `--vis-min` (visible minutes) and
   `--strips` (strip count), written when the axis changes and never on zoom; `--night-strip` is a token
   (`ui/tokens.css`, 24 px, equal to `STRIP_PX`). The body's height is
   `calc(var(--vis-min) * 1px * var(--px-per-min) + var(--strips) * var(--night-strip))`, and each placed item sets
   registered, NON-inherited numbers from `place()` — `--y-vis` / `--y-strips` for its top and `--y2-vis` /
   `--y2-strips` for its bottom — placed in `%` of the body by
   `top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip))`.
   They depend on the axis only. On the identity none of them is set and today's declarations apply unchanged (an
   open night lays the day out linearly, as the identity does), so off is today's DOM and CSS.
3. **Zoom still changes `--px-per-min` alone.** The floor becomes
   `(box − strips·STRIP_PX) / visibleMin` (the visible day fills the grid), the zoom anchor reads the minute under the
   pointer with `minuteAt` and writes `scrollTop` from `yAt`, and a pointer on a strip keeps the strip under it (strip
   px do not scale). No card's style changes on a zoom step.
4. **The axis shown and the axis requested.** The ribbon's `axis` prop is what the calendar asks for (the preference
   and the device's open state); `shown` is what the ribbon lays out, passes to its snippets (`column`, `gutter`,
   `underlay`, `bodyOverlay`) and measures with (`geometry().axis`, `pointAt`, the floor, the zoom anchor). They are
   the same except while a gesture holds the ribbon: a prop change then (a sync from another device, a toggle) waits
   for the last release, so the gesture's ghost, its proposal and its commit stay on one axis; an axis change
   re-anchors `scrollTop` so the content under the user's eyes stays put (the first changed piece's top, else the
   minute at the grid's top).
5. **One way to change the axis mid-hold.** `Ribbon.showAxis(axis, anchor?)` applies an axis now, even while held,
   keeping the minute `anchor` in place: the gesture's hold to open (a pointer resting `NIGHT_HOLD_MS` — 600 ms since
   the owner's 2026-11-30 decision that only the hold opens the night, 450 ms before (spec §5) — on a collapsed strip
   opens the night, anchored at the strip's top, and the gesture goes on on the open axis) and the
   collapse after its release (anchored on what it committed), with one exception (spec §5): a draw, or a move of the
   open draft, ending wholly inside an auto-opened night keeps it open, since the draft is an unsaved task being edited
   there and collapsing would hide it. Nothing else applies an axis while held: a reveal asked for meanwhile is not
   applied (`Ribbon.isHeld()`). The opening is the one frame only the night has: every item of the rendered window is
   restyled and laid out again on the open axis. Measured on power with 10 cards and 37 events a day (the drag budget's
   load), it took 50–83 ms, mostly style (about 35 ms for ~1 080 elements) and layout (about 15 ms). Like a far jump's
   first frame, it is held to the first-paint budget (≤ 100 ms); every other frame of the gesture is held to ≤ 20 ms
   (`Calendar.budget.browser.test.ts`, "a drag held on the strip opens the night under the gesture").
6. **Gestures change the store once.** Proposals are made on the axis shown; the pure step
   `model/calendar-gesture` `keepOutOfNight` keeps a move, resize, draw, drop, copy or group out of a collapsed piece
   (pushed to the side it came from), so the ghost shows exactly the time the single command commits.
7. **Hiding is a view.** An item wholly inside a collapsed piece is not rendered and is counted on its strip; no task,
   reminder or schedule changes. The open state is per device and not kept (collapsed whenever the calendar mounts).

## Consequences

- Off costs nothing: no class, no variables, no strip, no hour-line layer; the existing tests and budgets hold as
  they were. On, an item costs two `place()` calls per render (O(pieces), ≤ 2) and ≤ 2 strips are drawn per body; the
  calendar budgets run again with the night on at the same thresholds (`Calendar.budget.browser.test.ts`,
  `e2e-auth/calendar-budget.spec.ts`). The load cases (first paint, jumps, zoom) also run with a short wrapped night
  (23:30–00:30), so nearly every card is drawn, as off. The strip's hatch is a fixed tile, so a zoom frame repaints none
  of it. The ribbon applies an `axis` prop change before the columns render (an `$effect.pre`), so the first paint
  places each card once.
- Every future thing placed on the grid (a new overlay, a marker, a native client's grid) follows `place()` / `yAt`
  and the `.night` rule, never `minute × px` or `minute / 1440`; a group ghost places each member by `yAt` when the
  axis is not the identity (a uniform `dy` is wrong across a strip).
- The native clients port the same contract (Compose and UIKit place by `yAt` from the same corpus) when they get the
  feature; until then they show the full day.
- Rejected: scaling the hidden pieces with a second zoom variable (a strip must stay 24 px at every zoom, and every
  card would depend on two variables); placing cards in JS px (a zoom would restyle every card: the G3 budget);
  re-basing minutes so the night disappears from the model (breaks items crossing an edge, the counts and the
  gestures' wall-clock minute math).
