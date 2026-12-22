# Goals — design

Status: approved by the owner (2026-12-13). Brainstormed in chat; the owner approved a clickable prototype
(a throwaway HTML page, not in the repository) and picked approach A (§3).

## 1. Intent and why

A goal is something long and hard to reach: "50,000 YouTube subscribers", "$10k a month". The owner's words: it must
make it easy to see how much of the way is behind you and how much is still ahead, because that keeps a person
going. It must be visual, intuitive and simple.

A goal is a **number moving from a start to a target**, logged by hand from time to time (a check-in), with
**milestones** on the way, an optional **deadline**, and the **tasks that work toward it** (its steps). The picture
is a road: done part bright, the rest dashed, the milestones as stops, the user's mascot at "you are here", a flag at
the end.

## 2. Goals, non-goals, anti-goals

**Goals**

- G1. Create a goal in one dialog: title, where you are now, target, unit, optional deadline, colour; optionally when
  and where it started, if earlier than today (owner, 2026-12-13); milestones are suggested from round numbers and can
  be removed or added.
- G2. A goal page that answers at a glance: where am I, how far is left, am I on plan, what pace do I need, when will
  I finish at my pace, what did I do for it this week.
- G3. Log progress in two keystrokes (`L`, type, `Enter`), with the result shown on the road at once; passing a
  milestone or the target celebrates.
- G4. Link any task to one goal; the goal page lists its steps; a linked task shows the goal on its calendar card.
- G5. Goals sync like everything else (local-first, offline, undo), and no logged number is ever lost, even when two
  devices log offline.
- G6. Up to three pinned goals are always in view next to the motto in the top bar (one until
  [ADR 0090](../adr/0090-three-pinned-goals.md)).

**Non-goals (v1)**

- Automatic sources (YouTube API, Paddle, Stripe, Strava). The model keeps a seam (§4.2 `source`), nothing more.
- Goals without a number ("publish a book" as a checklist of steps). A user can model it as "0 → 12 chapters".
- Sub-goals, goal hierarchies, OKRs, shared or team goals.
- Notes on a check-in, reminders to log, streaks.
- Android and iOS screens in the first step: they follow the web, in order (§9).

**Anti-goals** (a failure even if it works)

- A dashboard of charts. The road is the hero; the chart is secondary and small.
- Guilt. "Behind plan" is a calm fact with what to do about it (the pace needed), never red alarm copy.
- Any cost to the calendar: no measurable change of the shell size, cold start or the calendar's frame budgets.

## 3. Approaches

- **A. Two new entities, `Goal` and `GoalCheckin`, plus `Task.goal_id` (chosen by the owner).** Each check-in is its
  own row, so two check-ins logged offline on two devices both survive, and editing or deleting an old one is an
  ordinary undoable mutation. Cost: two entity kinds instead of one.
- **B. One `Goal` entity holding its check-ins as a repeated field.** Simpler, but sync replaces a repeated field as a
  whole (field-level last-writer-wins): two offline check-ins on two devices lose one. Breaks "never lose a user's
  data". Rejected.
- **C. A goal as a special list, its steps the tasks in it.** A task such as "Film the weekly video" lives in its own
  list (YouTube) and cannot also live in the goal; steps come from many lists. Rejected.

## 4. Data model

### 4.1 Goal (`ENTITY_KIND_GOAL`)

| Field | Type | Rule |
|---|---|---|
| `id` | string | UUIDv7, client-generated |
| `workspace_id` | string | |
| `title` | string | 1–200 characters after trim |
| `color` | string | one of the list palette's colours (`List.color`'s set), required: "" is refused, unlike a list |
| `unit` | string | 0–24 characters, free text ("subscribers", "per month", "kg") |
| `prefix` | string | 0–3 characters, written before the number ("$"); "" = none |
| `start_value` | double | finite |
| `start_date` | string | `YYYY-MM-DD`, floating local date (invariant 10, like all-day), ≤ the client's today + 1 day (UTC today + 1 on the server, which cannot know the client's zone: R3, §12); may be in the past (§6.4) |
| `target_value` | double | finite, ≠ `start_value`; below the start is allowed (a weight goal goes down) |
| `deadline` | string | `YYYY-MM-DD` > `start_date`, or "" = no deadline |
| `milestones` | repeated double | ≤ 10, unique, strictly between start and target, sorted from start toward target |
| `sort_key` | string | fractional order in the sidebar (invariant 6) |
| `created_at`, `updated_at`, `deleted_at`, `trash_batch_id` | | as on `List` |

