# ADR 0082 — Four web budgets for the minimal redesign

- **Status:** Accepted (owner, 2026-12-16: "Да, поднять"). Amends [ADR 0081](0081-shell-budget-drag-fixes.md)
  (the app shell, 208 KB) and §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App
  shell JS" row), and raises three lazy chunks' limits in `web/.size-limit.json`.
- **Context:** the minimal redesign (the sidebar, Settings, AI assistants, goals, the task editor, the calendar's cards,
  draft and header) turned the size check (`web-build`) red on four budgets.

## Context

The redesign restyles the app across the shell and its lazy chunks; it adds one widget, `widgets/PickerPopover` (the
task editor's filterable List and Goal pickers, in place of the palette's list picker and a goal menu). It also drops
the header's 350 ms rest of a grid drag (`HEADER_HOLD_MS`, 2026-12-16) for a 200 ms delay of the night strip's hold
highlight (`NIGHT_HOLD_DELAY_MS`).

Measured with `size-limit` after `pnpm build` (gz):

| Budget | Limit before | Redesign |
|---|---|---|
| app shell | 208 KB | 208.54 KB |
| settings | 14.75 KB | 15.23 KB |
| settings assistants | 8.5 KB | 9.04 KB |
| task editor | 11.75 KB | 13.23 KB |

## Decision

Each limit is the measured size rounded up to the next 0.25 KB: **the app shell 208.75 KB**, **settings 15.25 KB**,
**settings assistants 9.25 KB**, **the task editor 13.25 KB** gz.

## Consequences

- About 0.2 KB of shell headroom and under 0.05 KB in the task editor: the next feature in either needs a cut or its own
  ADR.
- The other budgets are unchanged and pass.
