# ADR 0024 — The app shell budget is 165 KB gz

- **Status:** Accepted (owner, 2026-11-19: raise the budget). Amended by [ADR 0026](0026-shell-budget-166-kb.md) (166 KB). Amends [ADR 0019](0019-shell-budget-160-kb.md) (160 KB) and
  §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** [multi-selection spec](../specs/2026-11-18-multi-select-design.md) §10 and its
  [plan](../plans/2026-11-18-multi-select.md) (Global Constraints, As-built deviations),
  [ADR 0023](0023-multi-selection.md), HANDOFF §5.

## Context

ADR 0019 set the shell (the JavaScript loaded before the first screen, excluding lazy chunks) at ≤ 160 KB gz. The
multi-selection branch (`polish/multi-select`) started from 151.70 KB and its plan allowed it a delta of 4.0 KB.

Multi-selection cannot leave the shell: the set forms of the task commands (`{items}` arguments for complete, delete,
priority, backlog, move, retag, pick list, shift, presets, schedule), the projection they build their one step on, the
selection model (a set of items with a primary) and the group-drag rules run **synchronously on a key press or a
pointer press** (ADR 0013's `when` / `variants` / titles, ADR 0015's keys, invariant 1). A key that waits for a chunk
is a key that sometimes does nothing. After merging `main` (which brought the calendar → sidebar drag, about 0.9 KB of
its own) the shell measured **160.87 KB gz** — 0.87 KB over the budget (the branch alone was 159.90 KB, +8.2 KB over
the merge base). The biggest contributors, in raw minified bytes: the set forms in `commands/defs/task.ts` (+7.2 KB),
`app/selection.svelte.ts` (+3.5 KB), `features/calendar/gestures.svelte.ts` (+3.0 KB), `Calendar.svelte` (+1.9 KB),
`model/projection.ts` (+1.5 KB).

What was already moved out of the shell: the rubber band (its drawing, hit-testing and the group ghosts) and the
selection bar are lazy chunks preloaded at idle (`calendar band` ≤ 2.5 KB, `selection bar` ≤ 3 KB); the palette's
lazy chunk limit rose 8 → 8.25 KB (minifier churn from the shared `ui` chunk; lazy, so no first-paint cost). The trims
applied before asking: small dedupes, a shared `core/lazy` loader for the lazy chunks, and a shorter date-label
`aria-label`. What was tried and rejected: moving the calendar group drag (`startGroup` and the offset / drop rules) into
the band chunk saved only 234 B gz (the code compresses well in the shell) and added a path where a press on a set
member waits for the chunk; it was reverted. The remaining candidates (cheap titles for the set forms, set-form
builders behind a chunk) would put a bulk command behind a chunk load or trade correctness of notices for bytes.

## Decision

1. **The app shell budget is 165 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADR 0019 decision 2, unchanged): anything not needed for the first paint or for
   a synchronous key goes into a chunk of its own, preloaded at idle where the first use must not wait. The extra room
   is for commands, guards and controllers' state, never for views.
3. **Each milestone still states its shell target and a stop line** in its spec and plan; the figure is reported
   against 165 KB from now on.

## Consequences

- The shell is 160.87 KB gz at this decision: about **4 KB of headroom** for M5d (attachments) and later work.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in ADR 0019.
- First load grows by under 1 KB gz over ADR 0019's state; warm starts are unaffected (the shell is cached).
- The calendar group drag stays in the shell, next to the single drags it shares its session with; a press on a set
  member never waits for a chunk.