Milestones are a repeated field (replaced as a whole): they are edited only in the goal's edit dialog, never
concurrently in practice, and a lost edit there loses no logged data.

### 4.2 GoalCheckin (`ENTITY_KIND_GOAL_CHECKIN`)

| Field | Type | Rule |
|---|---|---|
| `id` | string | UUIDv7, client-generated |
| `workspace_id` | string | |
| `goal_id` | string | a goal of the workspace, not trashed |
| `date` | string | `YYYY-MM-DD`, floating local date, ≥ the goal's `start_date`, ≤ the client's today + 1 day |
| `value` | double | finite |
| `source` | enum `CheckinSource` | `MANUAL = 1`; the seam for automatic sources later (non-goal today) |
| `created_at`, `updated_at`, `deleted_at`, `trash_batch_id` | | |

**One value per day, read, not enforced.** A log on a day the client already has a check-in for updates that row (one
undo step); otherwise it creates a new row. Two devices that log the same day offline create two rows, and both are
kept (no number is ever lost, G5): readers take, per date, the row with the latest `created_at` (the server stamps it
at arrival, so this is last-writer-wins by arrival, invariant 7); the other rows of that date stay stored and are
listed in the edit view of that day. (Settled in review: a deterministic UUIDv5 id per goal and day was considered and
dropped: the engine rejects a CREATE of an existing id except `task_tag`'s idempotent ack, which keeps the old value,
so an offline device's number would be lost; making CREATE an upsert would be a new engine rule on three clients.)

Deleting a check-in is a **hard delete** (PURGE of that row, as a link row, invariant 11 / ADR 0007): it never shows in
the Trash; undo re-creates it with the same id and values. Check-ins of a trashed goal are trashed with it (§4.4).

The goal's current value is the value of the check-in read for the latest `date`; with none, `start_value`.

### 4.3 Task.goal_id

`Task.goal_id = 27` (string, "" = none). One goal per task. Any task may be linked (a subtask, a repeating series;
an occurrence shows its series' goal). The server checks `goal_id` only on a task's CREATE and when an UPDATE changes it;
an UPDATE that links a goal that does not exist, is trashed or is of another workspace is rejected
(`REJECT_CODE_INVALID`; only the link is lost).

Ruling R7, 2026-12-13: never lose a task. A CREATE is never refused over its goal unless the goal is of another
workspace (`REJECT_CODE_INVALID`): a trashed goal of the workspace is linked as asked (the link dangles and reads as no
goal; restoring the goal brings it back; its purge clears it), and a goal id that does not exist at all is normalized to
"" by the server, which acks the create. An offline step added to a goal another device purged, a copy of a step of a
trashed goal and a redo of a create all land.

### 4.4 Trash and delete

- Deleting a goal trashes it with its check-ins in one batch (restored together). The Trash panel lists it as
  `Goal “50,000 YouTube subscribers”` (with "and N check-ins" when N > 0) with Restore and Delete forever, as a list;
  the server's trash readers and the daily `trash-purge` include the `goal` table (today they read list, task and tag:
  `server/internal/platform/db/queries/task.sql`), so the Trash feature is in scope. Its tasks are **not** trashed and
  keep `goal_id`; while the goal is trashed every client reads such a link as "no goal" (a dangling link is never an
  error).
- Restoring the goal brings the links back as they were.
- Purging the goal (Delete forever, Empty trash, the daily purge) hard-deletes its check-ins, and the server clears
  `goal_id` on its tasks in the same transaction (UPDATE change rows), so no link dangles forever.
- Undo of a goal's create hard-deletes it as any create (invariant 11).

### 4.5 Pinned goals

`UserSettings.pinned_goal_ids` (the ids in the bar's order, three at most) and `UserSettings.pinned_goal_id` (string, the
first of them, "" = none; a value that is not the first was written by an older client and counts alone,
[ADR 0090](../adr/0090-three-pinned-goals.md)). A preference (`undo: false`, ADR 0011). A creation pins the new goal when
none is pinned. A trashed or missing pinned goal reads as none.

### 4.6 Wire and storage

- `proto/`: additive only (invariant 9): `ENTITY_KIND_GOAL = 11`, `ENTITY_KIND_GOAL_CHECKIN = 12`, messages `Goal`,
  `GoalCheckin`, enum `CheckinSource`, arms `goal = 20` and `goal_checkin = 21` in `Mutation.patch` and `Change.row`,
  the two lists in `Snapshot`, `Task.goal_id = 27`, `UserSettings.pinned_goal_id`. `buf breaking` passes.
- Server: migrations for tables `goal` and `goal_checkin` (workspace-scoped, indexed by `workspace_id`; check-ins by
  `goal_id`) and column `task.goal_id` (nullable, no foreign key: a trashed goal keeps the link, §4.4).
- `PROTOCOL_VERSION` goes from 9 to 10 (web `sync/transport.ts`, server `sync/protocol`), as every earlier new
  entity kind did.
- The phones' wire types are regenerated in the same change and their mask tables learn `Task.goal_id` and
  `UserSettings.pinned_goal_id` (their mask-completeness tests require it: Android `sync/Masks.kt`, iOS
  `MasksTests.swift`): small phone work inside step 1, no phone UI.
- Old Android and iOS builds skip unknown entity kinds (each has a test, `unknownKindsAndMismatchedArmsAreSkipped`) and
  send masked updates, so they never clear a task's `goal_id` they do not know.

## 5. Derived numbers (pure, one module, shared corpus)

All in one pure module (`model/goal`), its cases in a shared corpus `proto/testdata/goals/` so the later Android and
iOS ports compute the same numbers (as `recurrence/` does). "Today" is the user's local date
(`UserSettings.timezone`).

- `progress = clamp((current − start) / (target − start), 0, 1)` — works for goals that go down.
- `plan(today)` (deadline only): the straight line from (`start_date`, `start_value`) to (`deadline`, `target`).
- **Status** (deadline only): the gap in days, `(plan − current) / planRatePerDay` (signed toward the target).
  More than 3 days behind → "N weeks behind plan" (days under 2 weeks); more than 3 days ahead → "N weeks ahead";
  else "On track". After the deadline and short of the target → "Deadline passed" with the forecast. No deadline →
  no status.
- **Pace**: the change over the last 30 days, the value 30 days ago linearly interpolated between check-ins (the
  start counts as a check-in). Fewer than 7 days of history → no pace yet ("Log progress a few times to see your
  pace").
- **Needed per month** (deadline only): `(target − current) / months left`, months = days / 30.44.
- **Forecast**: today + `(target − current) / pacePerDay`; none when the pace is zero or away from the target
  ("At this pace you don't get closer").
- **Reached**: `progress = 1`. A reached goal stays reached on the page only while its current value is at or past
  the target; nothing is stored.
- Formatting: a compact form for the road, the sidebar and the pill (`23.4k`, `$1.2k`, `50k`), the full form on the
  page (`23,400`), both with the prefix, in the user's locale. Values keep up to 2 decimals (money, kilograms).
- Milestone suggestion: round numbers `{1, 2.5, 5} × 10^k` strictly inside 8 %–92 % of the way, at most four, spread
  evenly.

## 6. The web UI

The prototype is the reference for layout and motion; values (sizes, colours, copy) are the owner's to tune.

### 6.1 Sidebar

A **Goals** section above the lists in the right sidebar, in every grouping (List, Tag, Priority: it is not a group of
tasks), in the Lists mode only (not in the Backlog mode). Header "Goals" with a `+` (`goal.create`). One row per goal: a progress ring in the goal's
colour, the title, the percent. Reached goals fold under "Reached" (collapsed by default). Rows reorder by drag
(`sort_key`); a click opens the goal page; the context menu holds Edit, Pin to top bar, Delete. A row dragged to the top bar pins its goal there (ADR 0090). With no goals the
section shows one quiet row "Add a goal" (no empty-state art). The section can be collapsed like a list (local UI
state). It scrolls with the lists, at the top of their scroller, not pinned above them (owner 2026-12-15).

### 6.2 Goal page

Opens in the calendar's area (the sidebar stays); `Esc`, "← Calendar", `d` / `w` / `m` or Today go back. Top to
bottom:

1. Title, "Started Sep 2025 at 1,200 · deadline Dec 31, 2027", the current value large "23,400 of 50,000
   subscribers", the status chip, and **Log progress** (`L`).
2. **The road** (SVG): a winding road, the done part in the goal's colour, the rest dashed; a dot at the start with
   its month; milestones as circles (passed: filled with a check) with their compact value under the road; the target
   as a flag with the deadline; a dashed ring "plan: 28k" where the plan says the user should be today (hidden within
   1.5 % of the user); the user as the theme's flat mascot with a pill of the current compact value above it. The face is the
   current theme's app icon (the existing per-theme PNGs in `web/public/app-icons/`, the smallest rendition,
   lazy-loaded with the chunk), not the 3D mascot; with the mascot off (`mascot_off`) it is a plain dot in the goal's
   colour. The road's shape is fixed; positions follow progress along its length.
3. Three numbers: last 30 days, needed per month (or, with no deadline, the average per month since the start),
   "At this pace you finish" with the forecast's month and its relation to the deadline.
4. **History** (small chart): the user's line with a soft fill, the plan's dashed line, the forecast's dotted line, a
   "today" rule; the last four check-ins listed under it with their deltas; a click on one edits or deletes it.
5. **Steps**: "This week: N steps done for this goal" (tasks with this `goal_id` completed in the current week by
   `week_start`), then the goal's tasks: open ones in the user's order (dragged within Steps; until the first drag, and
   for steps linked since, by date, unscheduled last), then those done in the last 7 days; each row is a `TaskRow`
   (checkbox completes, click opens the editor). "+ Add a step" creates a task in Inbox linked to the goal, or links a
   task found by the search. A task dragged from the sidebar onto Steps becomes a step; an open step dragged onto a
   sidebar list moves there and leaves the goal (owner 2026-12-14).

On a narrow screen (< 768 px) the page is full width, the three numbers wrap to two columns, History and Steps stack.

### 6.3 Log progress

A popover under the button: "<goal> — now", a large numeric field prefilled with the current value and selected, a
live hint ("+1,700 since Dec 8 · passes 25k!" or "1,600 to 25k"), Cancel and Save (`Enter`). Saving writes today's
check-in (create or update, §4.2) and animates: the mascot travels along the road from the old value to the new
(~1.1 s, ease-out), the number counts, each passed milestone pops, and then the celebration (§6.5). The page's
derived numbers update with the store at commit; only the road's marker animates (a transform, invariant 12's
spirit).

