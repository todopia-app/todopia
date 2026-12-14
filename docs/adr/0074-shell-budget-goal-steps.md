# ADR 0074 — The app shell budget is 206.75 KB gz (the goal steps' drag and order)

- **Status:** Accepted (owner, 2026-12-14). Amends [ADR 0073](0073-shell-budget-consent-route.md) (the shell's
  206.5 KB), [ADR 0070](0070-shell-budget-goals.md) (the goal step's 2 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the goal page's steps take tasks dragged from the sidebar, hand an open step back to it, and keep an order
  of their own ([ADR 0069](0069-goals.md) decision 5, owner 2026-12-14). `feat/goals` merged `main` with the AI
  assistants, whose merged shell is 206.36 KB under a 206.5 KB limit (ADR 0073), so the limit is set on the merged tree.

## Context

The page, its drag and its order are the lazy `goals` chunk's (21.5 KB, ADR 0070); the sidebar's half of the drag is the
lazy `outside-zone` chunk's; the order's keys are built in the lazy goal step. What cannot be lazy:

- **The two commands' registry entries** — `task.unlinkGoalTo` ("Remove from goal and move": its `when` asks the target
  as `task.unscheduleTo` does, through the `placeStep` they now share, and its run builds the move and the unlink in one
  step) and `task.orderStep` ("Move step": its `when`, the run is the goal step's) — as every command's.
- **`model/task` `unlinkGoal`** and the steps' order key cleared with it.

Measured with `size-limit` after `pnpm build` ("app shell", gz):

| Tree | App shell | Goal step |
|---|---|---|
| `feat/goals` before the drag (`5267517b`) | ≈ 205.7 KB | — |
| `feat/goals` with the drag and the order (`537ac4db`, limit 206 KB) | 205.92 KB | 1998 B |
| `main` with the AI assistants (ADR 0073) | 206.36 KB | — |
| **Merged** | **206.68 KB** | **2001 B** |

## Decision

1. **The app shell budget is 206.75 KB gz** (`web/.size-limit.json` "app shell", 206.5 KB before): the merged
   206.68 KB, rounded up to the next 0.25 KB.
2. **The goal step's budget is 2.25 KB** (2 KB before): 2001 B merged, the order's builders (`openSteps`,
   `stepDropKeys`, `setStepKey`) added to it.

## Consequences

- About 0.07 KB of shell headroom on the merged tree: the next shell feature needs a cut or its own ADR.
