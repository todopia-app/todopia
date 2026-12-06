# ADR 0026 — The app shell budget is 166 KB gz

- **Status:** Accepted (owner, 2026-11-19: "raise to 166 KB"). Amends [ADR 0024](0024-shell-budget-165-kb.md) (165 KB) and
  §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** [duplicate tasks spec](../specs/2026-11-19-duplicate-design.md) §10 (open owner decision O1) and its
  [plan](../plans/2026-11-19-duplicate.md) (Global Constraints), [ADR 0025](0025-duplicate-tasks.md).

## Context

ADR 0024 set the shell (the JavaScript loaded before the first screen, excluding lazy chunks) at ≤ 165 KB gz. Duplicate
tasks (`⌘D`, the palette and menus, and ⌥-drag copies in the sidebar and the calendar, ADR 0025) started from 163.39 KB
after merging multi-selection.

For O1 the owner chose **B**: the copy step (the copy builder, placement and header keys, the step code) is a lazy chunk
preloaded at idle (`duplicate` ≤ 2 KB: 1.5 KB when the chunk was made, raised once the step kept its siblings between items, 1.6 KB), and `task.duplicate` is an effect that awaits it and runs the internal
`task.copy` (ADR 0005). What stays in the shell runs **synchronously on a key or a pointer event** (invariant 1, ADR
0024): the command's `when`, titles, variants and key, and the drag-time ⌥ code. The ⌥ tracking, the copy rules of the
proposals and drop targets, the ghosts' badges and the `cursor: copy` hook decide what the ghost shows on every frame,
and a ⌥ press with a still pointer must switch copy ↔ move in that frame. Code that waits for a chunk would show a move
where a copy will land.

After Task 6 (⌥-drags in the calendar; ⌘ for the one-minute step) the shell measured **165.08 KB gz**: 76 B over the
budget. Task 6's contributors, measured by reverting each file alone: `features/calendar/gestures.svelte.ts` ≈ 200 B
(the copy decision, ⌘ / Ctrl's `fine`, the `Alt` key listener, the `copying` state, the copy drops),
`model/calendar-gesture.ts` ≈ 40 B (the copy rules), `Ghost.svelte`'s "+" badge ≈ 40 B, `Calendar.svelte`'s `.copying`
≈ 30 B. Already moved out or trimmed: the group ghosts' "+N" badge lives in the lazy band chunk; the drops reuse the
move's argument objects; a derived `copying`, one merged drop branch and a class toggled by the controller were tried
and saved nothing. The one candidate left, simpler titles for the set forms of the task commands, was offered and
**declined by the owner**: a title would then show a count larger than what changes.

## Decision

1. **The app shell budget is 166 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADR 0019 decision 2, ADR 0024 decision 2, unchanged): anything not needed for the
   first paint, a synchronous key or a drag frame goes into a chunk of its own, preloaded at idle where the first use
   must not wait. The extra room is for commands, guards and controllers' state, never for views.
3. **Each milestone still states its shell target and a stop line** in its spec and plan; the figure is reported
   against 166 KB from now on.

## Consequences

- The shell is about 165.1 KB gz at this decision: **under 1 KB of headroom** for the rest of duplicate tasks (Task 7's
  hand-over between the sidebar and the calendar) and M5d.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in ADRs 0019
  and 0024.
- First load grows by about 0.1 KB gz over ADR 0024's limit; warm starts are unaffected (the shell is cached).
- Titles keep counting what a set form changes (ADR 0013's titles, multi-selection's notices).