### 6.4 Create and edit

A dialog (the `ui` `Dialog`): "What do you want to reach?", "Where you are now", "Target", "Measured in" (chips for
common units plus free text, with the `$` prefix as its own toggle), "By (optional)" date, colour, and "Milestones on
the way — suggested, remove any" (chips with ×, a small preview bar of where they fall, and "+ Add"). Create opens the
new goal's page. Edit is the same dialog with "Save". Changing start or target keeps the milestones that still fall
inside and drops the rest, saying so in the dialog.

**Started earlier (owner, 2026-12-13: collapsed).** Under "Where you are now" a quiet link "Started earlier?" expands
two fields: "Started on" (a date before today) and "Value then". Collapsed (the default), the goal starts today:
`start_date` = today, `start_value` = "where you are now", no check-in. Expanded, `start_date` / `start_value` come
from the two fields and "where you are now" is written as the goal's first check-in, dated today, in the same command
(one undo step), so the history, the plan and the pace exist from the first day. In Edit the two start fields are
always shown; `start_date` cannot move after the goal's earliest check-in (the date field's maximum, and the server
rejects it), so no check-in is ever dated before the start.

### 6.5 Celebration

Passing a milestone: a card in the middle "Milestone reached · 25,000 · 25,000 to go · 49 % of the way" with the
mascot hopping and confetti in the goal's colour and the palette; it closes by itself (~3 s) or on a click, and never
blocks input after it closes. Reaching the target: "Goal reached" with the goal's title. This is new code in the lazy
chunk (`ui` moments only draw per-theme effects on a checkbox); it follows the completion sound setting; with
`celebrations_off` the card shows without confetti or hop; reduced motion: no travel, no confetti, the card only.
The mascot is the top bar's 3D one (owner 2026-12-19): it leaps out over the card's top edge with a full turn, laughs and
bounces twice, then dives back as the card sinks and the screen clears. Without a GPU the theme's flat icon hops instead.

