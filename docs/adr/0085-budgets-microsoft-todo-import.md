# ADR 0085 — Two web budgets for the Microsoft To Do import

- **Status:** Accepted (owner, 2026-12-20: "Поднять лимиты"). Amends
  [ADR 0083](0083-budgets-landing-redesign.md) (the app shell, 209 KB) and the `import` chunk's limit of 8 KB
  ([TickTick import](../specs/2026-11-22-ticktick-import-design.md)) in `web/.size-limit.json`.
- **Context:** the [Microsoft To Do import](../specs/2026-12-20-microsoft-todo-import-design.md) turned the size check
  (`web-build`) red on both.

## Context

- **App shell:** the command that leaves for Microsoft's sign-in (`import.connectMicrosoft`) and one search word of
  Settings → Import. Everything else is lazy.
- **Import:** the third source: its card, the read that is followed until it ends, its failures and the report's words.
  The chunk loads only where Settings → Import shows.

Measured with `size-limit` after `pnpm build` (gz):

| Budget | Limit before | With the import |
|---|---|---|
| app shell | 209 KB | 209.02 KB |
| import | 8 KB | 9.17 KB |

Tried and dropped: search keywords on "Import from TickTick or Todoist…" (the section's own word finds it), a shorter
command id, one shared `when` for the section's two commands (no smaller).

## Decision

Each limit is the measured size rounded up to the next 0.25 KB: **the app shell 209.25 KB**, **import 9.25 KB** gz.

## Consequences

- About 0.2 KB of shell headroom and 0.08 KB in the import chunk.
- The other budgets are unchanged and pass.

## Amendment, 2026-12-20

The redesigned Settings → Import (the amendment of [ADR 0083](0083-budgets-landing-redesign.md): 8.33 KB, limit 8.5 KB)
with Microsoft To Do in it measures 9.91 KB: the tile, the frame of the sign-in and the read that is followed until it
ends. By the same rule: **import 10 KB** (owner, 2026-12-20: "подними лимит до 10 КБ"). The app shell measures 209.18 KB
and keeps its 209.25 KB.

With the calendar providers ([ADR 0086](0086-shell-budget-calendar-providers.md): limit 209.5 KB) in the same shell it measures
209.52 KB. By the same rule: **the app shell 209.75 KB**. Tried and dropped: the sign-in's address without its encoding
(larger: the calendars' own address no longer compresses with it), and moving it to the lazy import chunk (a few bytes, for
a button that would do nothing when the chunk fails to load).
