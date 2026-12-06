# ADR 0036 — The app shell budget is 176 KB gz

- **Status:** Accepted (owner, 2026-11-22: "Поднять до 176 KB", on the choice between a raise and looking for ~830 B
  of lazy cuts, at the merge of Won't do). Amends [ADR 0034](0034-shell-budget-175-kb.md) (175 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** Won't do ([spec](../specs/2026-11-22-wont-do-design.md), [ADR 0035](0035-wont-do.md)) and the
  calendar's task menu ([ADR 0023](0023-multi-selection.md)'s amendment of 2026-11-22), branch `feat/wont-do`.

## Context

ADR 0034 left about 0.7 KB of headroom for the remaining themes. Since then `main` grew to **174.85 KB gz** on its own
(every theme's own pointer and voice, the cursor size setting, OLED, the small pointers, the Esc fix for a marked
lone item): 150 B left.

Won't do adds about 0.8 KB to the shell, and its logic is not lazy by nature: the closed status is read wherever a
task is shown (the sidebar's rows and "Completed (N)", the calendar's cards, bars and day ring, the subtask rings,
search, the palette's subjects), the checkbox draws the ✕, and `task.toggleWontDo` is a key command (`shift+x`) that
must answer in the same frame. The calendar's task menu is already a lazy chunk (442 B gz, the owner's pick for it);
only its right-click and key handler stay in the shell (about 0.2 KB with the Rename focus).

Merged with `main`, the shell measures **175.83 KB gz**: 829 B over 175 KB. Moving more of Won't do into lazy chunks
(its toggle step, as convert's) would save a few hundred bytes at most, not 829 B.

## Decision

1. **The app shell budget is 176 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0034, unchanged): a new surface or rare action is a lazy chunk
   preloaded at idle; only what must answer in the same frame or is read on every render lives in the shell.

## Consequences

- About 0.17 KB of headroom: the TickTick import (next) must live in lazy chunks (its screen, its parser, its mapping),
  and a further mechanism in the shell needs its own ADR.
- Nothing changes at runtime: the limit is a check, not code.