### 6.6 Top bar pills

The pinned goals next to the motto, each a small ring and "23.4k / 50k", its title in the tooltip; with two or three on a
window under 1100 px, "23.4k" alone. A click opens the goal, a right click offers Edit and Unpin. Hidden on a narrow
screen, like the motto. No pinned goal → nothing.

While a goal is dragged in the sidebar the bar shows "Pin here", over the bar the goal's pill in the place it would take; a
drop pins it there. A pill drags along the bar to another place and out of it to be unpinned; `Esc` leaves all as it was. A
full bar takes no fourth goal and says so.

### 6.7 Tasks

- The task editor gets a **Goal** field (a picker of goals by title, with "None"); `task.setGoal`.
- A linked task's calendar card shows a small goal mark (a ring in the goal's colour with the target's compact value)
  in its corner; a click on the mark opens the goal (it never starts a drag). Cards too small for it omit it. The
  mark must keep the calendar's frame and render budgets (spec §12.1).
- Sidebar task rows show no goal mark (they are dense already).

### 6.8 Commands (invariant 2)

Each with a title in `⌘K`:

| Command | Shortcut | Undo |
|---|---|---|
| `goal.create` "New goal" | — | yes |
| `goal.open {id}` "Open goal: <title>" (one palette entry per goal) | — | no (navigation) |
| `goal.edit {id, patch}` | — | yes |
| `goal.delete {id}` | — | yes (restore) |
| `goal.reorder {id, sortKey}` | — | yes |
| `goal.log {goalId, value}` "Log progress" | `L` on the goal page | yes |
| `goal.editCheckin {id, value}`, `goal.deleteCheckin {id}` | — | yes |
| `goal.pin {id, at?}` "Pin goal: …", `goal.unpin {id}` "Unpin goal: …" | — | no (preference) |
| `task.setGoal {taskIds, goalId}` | — | yes |

