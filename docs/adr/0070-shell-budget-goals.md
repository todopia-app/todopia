# ADR 0070 — The app shell budget grows for goals

- **Status:** Accepted (owner, 2026-12-14: the sidebar's goal rows made lazy first, the limit then set to what is
  left). Amends [ADR 0067](0067-shell-budget-tour-catch-up.md)
  (the shell's limit) and follows [ADR 0065](0065-shell-budget-billing.md). Builds on [ADR 0069](0069-goals.md).
- **Context:** goals ([spec](../specs/2026-12-13-goals-design.md)): the plan's rule was a shell within +1.0 KB gz of the
  branch point; it could not hold.

## Context

Goals put things on the first frame of every start that cannot load late: the generated protobuf types for two new
entity kinds, the two stores and their sync arms, the goal commands' registry entries (ids, titles, keywords: `⌘K`
finds them before anything loads), the sidebar section's header, the top bar pill, the editor's Goal chip, the calendar card's
mark and the shell's wiring of the goal page. Everything else is lazy: the page, the dialog, the road, the chart and
the celebration in the `goals` chunk, the commands' builders in a goal step, the sidebar's goal rows (their menu and
drag) in a `goal rows` chunk.

Measured with `size-limit` after `pnpm build` ("app shell", gz):

| Step | App shell |
|---|---|
| Branch point (`254320a5`) | 200.65 KB |
| Task 1 (generated protobuf) | 201.13 KB (+0.48) |
| Task 4 (the stores) | 201.57 KB (+0.44) |
| Task 6 (goal commands) | 203.25 KB (+1.68) |
| Task 7 (the shell's goal page wiring) | 203.73 KB (+0.48) |
| Task 8 (the page, `goals` chunk) | 203.83 KB (+0.10) |
| Task 6b (the commands' run bodies made lazy) | 203.30 KB (−0.53) |
| Tasks 9–11 (dialog, sidebar section, pill, chip, card mark), on `main` at `b5892583` | 206.56 KB (+3.26) |
| The sidebar's goal rows made lazy (`GoalRows`, the section keeps the header and holds the rows' room) | 205.57 KB (−0.99) |
| **Final** | **205.57 KB (+4.92 over the branch point)** |

Generated protobuf and the stores alone are +0.92 KB, so +1.0 KB could never hold. The pill was tried as a lazy chunk
too: it saved 0.10 KB (its ring and number format stay for the calendar card) and would have appeared a beat after the
top bar, so it stays in the shell. The command definitions are thin
(ids, titles, `when`, keys); the bodies that build mutations are in the lazy step.

## Decision

1. **The app shell budget is 206 KB gz** (`web/.size-limit.json` "app shell", 201 KB before): the final 205.57 KB
   rounded up to the next 0.5 KB.
2. **New lazy budgets:** `goals` (the page, the dialog, the road, the chart, the celebration) 21.5 KB (14.87 KB after the dialog's polish: its live head, number fields and quick deadlines; 19.16 KB with the mountain road, owner 2026-12-14: the ridge scene with its sky, camps and the steps as stones, and the hero card; a lazy chunk, so the shell and the cold start are unchanged; 20.05 KB with the steps' field that links a task found by the search, owner 2026-12-14; 20.57 KB with the drag between the sidebar and the steps, the limit raised to 21.5 KB for it and the steps' own order, owner 2026-12-14; 20.76 KB with that order), `goal step` (the
   goal commands' run bodies) 2 KB (2.25 KB with the steps' order, ADR 0074), `goal rows` (the sidebar's goal rows) 2.5 KB. The `task editor` chunk's budget
   grows from 11.5 KB to 11.75 KB for the Goal chip and its menu (11.57 KB).
3. **The lazy-chunk discipline stays:** goal UI never enters the shell; shell code never imports `model/goal-math`.

## Consequences

- The shell fetches no more at start than its size says; the goals chunk loads when a goal opens (and at idle).
- The next shell feature needs a cut or its own ADR.
