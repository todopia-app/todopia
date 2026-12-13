# features/goals/

**What it is:** The goal page (goals spec §6.2): a goal's page in the calendar's area, mounted by `app`'s `GoalHost` while `UiPorts.goal()` names a live goal. A lazy chunk (`assets/goals-[hash].js`, ≤ 14 KB gz in `.size-limit.json`; `app/goal-chunk.ts` loads `index.ts`, `Shell` preloads it when the page is idle) that the shell never imports statically (`scripts/check-entry.mjs` `goalsSources` guards it). Today the page is its frame — "← Calendar" and the title; the road, the numbers, the history, the steps, Log progress (goals plan Task 8) and the create / edit dialog (Task 9) are added here.
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`); spec §4.2.
**May import:** core, sync, ui, model, commands, widgets. Today: `Commands` (`commands`, type), `SyncEngine` (`sync`, type), `liveGoal` (`model/goal`).
**Must not import:** app, and any other feature. It never reads `UiPorts`: the engine and the commands come in as props, and every action goes through `commands.run`.
**Invariants:**
- `<GoalPage {engine} {commands} {goalId} {today} {onlog} />`: `goalId` a live goal's id (the host mounts the page only while `liveGoal(engine, goalId)` is defined, and closes it when it is not: the page never handles a missing goal beyond rendering nothing for it), `today` the device's `YYYY-MM-DD`, `onlog(open)` called once at mount with the page's Log progress opener — `ui.logProgress(goalId)` (`goal.startLog`, key `l`) reaches the page only through it. The host keys the page by `goalId`: another goal is a fresh page.
- "← Calendar" (`aria-label="Back to calendar"`) runs `goal.close`. Nothing here writes the store or touches the network (invariants 1 and 3).
- `section aria-labelledby` → the `h1` title. The page fills the calendar's area (`flex: 1`, scrolls itself); on a narrow screen it is the calendar pane's (the host is in `app`'s `<main>`).
- `Esc`, `d` / `w` / `m`, `t` and `g c` closing the page are `app`'s and the commands' (`Shell`'s `Esc` fallback; `calendar.view`, `calendar.today`, `nav.calendar`): the page binds no key. A popover or menu on the page takes its own `Esc` (`Shell` skips the page while a `[data-popover]` is open).
**Files:** `GoalPage.svelte` · `index.ts` (`GoalPage`).
**Non-obvious facts:** The host and its shell wiring are tested in `app/GoalHost.browser.test.ts` (the demo's shell on a local engine). Update this file in the same commit as any change that alters it.
