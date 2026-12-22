# ADR 0089 — The shell, the palette and the task editor after the polish of 2026-12-22

- **Status:** Accepted (owner, 2026-12-22: "Поднять"). Amends
  [ADR 0088](0088-shell-budget-polish-2026-12-21.md) (the app shell, 210.25 KB) and the limits of the palette (8.75 KB)
  and the task editor (13.25 KB) in `web/.size-limit.json`.
- **Context:** one polish session on the web app, each change approved on a dev stand.

## Context

- **App shell:** the calendar's sideways scroll settles with its own glide (a smooth `scrollTo` starts at full speed,
  and the days jerked to the edge) and the Calendar scroll setting (whole days / free) with its command; the drag ghost
  is the card itself.
- **Palette:** the key caps drawn as icons (`Keys.svelte`), shared by `⌘K` and the shortcut sheet.
- **Task editor:** the subtasks' add row, the rearranged top bar and the image viewer's selection.

Measured with `size-limit` after a production build (gz):

| Budget | Limit before | Measured | Limit now |
|---|---|---|---|
| app shell | 210.25 KB | 210.37 KB | 210.75 KB |
| palette | 8.75 KB | 9.11 KB | 9.25 KB |
| task editor | 13.25 KB | 13.73 KB | 14 KB |

## Decision

The three limits as in the last column. The shell gets a step more than the rule of
[ADR 0085](0085-budgets-microsoft-todo-import.md) (the next 0.25 KB) gives, for a little headroom.

## Consequences

- About 0.4 KB of shell headroom, 0.1 KB in the palette, 0.3 KB in the task editor.
- The other budgets are unchanged and pass.
