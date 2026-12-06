# ADR 0027 — The app shell budget is 168 KB gz

- **Status:** Accepted (owner, 2026-11-19: "raise to 168 KB"). Amends [ADR 0026](0026-shell-budget-166-kb.md) (166 KB) and
  §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the UX polish pass (branch `polish/ux-polish`, 2026-11-19), merged with `main` after multi-selection
  ([ADR 0024](0024-shell-budget-165-kb.md)) and duplicate tasks (ADR 0026).

## Context

ADR 0026 set the shell (the JavaScript loaded before the first screen, excluding lazy chunks) at ≤ 166 KB gz; `main`
measured **165.20 KB** after duplicate tasks. The UX polish pass is twelve owner-approved changes to the main screen,
each a small addition to code that runs at the first paint, on a key or in a drag frame:

- the calendar: a zoom floor that keeps the day filling the grid, the all-day lane sized to its bars plus a free lane
  (its border drag capped), "all day ⌄" as the lane's toggle, short hour labels (`core/time` `formatHour`), a weekend
  wash, overlapping cards in a cascade (layered by column), a day progress ring in each date cell with its ⌘K toggle
  (`calendar.toggleDayProgress`, a per-device view flag), a first-run hint, press / lift / settle micro-animations, no
  vertical rubber band on the scroller;
- the shell: one row of chrome (the calendar's toolbar moved into the top bar by an attachment), "Commands" and
  "Search tasks";
- the sidebar: the grouping in the ⋯ menu with the heading naming it, "Inbox zero 🎉".

Merged with `main`, the shell measured **166.95 KB gz**: 949 B over. The pass added about 1.75 KB.

Tried: the day progress ring and the first-run hint out of the shell (as if lazy, measured by removing them): 860 B
saved, still 90 B over, before a lazy chunk's loader is counted (about 100–200 B), and the rings would show a moment
after the calendar's first paint. Offered to the owner with a raise to 167 KB (about 50 B of headroom); the owner chose
168 KB.

## Decision

1. **The app shell budget is 168 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019, 0024, 0026, unchanged): anything not needed for the first paint, a
   synchronous key or a drag frame goes into a chunk of its own, preloaded at idle where the first use must not wait.
3. **Each milestone still states its shell target and a stop line**; the figure is reported against 168 KB from now on.

## Consequences

- The shell is about 166.95 KB gz at this decision: about **1 KB of headroom**.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in ADRs 0019,
  0024 and 0026.
- First load grows by about 1 KB gz over ADR 0026's limit; warm starts are unaffected (the shell is cached).
