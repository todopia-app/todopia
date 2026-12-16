# ADR 0077 — The app shell budget is 207.75 KB gz (a list's goal)

- **Status:** Proposed, awaiting the owner (2026-12-16). `.size-limit.json` holds the new limits meanwhile, so the
  branch's checks pass. Amends [ADR 0074](0074-shell-budget-goal-steps.md) (the goal step's 2.25 KB) and `main`'s
  207.25 KB shell limit, and §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell
  JS" row).
- **Context:** a list's goal, the default goal of its tasks ([ADR 0076](0076-list-goal-default.md),
  [spec](../specs/2026-12-16-list-goal-design.md)).

## Context

What is lazy is the goal step's (`list.setGoal`'s question, `linkableTasks`, `setListGoal`, `list.applyGoal`'s step).
What cannot be lazy:

- **The rule on every create and move between lists** (`model/goal` `listGoal`, `stampedGoal`; `model/task`
  `moveTask` / `setTaskList` linking the goal; `task.create`, `placeTask`, `subtreeListMoves`, `copyTree`,
  `task.unlinkGoalTo`): they run in the shell's commands, synchronously.
- **The two commands' registry entries** (`list.setGoal`: title, `when`, ⌘K variants; `list.applyGoal`) and the list
  row menu's Goal group (`ListRow`, `Sidebar`).

Measured with `size-limit` after `pnpm build` (gz):

| Tree | App shell | Goal step |
|---|---|---|
| `main` (`804f8b5d`, limits 207.25 KB / 2.25 KB) | 207.17 KB | ≈ 2.0 KB |
| `feat/list-goal` with the question moved into the goal step | **207.67 KB** | **2.56 KB** |

## Decision

1. **The app shell budget is 207.75 KB gz** (207.25 KB before): 207.67 KB, rounded up to the next 0.25 KB.
2. **The goal step's budget is 2.75 KB** (2.25 KB before): 2.56 KB with the list goal's question and builders.

## Consequences

- About 0.08 KB of shell headroom: the next shell feature needs a cut or its own ADR.
- `connect` is over its 4.5 KB limit on `main` already (4.86 KB); not this change's, left to its owner.
