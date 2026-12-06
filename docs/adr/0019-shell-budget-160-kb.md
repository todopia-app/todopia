# ADR 0019 — The app shell budget is 160 KB gz

> **Amended by [ADR 0024](0024-shell-budget-165-kb.md):** the budget is 165 KB gz since 2026-11-19. The lazy-chunk rule below stands.

- **Status:** accepted 2026-11-17 by the owner (M5c, Task 10). Amends §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row) and the shell rule of the
  [M5c spec](../specs/2026-11-17-m5c-reminders-design.md) §10 / §12 and its plan's Global Constraints.
- **Context:** M5c spec §10 (the shell plan), the M5c plan's As-built (Tasks 1 and 10), HANDOFF §5 (the headroom notes
  of M4a–M5b).

## Context

The foundation set the shell (the JavaScript loaded before the first screen, excluding lazy chunks) at ≤ 150 KB gz.
Every milestone since M2c has paid for its shell code with "levers" — moving a view or a rarely used path into a lazy
chunk — and the headroom shrank milestone by milestone (M4b 147.5, M4c 149.0, M5a 149.0, M5b 148.07 / 148.39 KB).

M5c needs shell code it cannot defer: the commands and their synchronous `when` / `variants` / titles (ADR 0013), the
reminder builders the schedule commands call, the notifications controller's state that renders and gates the
commands, the reveal path for a notification click. With every planned lever applied (the sidebar tree keys,
`TagGroupRow`, the calendar draft, the settings-only account actions, the controller split into a lazy effects module),
the shell measured 151.25 KB gz before the reminders UI (Task 12) — over the budget. The levers delivered far less
than estimated (lever 4 ≈ 0.1 KB of an estimated 1.0) because each split costs back part of what it moves. The next
lever large enough (the calendar gestures behind a lazy chunk, ≈ 3 KB) would put the first drag behind a chunk load
and risk M3b's gesture behaviour.

## Decision

1. **The app shell budget is 160 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **New views stay lazy.** The rule that a feature's UI goes into its own chunk (preloaded at idle where the first use
   must not wait) is unchanged; the extra room is for shell code that must run before the first screen or
   synchronously (commands, guards, controllers' state), not for views.
3. **Each milestone still states its shell target and a stop line** in its spec and plan. M5c: **target ≤ 153.0 KB,
   stop at 154.0**, leaving room for M5d (attachments) and later work.

## Consequences

- First load grows by a few KB gz on a desktop browser (tenths of a second at worst on a slow link); warm starts are
  unaffected (the shell is cached).
- The levers designed but not built stay available (the calendar gestures, the delete question's texts, parts of the
  account controller) for when the budget binds again.
- HANDOFF and every milestone report the shell figure against 160 KB from M5c on.
- *(As built in M5c: the settings-only account actions' split (lever 4) was reverted after the Task 10 review — worth
  ≈ 0.1 KB, it added a chunk-load failure mode to change password / unlink / delete; M5c ends at 151.58 KB gz.)*
