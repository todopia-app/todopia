# ADR 0012 — Calendar gestures

- **Status:** accepted 2026-11-15 (M3b brainstorming and the owner's checks); refines §2.1 and
  §9.2 of the [foundation design](../specs/2026-11-11-foundation-design.md). Decision 7 amended by
  [ADR 0025](0025-duplicate-tasks.md) (the one-minute step is ⌘ / Ctrl held during the drag; ⌥ copies).
- **Context:** [M3b spec](../specs/2026-11-15-m3b-calendar-gestures-design.md) §2, §4–§6, §8.1
  and §9; the [M3b plan's as-built deviations](../plans/2026-11-15-m3b-calendar-gestures.md#as-built-deviations);
  root `AGENTS.md` invariants 2–4 and 12.

## Context

Foundation §2.1 and §9.2 sketch the calendar's gestures: drag on an empty slot creates a task and
opens the mini popover, a task's four edges resize it in time and across days, one state machine
runs every gesture, and the snap step is a setting. Building them showed where that sketch does
not hold: a created task with no title is noise in the store and in undo; a grid card stretched
across days becomes a header bar in mid-gesture; touch cannot start a drag mid-touch without
slowing touch scrolling (the M3b touch gate, spec §8.1); and two features (sidebar and calendar)
cannot share one drag without importing each other.

## Decision

1. **Create through a draft.** A drag on an empty slot, or a click on an empty slot or header cell,
   opens a **draft**: a ghost with a focused title field, calendar UI state, nothing in the store.
   `Enter` (or a press outside with a title) runs one `task.create {title, schedule}`; `Esc` or an
   empty title leaves nothing. It replaces "create, then open the mini popover".
2. **Stretching across days is for header bars only.** A grid card resizes in time (top / bottom);
   a header bar across days (start / end). Moving a card into the header, or a bar into the grid,
   changes the schedule's kind (timed ↔ all-day).
3. **Grid gestures stop at midnight.** A grid proposal is clamped to 00:00–24:00 of one local day;
   a timed task across midnight comes from the date panel.
4. **A resize zone dragged across its own axis is a move.** The 6 px zones (not the touch
   handles) are where a quick grab lands; a card's top / bottom zone dragged sideways, or a bar's
   start / end zone dragged vertically, moves the task (`model/calendar-gesture` `directed`,
   decided once at the drag's start). A lifted card's or bar's handle always resizes: it is the
   only touch way to, and a finger's first pixels are noisy.
5. **The drop is where the button went up** (over the calendar), or the ghost's last proposal when
   released outside it. **A lost pointer capture is not a cancel** for a mouse or pen: Chrome may
   release the capture as the button goes up and send no `pointerup`; the next pointer event
   decides (no button, or a press anywhere → the release; the button down → the drag goes on). A
   window blur, `Esc` and `pointercancel` cancel. The sidebar's drag (`widgets/drag`) follows the
   same rule.
6. **Touch is two touches.** A 300 ms hold on empty space opens a default-duration draft; on a card
   or bar it **lifts** it (handles on its edges, a state of the calendar's controller beside §9.2's
   machine); a second touch moves it or drags a handle. A hold never becomes a drag in the same
   touch, and the calendar adds no `touchmove` listener.
7. **The snap step is a constant 15 minutes** (no setting); `Alt` gives one minute.
8. **Sidebar → calendar goes through drop zones** in `widgets/drag`: `app` owns one registry and
   hands it to both features, which never import each other.
9. **One gesture = one store change = one undo step.** A move or resize runs `task.setSchedule`
   once, on the drop, with a fresh session id per gesture; the header's lane count is per-device
   UI state (`calendar.setHeaderLanes`, no undo entry, ADR 0011).

## Consequences

- Foundation §2.1 and §9.2 point here; the M3b spec holds the details.
- The press is read from the DOM (data attributes) and resolved by a pure model function
  (`propose`), so the rules above are unit-tested without a browser; the controller only feeds it.
- A touch user needs two touches to move a task; the owner chose this over a slower touch scroll.
- Gestures that end with no `pointerup` (decision 5) wait for the next pointer event; until it
  comes the session is frozen (the ghost stays where it was last shown, nothing auto-scrolls, a
  scroll moves no drop point), and it resolves on the next pointer event of any kind: a move, or a
  press anywhere.
- Snap as a setting, cross-midnight drags in the grid, and grid cards stretched across days are
  seams, not built.
