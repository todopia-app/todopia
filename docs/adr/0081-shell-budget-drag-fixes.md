# ADR 0081 — The app shell budget is 208 KB gz (two drag fixes and the short card)

- **Status:** Accepted (owner, 2026-12-16: "Поднять до 208 KB"). Amends [ADR 0077](0077-shell-budget-list-goal.md)
  (207.75 KB) and §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** three fixes of the shell's own code turned `main` red on the size check (`web-build`).

## Context

The fixes run where the shell runs, on every gesture or every card, so none can be lazy:

- **A drag from the grid takes the header only after resting there** (`9e70127c`, `features/calendar/gestures`,
  `model/gesture`).
- **A second sidebar drag straight after the first keeps the width** (`5531592f`, `app/SidebarResizer`).
- **A short card keeps its title whole at every zoom** (`05b54198`, `features/calendar/Card`: the `raised` card over
  the next one of its column).

Measured with `size-limit` after `pnpm build` (gz):

| Tree | App shell |
|---|---|
| `3b7633d2` (the last green `main`, limit 207.75 KB) | 207.73 KB |
| `5531592f` (the two drag fixes) | 207.87 KB |
| `05b54198` (and the short card) | **207.90 KB** |

## Decision

**The app shell budget is 208 KB gz** (207.75 KB before): 207.90 KB, rounded up to the next 0.25 KB.

## Consequences

- About 0.1 KB of shell headroom: the next shell feature needs a cut or its own ADR.
