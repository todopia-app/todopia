# ADR 0046 — The app shell budget is 182 KB gz

- **Status:** Proposed (awaiting the owner's check with the branch; the path of ADR 0040: a lever first, then, if still
  over, a raise by an ADR with the measured figure). Amends [ADR 0040](0040-shell-budget-178-kb.md) (178 KB) and §12.1
  of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** external calendars ([spec](../specs/2026-11-27-external-calendars-design.md), [ADR 0045](0045-external-calendars.md)),
  branch `feat/google-calendar`.

## Context

The merge base with `main` measures **176.01 KB gz** of 178. External calendars keep their surfaces lazy: the
Calendars window and its rows (`CalendarsWindow`, `ExternalCalendarList`), Settings → Connected calendars, the event
popover, the server calls of Refresh and Disconnect, and a connect's return (`model/connect-result`, imported only when
the fragment names a result) are chunks of their own and add nothing to the shell. What cannot be lazy is what renders
at boot or answers in the same frame. Measured per step of the branch (`pnpm size`, "app shell"):

| Step | Shell | Added |
|---|---|---|
| merge base | 176.01 KB | — |
| the three entity kinds' generated descriptors (Task 1) | 177.30 KB | 1.29 KB |
| the store: kinds, indexes, reads (Task 14) | 177.60 KB | 0.30 KB |
| eleven command definitions: `⌘K`, the `e` key, the menus (Task 16) | 178.68 KB | 1.08 KB |
| events on the grid: `eventItems`, `EventCard`, the event bar (Task 17) | 180.31 KB | 1.63 KB |
| the popover's host and port (Task 18) | 180.66 KB | 0.35 KB |
| the toolbar's Calendars button and its dot, the window's loader (Task 19) | 181.69 KB | 1.03 KB (after the lever below) |

The lever taken: the connect result's sentences and parser moved out of the shell (−0.24 KB). The others would trade
the feature's first frame for bytes: an event card loaded lazily would draw a person's meetings a beat after their
tasks on every start, and the commands' titles, `when` and variants must answer `⌘K` and the menus at once.

## Decision

1. **The app shell budget is 182 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0040, unchanged).

## Consequences

- About 0.3 KB of shell headroom: the next feature that adds to the shell either cuts or raises again.
- Nothing changes at runtime: the limit is a check, not code.
