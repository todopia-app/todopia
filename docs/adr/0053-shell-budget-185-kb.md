# ADR 0053 — The app shell budget is 185 KB gz, the calendar draft chunk's 2.5 KB (drawing a task)

- **Status:** Accepted (the owner, 2026-11-30, in the session that built it; the path of ADR 0040: levers first, then,
  if still over, a raise by an ADR with the measured figure). Amends [ADR 0052](0052-shell-budget-mascot.md) (184 KB)
  and §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** branch `polish/create-ghost`, cut from `main` at `4cdc37f1` (shell 183.47 KB gz): the owner's polish of
  drawing a task on the calendar.

## Context

The branch makes a drawn task look like the card it becomes from the first frame (the create ghost and the draft:
the list's colour edge and surface, a drawn checkbox, a dashed focus outline, 1 px short of the slot, an all-day
create in the lane its draft takes), shows the duration on every card ghost (a create, a move, a resize), marks the
start and end in the hour gutter, and lets Space held mid-create move the drawn task (as macOS's screenshot
rectangle). Measured with `pnpm size` per step:

| Step | App shell | Calendar draft chunk |
|---|---|---|
| `main` (`4cdc37f1`) | 183.47 KB | — |
| the create ghost drawn as its card, the duration, the Inbox hue | 183.91 KB | 1.78 KB |
| the all-day lane (`freeLane`, shared with the draft) | 183.99 KB | — |
| the duration on move and resize ghosts | 183.99 KB | — |
| Space held mid-create | **184.01 KB** | **2.10 KB** |

The levers taken: the gutter marks (`GutterMarks.svelte`), the Space step (`model/space-move`) and its key handling
(`space-keys.ts`) live in the draft chunk, which `app` preloads at idle; the shell only calls them. The create ghost's
checkbox is a drawn span, not `ui/Checkbox`. What stays in the shell is what draws in the gesture's own frames: the
create ghost's card look and duration (in `Ghost.svelte`, drawn before any chunk could land on a first draw), the
free lane, the Inbox hue and the two calls into the chunk. Moving more would leave a first draw without its look.

## Decision

1. **The app shell budget is 185 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The calendar draft chunk's budget is 2.5 KB gz** (`web/.size-limit.json` "calendar draft"; 2 KB since M5c R1):
   it now carries the draft's card look, the gutter marks and the Space step.
3. **The lazy-chunk discipline stays** (ADRs 0019 to 0052, unchanged).

## Consequences

- About 1 KB of shell headroom and 0.4 KB in the draft chunk.
- Nothing changes at runtime: the limits are checks, not code.
