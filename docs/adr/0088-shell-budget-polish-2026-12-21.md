# ADR 0088 — The app shell at 210.25 KB for the polish of 2026-12-21

- **Status:** Accepted (owner, 2026-12-21: "Да, поднять лимит"). Amends
  [ADR 0085](0085-budgets-microsoft-todo-import.md) (the app shell, 209.75 KB) in `web/.size-limit.json`.
- **Context:** the polish commits `46ccff51` and `ac36c0b4` turned the size check (`web-build`) red on `main`.

## Context

The two commits are in the shell because what they change is on the first screen:

- **Calendar:** the priority's tone on a card's and a bar's checkbox (`lookOf`'s `tone`, carried to the drag ghost), the
  quiet grey box, the toned box softened at rest.
- **Sidebar:** "Add task" in its list's colour (`--list-ink` on the slot), the Inbox zero check in the Inbox header,
  and the skeleton of the tree shown before the data arrives (it replaces the words "Syncing…").

Measured with `size-limit` after `pnpm build` (gz):

| Budget | Limit before | With the polish |
|---|---|---|
| app shell | 209.75 KB | 210.05 KB |

## Decision

By the rule of [ADR 0085](0085-budgets-microsoft-todo-import.md), the measured size rounded up to the next 0.25 KB:
**the app shell 210.25 KB** gz.

## Consequences

- About 0.2 KB of shell headroom.
- The other budgets are unchanged and pass.