`L` is free in the keymap today; the builder confirms with `keymap.ts` and binds it only while the goal page is open.

## 7. Server

- New planner packages `planner/goal` and `planner/goalcheckin` (layer 3, pure validation as `planner/tag`), wired
  into `sync` apply and bootstrap; the layering table and `AGENTS.md` files updated.
- Validation (§4): rejects with the existing reject codes; numbers must be finite (no NaN, no ±Inf); a check-in
  of a trashed goal is rejected; a goal UPDATE that moves `start_date` after its earliest live check-in is rejected.
- Purge of a goal clears `task.goal_id` (§4.4). The daily `trash-purge` covers goals through the batch machinery.
- Billing: goal mutations are ordinary mutations; without access they are held like every other (invariant 3).

## 8. Performance and size

- The goal page, the dialog, the road, the chart and the celebration are a **lazy chunk** (like `trash`); the shell
  gets only the sidebar section's rows and the card mark (the top bar pills are a lazy chunk of their own, ADR 0090). The builder measures the shell size
  budget; an ADR records a budget change if one is needed (as ADRs 0061–0067 did).
- Derived numbers are computed per goal on demand (a goal has at most a few hundred check-ins: weekly for years);
  a budget test: the derived numbers of a goal with 1,000 check-ins ≤ 1 ms p95.
- The card mark reads `goal_id` and the goal's colour and target only; no per-frame work.

## 9. Rollout

Owner, 2026-12-13: all of it on one branch, `feat/goals`, never on `main`; the web first, then Android, then iOS.

1. Web and server (this spec): proto, migrations, server apply, web model, commands, UI. Until the phone steps land
   the phones ignore goals and keep links intact (§4.6).
2. Android port, test-for-test against `proto/testdata/goals/`, after the web step is done and seen by the owner.
3. iOS port, the same, after Android.

Each phone step starts with a short addendum to this spec for its screens (where the goals live on a phone, the
road at phone width, log progress by touch), shown to the owner before it is built; the model, the derived numbers
and the sync rules are this spec's.

An ADR records the two new entity kinds, the "latest per day by arrival" read of check-ins and their hard delete.

## 10. Tests

- Pure: the derived numbers and milestone suggestion over the shared corpus (unit, web; later Kotlin and Swift).
- Server: validation, apply, check-in hard delete, the purge clearing `goal_id`, trash readers and daily purge of goals,
  bootstrap (integration).
- Sync: two clients logging the same goal on the same day offline both keep their rows and read the same value; trash and restore of a goal
  with check-ins and linked tasks (integration).
- Commands: each command's mutations and inverse (unit).
- UI (browser tests / e2e): create a goal, log progress and see the road and numbers update, pass a milestone and see
  the celebration, link a task in the editor and see it under Steps and its card mark, delete and restore a goal.
- Budgets: shell size, the derived-numbers budget test, the calendar budgets unchanged.

## 11. Left to the builder

The road's exact shape and how it scales with width; the chart's axis ticks; the copy within the tone of §2; the
celebration's timing within ~3 s; the sidebar section's collapse key; where in the task editor the Goal field sits;
the migration numbers.

## 12. As built (2026-12-13)

Where the build differs from the text above, in short; the rest stands.

- **§4.1 / §4.2 dates.** The server bounds `start_date` and a check-in's `date` by UTC today + 1 day (no zone's today
  is later), not by the client's own today. A task CREATE naming a trashed goal of the workspace is accepted (a dangling
  link reads as none; restore brings it back); a goal that does not exist is normalized to `goal_id` "" and the create
  is acked; a goal of another workspace is `INVALID` (§4.3, so a new task is never lost to an offline race).
- **§5 numbers.** `per30` is the literal change over the last 30 days; with 7–29 days of history it is the change since
  the start, unscaled (the label "Last 30 days" stays true), while the forecast uses the rate change / days of history.
  Milestone suggestions are logarithmic, `{1, 2.5, 5} × 10^k` inside 8 %–92 % of the way (whole percents), not spread
  evenly. A check-in row without a server `created_at` yet ranks as the latest of its date. Values are rounded to 2
  decimals before a mutation is built, and the dialog judges rounded values.
- **§6.1 Sidebar.** The section folds from its header (a toggle with `aria-expanded`, persisted like a list's fold).
  The row menu reads "Edit goal…", "Pin to top bar" / "Unpin from top bar", "Delete goal".
- **§6.2 / §6.3 History.** "Delete" on a history row deletes the day: every live row of that goal and date is purged,
  and undo restores only the row that was read for that date.
- **§4.2 Several check-ins of one day** are not listed in an edit view of that day (not built): the history shows the
  day's read value, Edit changes that row and Delete deletes the whole day (R10).
- **§6.4 Started on** accepts today as well as an earlier day; Edit also accepts the goal's own start when another
  zone made it "tomorrow" (the date is judged against max(today, that start)), so such a goal still edits.
- **§6.8 Commands.** `goal.pin` and `goal.unpin` have per-variant titles, "Pin goal: <title>" (no entry for a goal
  already pinned) and "Unpin goal: <title>" (the pinned ones alone). `goal.log` dates its check-in max(today, the goal's `start_date`), so a goal started "tomorrow" in
  another zone never rejects a log. `l` is the plain key `l`. `goal.delete` is a pure data command; the page closes
  when its goal is no longer live. The calendar commands that move the view (previous / next, go to date, view,
  Today, the calendar nav) close an open goal page first and then act; zoom and `j` / `k` are unavailable on it.
  Opening a goal closes a compact editor anchored to a calendar card.
  `goal.editDialog` and `goal.delete` default to the open page's goal: ⌘K offers "Edit goal: <title>…" and "Delete goal:
  <title>" there; a sidebar row's menu reads "Edit goal…" and "Delete goal". `goal.create` takes the dialog's id.
- **§8 Size.** The shell loads the `goals` chunk itself when a goal opens (and at idle), with the page's lazy goal
  step; the goal commands' builders live in a lazy step. The shell grew past the planned +1.0 KB; ADR 0070 records the
  figures and the new limit.
- **§8 Card mark.** It also reads progress (the check-ins), not only `goal_id`, colour and target; it hides under a
  minimum card height and width.
- **§6.7 All-day header bars** show no goal mark; that is left for the owner to decide.
- **Copies keep the link.** A repeating step's done, won't-do or detached occurrence copy and a duplicate (⌥-drag copy
  included, every copied subtask too) carry the original's `goal_id`, so a repeating step's completions count on the
  goal page and show the card mark.
- **Export.** The data export (billing spec §5.4) holds `goals` and `goalCheckins`, the trash included (schema 1,
  additive), so an account without access keeps its goals exportable (ADR 0064).
