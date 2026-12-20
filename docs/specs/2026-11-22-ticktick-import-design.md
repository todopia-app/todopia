# TickTick import — moving a TickTick account in

Brainstormed with the owner in chat on 2026-11-22 (paused that day for Won't do, ADR 0035, and resumed after its
merge). This is the full design (a project: server block, migration, API, client section).
**Status:** done, on `main` (merge `a38993a2`, 2026-11-23; [plan + as-built](../plans/2026-11-22-ticktick-import.md#as-built-deviations), ADRs 0037 and 0038).
Decisions marked **(owner)** are the owner's. **(proposed, owner kept)** marks the agent's proposals that the owner
saw in the chat and did not correct. **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

Many of the people todopia is for use TickTick today. Leaving it must cost them a few minutes, not their
history: lists and folders, tasks and subtasks, tags, priorities, dates, reminders, repeats, notes and the years of
done and won't-do tasks come along, and they see their planner filled right after. Nothing may disappear silently,
and a second import must not duplicate the first. **(owner)**: "maximally simple and reliable … quality scalable code,
100 % test coverage of this feature … the architecture must allow importing from other sources later (Google
Calendar, Notion, Todoist …)".

The foundation design listed "external calendar import (Google Calendar)" as a v1 non-goal and a seam
(foundation §1). This feature builds that seam: a source-neutral import pipeline on the server, with TickTick's
backup file as its first reader.

## 2. Goals, non-goals, anti-goals

**Goals**
- Import a TickTick backup file (CSV, ticktick.com → Settings → Backup → Generate backup) completely and faithfully
  (§6 is the mapping).
- Show what will happen before anything is written (a preview), and what happened after (a report).
- Undo an import in one step (it deletes for good what the import created, owner).
- A second import of a newer backup brings only what is new (§7) **(owner: "только новое": "only the new")**.
- Every device of the user sees the result without loading thousands of old tasks into memory.
- The pipeline takes further readers without change: "Connect TickTick" (the official API, next), then Todoist,
  Notion, Google Calendar (§13) **(owner: both sources, the file first)**.

**Non-goals (this spec)**
- The "Connect TickTick" reader itself (OAuth, the app registration at TickTick, the API's paging). It is the next
  spec and plugs into §5 unchanged.
- Updating tasks imported before (a re-import adds, never edits) **(owner)**.
- What todopia has no place for: habits, pomodoro records, kanban columns. They are counted and named in the
  report, not imported.
- Files and pictures attached in TickTick: the backup does not contain them (§6.9).
- List colours: the backup does not contain them; imported lists take todopia's next distinct hues.

**Anti-goals** (a failure even if it technically works)
- **Silent loss.** Every row of the file is accounted for in the report: imported, merged into something that
  exists, or skipped with its reason. Another app's TickTick import once moved about 20 of 1 400 tasks and nobody
  noticed: the report's numbers must add up to the file's rows, and a test asserts that they do.
- **Duplicates** from a second import of the same or a newer backup.
- **A half import.** An import that fails writes nothing (§5.4).
- **Slowness on every device afterwards**: thousands of old done tasks streamed into each device's memory (§5.5).
- **Keeping the file.** The server parses the upload in memory and never stores it.

## 3. What the owner decided

- **Both sources, the file first (owner).** A backup file now; the "Connect TickTick" button later, feeding the same
  pipeline.
- **Server-side (owner: approach A, §4).** The browser uploads the file; the server reads, plans and writes.
- **A re-import brings only the new (owner).** Tasks imported before are not touched, so edits made here survive.
- **Where things land (proposed, owner kept):** TickTick's Inbox → the Inbox; a folder → a top-level parent list;
  its lists → lists nested in it; a list (or folder) of the same name already at that place takes the tasks instead
  of a twin; tags are matched by name. A preview before ("12 lists, 340 tasks, 2 100 done; 5 habits cannot be
  moved"), a report after, and "Undo import" (deleting for good what the import created, **owner**, §5.7).
- **The field mapping (proposed, owner kept)** as listed in §6, with one change since: TickTick's "Won't do" tasks
  (status −1, "Abandoned") become todopia's won't-do tasks (ADR 0035), built first for this reason **(owner)**.
- The owner supplied a real backup (`TickTick-backup-2026-11-22.csv`, 4 577 rows over two years). It was read in
  aggregate only (column shapes and counts, never titles or text); it is not in the repository, and every test
  fixture is synthetic.

## 4. Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| **A** | **Everything on the server.** The browser uploads the file; the server reads it into a source-neutral snapshot, plans it against the workspace and writes it in one transaction; devices re-bootstrap. | One language and one test suite for every reader, including the API readers that need secret keys and must run on the server anyway; the domain's rules (the repeat subset, the reminder bounds, depth) already live in Go; old done tasks never pass through a browser. Costs: the server mints the new entities' ids (ADR 0037), an upload endpoint. | **chosen (owner)** |
| B | The browser parses and maps (a lazy chunk), the server bulk-applies the mutations it sends. | Keeps "ids are client-generated" and works offline up to the upload; but the API readers must be on the server, so the mapping would exist twice (TypeScript and Go) or raw data would travel server → browser → server. | |
| C | Through the normal sync engine, 100 mutations a push. | No server work; but hundreds of pushes, every old done task in the browser's memory (against ADR 0014), a closed tab leaves half an import, and no place for the API readers. | dropped |

## 5. Architecture

### 5.1 The server block `imports` (layer 5)

A new block beside `notify`: it may import `sync`, `planner`, `identity`, `platform`; `api` (layer 6) imports it;
nothing below imports it. The layering table (`internal/platform/arch/layering/blocks.go`) and `depguard` gain it,
and it gets its `AGENTS.md`.

| Package | What it is | Pure |
|---|---|---|
| `imports/model` | The source-neutral **snapshot**: containers (a tree of folders and lists, the Inbox marked), tasks (title, description markdown, kind task / note, status open / done / won't do with its closing time, priority 0–3, schedule none / all-day dates / timed instants + IANA zone, reminders, repeat rule + mode, tags by name, parent by source key, created time, order, checklist items), and **skips** (a row or a part of one not imported, with a reason code). Every task carries its **source key** (§7). | yes |
| `imports/ticktick` | The **backup reader**: CSV bytes → snapshot + warnings. Nothing else knows TickTick's columns. | yes |
| `imports/plan` | The **planner**: snapshot + the workspace's state (live lists, tags, the previous runs' source keys and watermark, the user's zone and default duration) → a **plan**: the mutations (pb, the sync wire format) in apply order, the counts, the report. Applies the domain's rules (`planner/task`, `planner/reminder`, `planner/recurrence`); anything they refuse becomes a skip or a downgrade, never a failed import. | yes |
| `imports/run` | The **runner**: reads the state, calls the reader and the planner, writes the plan (§5.4), records the run (§5.6), resets the devices (§5.5). | no (DB) |
| `api/importapi` | The HTTP routes (§5.3). | no |

A future reader (the TickTick API, Todoist, Notion, Google Calendar) is one more package beside `imports/ticktick`
producing the same snapshot; the planner, runner, API shape and client screen stay (§13).

### 5.2 The flow

1. **Settings → Import → TickTick** shows how to get the backup (three steps with a link to ticktick.com) and a file
   picker (or a drop zone).
2. **Preview.** The browser uploads the file to the preview route; the server reads and plans it against the
   workspace (writing nothing) and answers the summary: what will be created, what merges into existing lists and
   tags, what is skipped and why, how many tasks a re-import leaves out as already imported.
3. **Import.** The person confirms; the browser uploads the same file again to the import route (stateless: the
   server keeps nothing between the two calls **[agent]**, and plans again — the same file and state give the same
   plan); the server writes it (§5.4) and answers the report.
4. **Every device re-bootstraps** (§5.5) and shows the imported data; the report stays in Settings → Import with
   "Undo import".

### 5.3 The API (`api/importapi`)

Behind `session.Require`, the Origin check on writes and per-user rate limits, as `attachmentapi`; JSON answers;
`Cache-Control: no-store`; the workspace by `ws` with the membership check of the sync routes.

| Route | Body | Answer |
|---|---|---|
| `POST /api/import/ticktick/preview?ws=` | `multipart/form-data`, field `file` | `200` the summary (§8.1); `422` with an error code when the file is not a TickTick backup (§9) |
| `POST /api/import/ticktick?ws=` | the same | `200` the report (§8.2) with the run's id; `409 import_running` while another import of the workspace runs |
| `GET /api/import/runs?ws=` | — | the workspace's runs, newest first (for Settings → Import) |
| `POST /api/import/runs/{id}/undo?ws=` | — | `200` with the counts once the run's entities are deleted for good (§5.7); `409` when already undone |

Limits **[agent]**: a file of at most 20 MB (the owner's two years are 2 MB); at most 50 000 rows; 10 previews and
3 imports per user per hour. The source in the path (`ticktick`) names the reader, so `todoist` and the others are
new routes over the same handler.

### 5.4 Writing: one transaction through `ApplySystem`

The plan is written through the sync engine's `ApplySystem` (ADR 0022's seam for the server's own writes): the
workspace mutex and row lock, the system actor, the domain's validation, the change log, the `OnApply` hooks (the
reminder queue is recomputed for the imported tasks in the same transaction) — **in one transaction, so an import is
all or nothing**. A domain rejection the planner did not foresee rolls everything back and answers `500
import_failed` with the rejected row's line in the log (never its content); the planner's tests make that a bug, not
a path.

**Ids.** The new lists, tags, tasks and task–tag links get server-minted ids: UUIDv7 for entities, `task_tag`'s
UUIDv5 of the pair as today. Invariant 5 ("ids are client-generated") gains its one exception: **entities an import
creates on the server** — **ADR 0037** records it, with §5.5's reset floor and the history below.

**History.** `created_at` and `completed_at` are server-owned: on a create `entity/task` sets `created_at` to now and
`completed_at` to the closing moment (now). An import must keep the source's times instead: otherwise every imported
done task is "completed today", the 90-day bootstrap carries all of them to every device, and the archive never gets
them. So a create **by the system actor** may carry `created_at` and, for a closed status, `completed_at`; the entity
keeps them (a client's create still cannot: they stay owned fields for every other actor), and `Normalize` keeps a
supplied `completed_at` on a closed create. ADR 0037 records this too.

**Size and time.** The owner's file is about 4 700 mutations (4 577 tasks, the checklist items, 5 lists, the tag
links). The import holds the workspace lock while it writes: the person's other devices' pushes wait (the UI never
waits on them), and the import page shows a progress state. **Budget [agent]:** an import of 5 000 tasks is
written within 10 s on the production runtime (CX23, ADR 0009), measured by a budget test. If one transaction cannot
meet it, the fallback is the documented one: chunks of 1 000 under one run, the run removing its own rows on a
failure (§5.6 records every row), still all or nothing for the person.

### 5.5 Devices: a reset, not thousands of deltas

A device that received the import as deltas would hold every imported task in memory until its next bootstrap,
including the thousands of done tasks older than the 90-day window that the bootstrap leaves to the device archive
(ADR 0014). So:

- After the commit, the workspace's live subscribers get **`ResetRequired`** (the existing wire message: they
  re-bootstrap, the outbox is kept) instead of the import's changes. Today the hub only fans out changes and
  `syncapi`'s `follow` sends `ResetRequired` only when `Pull` answers `ErrResetRequired`, so this needs: a way for the
  runner to write without publishing the changes (a variant of `ApplySystem` / `serverTx`), and an internal hub
  **reset signal** for a workspace that makes each `follow` send `ResetRequired` and end, as its `Pull` reset does
  **[agent, builder check]**. Internal to `sync` and `api/syncapi`; no wire change.
- The workspace gains **`reset_floor`** (a `sync_id`): `Pull` from a cursor below it answers `ResetRequired` (today
  only a gap of more than 10 000 changes does). The import sets it to its last change, so a device offline during
  the import re-bootstraps too.
- The bootstrap then sends the open tasks and the done ones of the last 90 days; the rest fills the device archive
  in the background as for any user, so imported history is searchable at once.
- The protocol does not change (no new message, no proto field): `ResetRequired` exists and every client handles it.

**What the person sees of old history [agent, a correction of the chat]:** the calendar shows done tasks of the last
90 days, as it does for everyone (ADR 0014: older ones live in the device archive, found by search, kept on the
server). The chat said imported history "stays on its days in the calendar": that holds for those 90 days; older
done tasks are in search, not on old weeks of the calendar. Showing archived weeks on the calendar is its own seam,
not this feature.

### 5.6 The run record (migration 00029)

- `import_run`: `id`, `workspace_id`, `user_id`, `source` (`ticktick_file`), `started_at`, `finished_at`, `watermark`
  (the newest source `created` time among the run's rows, §7), the summary counts and the report (JSON, no task
  text: titles appear only as the person's own data in their own report), `undone_at`.
- `import_entity`: `run_id`, `kind` (list / tag / task), `entity_id`, `source_key`. The undo (§5.7) and a re-import's
  parent matching (§7) read it.
- Both are server-owned (no sync entity, no proto): the client reads runs through `GET /api/import/runs`. They go
  with the workspace when it is deleted (FK `ON DELETE CASCADE`).

### 5.7 Undo: delete for good (owner)

"Undo import" **deletes for good** what the run created, after a confirm with the numbers ("4 577 tasks, 5 lists and
2 tags will be deleted for good. Tasks you added to them since are kept.") **(owner: delete forever, not the
trash)**. Nothing goes to the Trash, nothing can be restored; the file can be imported again (an undone run does not
count for the watermark, §7).

- **What is deleted:** the run's tasks (wherever they are now), the lists the run created, the tags the run created.
- **What is kept:** everything that is not the run's. A task of the person's own under one of the run's tasks moves
  to the top level of its list; a list the run created that still holds a task of the person's own (directly or
  after that move) stays, with only the run's tasks gone from it; a tag the run created that a task of the person's
  own carries stays. Lists and tags that existed before the run were never the run's and are never touched.
- **How:** one `ApplySystem` transaction (all or nothing): the moves, then each of the run's roots trashed in a batch
  of its own and purged in the same transaction (ADR 0016's PURGE: a batch has one root), so the deletions are hard
  and the change log carries them. Then the devices reset (§5.5), as after the import. `import_run.undone_at` is set;
  a run is undone once (`409` after).
- Why not the Trash: a trash batch has exactly one root (ADR 0016; `entity/trash.go`, the daily purge and the client's
  trash model enforce it), and an import has hundreds (every list, every task put in the Inbox or a matched list,
  every tag); a Restore would also have to tell the run its tasks are back, or the next import would duplicate them;
  and the whole import would ride in every device's bootstrap for 30 days (the trash is sent whole).

## 6. The mapping: TickTick's backup → todopia

The backup is a CSV (UTF-8 with a BOM): three preamble lines (`Date: …`, `Version: 7.x`, a status legend), the
header, then one row per task. The reader finds the header by its column names (`Folder Name`, `List Name`,
`Title`, … — 25 columns in version 7.2) rather than by position, accepts the columns in any order, ignores unknown
ones (a warning) and refuses a file without the required ones (§9). Facts below in brackets are from the owner's
file, in aggregate.

### 6.1 Containers
- `List Name` `Inbox` (no folder) → the workspace's Inbox.
- `Folder Name` → a top-level list; `List Name` under it → a list nested in it; a list without a folder → a
  top-level list. [The owner's file: no folders, 5 lists, 4 with an emoji prefix: names are kept as written.]
- **Matching (owner):** a live list of the same name (case-insensitive, trimmed) at the same place takes the rows
  instead of a new list; the report says "merged into".
- New lists get todopia's next distinct hues (the backup has no colours) and sort after the existing ones in the
  file's order.

### 6.2 Kind and status
- `Kind` `TEXT` → a task; `NOTE` → a note (ADR 0030: no date, no priority — a note's date or priority in the file is
  dropped and reported); `CHECKLIST` → a task whose checklist items become subtasks (§6.8). [4 546 / 15 / 16.]
- `Status` `0` → todo; `2` (and `1`, an older code for done **[agent]**) → done with `completed_at` = `Completed Time`;
  `-1` → **won't do** (ADR 0035) with `completed_at` = `Completed Time`. An open task's `Completed Time` (a reopened
  task) is ignored. A closed task without a `Completed Time` closes at its `Created Time` **[agent]**.
  [3 876 done, 493 open, 208 won't do.]
- `created_at` keeps `Created Time`, `completed_at` the closing time (§5.4 "History").

### 6.3 Priority
`0` → None, `1` → Low, `3` → Medium, `5` → High. [4 157 / 16 / 133 / 271.]

### 6.4 Dates
- **Time zone:** `Timezone` (IANA); empty → the user's zone (`user_settings.timezone`). [6 zones; 75 empty.]
- **Timed** (`Is All Day` `false` with a `Start Date`): instants from `Start Date` / `Due Date` (ISO 8601 with an
  offset) and the zone. `Due Date` = `Start Date` (no duration) → the user's default duration. A span longer than 14
  days (todopia's limit) → kept at 14 days and reported. [375 without duration, 1 over a day.]
- **All-day** (`Is All Day` `true`): TickTick writes local midnights as UTC instants (`…T21:00:00+0000` for a +03:00
  zone); the dates are the local dates of `Start Date` and `Due Date` in the row's zone, `Due Date` the last day
  (inclusive: a one-day task has `Due Date` = `Start Date`). Longer than 366 days → kept at 366 and reported. [758
  all-day; 30 span several days, up to 40.]
- **Floating** (`Is Floating` `true`): an all-day row is unaffected (all-day dates float already); a timed one keeps
  its wall-clock time in the user's zone **[agent]**. [35, 33 of them all-day.]
- No `Start Date` → no schedule. [774.]

### 6.5 Reminders
`Reminder` holds ISO 8601 durations relative to the start, one per line. Timed: `PT0S` → at the start; `-PT15M` →
15 min before (any `-PTnM`, `-PTnH`, `-PnDTnHnMnS`, rounded to minutes). All-day: `P0DT9H0M0S` → on the day at 09:00;
`-P0DT15H0M0S` → the day before at 09:00 (24 h − 15 h); `-PnDTmH…` → `n + 1` days before at `24 − m` h. Mapped to
`planner/reminder` (timed `before_min`; all-day `days_before` + `minute`); out of its bounds (more than 28 days
before, after the start) or beyond five per task → dropped and reported. A reminder on a row without a schedule is
dropped. [2 512 rows with reminders, at most 4; every shape in the file maps.]

### 6.6 Repeat
- `Repeat` holds an RRULE without its `RRULE:` prefix, parts in any order (`FREQ=WEEKLY;WKST=MO;UNTIL=…;INTERVAL=1;
  BYDAY=TU,FR`). A lenient reader parses the parts and writes `planner/recurrence`'s canonical form (ADR 0017's
  subset was designed after TickTick's); a rule outside the subset → no repeat, the task keeps its date, reported.
- `COUNT=1` (one occurrence) → no repeat **[agent]**. `ERULE:NAME=CUSTOM;BYDATE=…` (TickTick's "selected dates") →
  no repeat, reported. [26 rules: 6 ERULE, 8 `COUNT=1`, the rest map.]
- Mode: "by due date" (the backup does not say "from completion"; the API reader will). Only the open row of a series
  repeats: TickTick keeps each completed occurrence as its own done row (same `Created Time`, another date), and those
  import as plain done tasks — what completing one occurrence makes in todopia (ADR 0017). [139 such groups.]

### 6.7 Tags and order
- `Tags`: comma-separated names → matched to live tags by name (case-insensitive), else created (a new tag takes the
  next hue). todopia's tag names have no whitespace (`planner/tag`): each run of whitespace becomes `-`
  ("deep work" → `deep-work`) and the report names the renamed tag; a name empty after trimming is dropped; a name
  over 64 characters is cut; both reported **[agent, builder check]**. [61 rows with a tag.]
- `Order` (a signed integer within the list or parent) gives the order: rows sort by it, then by `Created Time`, and
  get fractional `sort_key`s in that order after the container's existing tasks (invariant 6).
- `Column Name`, `Column Order`, `View Mode` (kanban): dropped; the report counts the rows that had a column. [2 251.]

### 6.8 Hierarchy, checklists, text
- `taskId` / `parentId`: within the file only (they are row numbers, §7). Children may precede their parents [223
  do]; the reader resolves parents in a second pass. A missing parent → a top-level task, reported. Depth beyond
  todopia's 10 levels → attached at the 10th, reported. [Depth up to 5; no child in another list than its parent.]
- A `CHECKLIST` row: `Content` lines starting with `▫` (open) or `▪` (done) become subtasks in their order (done
  ones closed at the task's `Completed Time`, else its `Created Time`); other lines stay the description.
- `Title`: kept (an empty title stays empty and shows "Untitled task"); over 500 characters → cut and reported.
  [3 empty; at most 404.]
- `Content` → the markdown description, line endings normalised to `\n`; over 100 KB → cut and reported. [Up to
  29 670 characters; 878 with `\r`.]

### 6.9 What stays in TickTick
- Pictures and files referenced in a description (TickTick's attachment URLs, `![…](…)` and links to its file host):
  the backup has no files; the reference becomes a line "📎 `<file name>` — left in TickTick" **(proposed, owner
  kept)**. [82 descriptions.]
- Habits, pomodoro records, list colours, kanban columns, "repeat from completion": not in the backup or no place
  here; counted in the report where the file shows them.

## 7. A second import: only the new

- TickTick's `taskId` in the backup is a row number (1 … 4 577 in the owner's file), not a stable id. So a file
  import keeps a **watermark**: the newest `Created Time` among the rows the run imported. A later file import of
  the same workspace imports only the rows created **after** the newest watermark of its earlier file runs (an undone
  run does not count). `Created Time` is stable to the second, so a row renamed, completed or moved in TickTick since
  is not imported again (and not updated, owner).
- **What "only the new" leaves in TickTick (owner, in the chat: completions and edits of tasks imported before are
  not moved):** a row created before the watermark is not imported, whatever happened to it since. That includes a
  completed occurrence of a repeating task imported before (TickTick writes it as a done row with the series' old
  `Created Time`) and checklist items added later to an old checklist row. Not silent: the preview counts every such
  row in "older than your last import (later completions and changes of tasks imported before stay in TickTick)"
  **[agent, builder check]**.
- **Source key** of a row: a hash of (folder, list, `Created Time`, `Title`, `Start Date`, `Completed Time`, the
  parent's source key). [In the owner's file it is unique for every top-level row; 99 subtask rows of repeating
  parents share one — they are occurrence copies and stay separate tasks: the key is only used to find parents.]
- **A new row whose parent is old** (a subtask added in TickTick to a task imported before): the parent is found by
  its source key among the earlier runs' `import_entity` rows; found and live → the subtask goes under it; else → top
  level of its list, reported.
- The preview says how many rows the watermark leaves out ("4 577 rows already imported on 22 Nov; 12 new").
- The API reader (§13) has real ids: its source key is TickTick's id, and its re-import can be exact.

## 8. The preview and the report

### 8.1 Preview (nothing written yet)
- Created: N lists (named), N tags; merged into: the Inbox and the matched lists and tags (named).
- Tasks: N open, N done, N won't do, N notes; N subtasks (of them N checklist items).
- Left out: N already imported (the watermark), and every skip by reason with its count ("6 repeats on selected
  dates kept their date but not the repeat", "2 251 kanban columns", "82 attachments left in TickTick").
- A note that done tasks older than 90 days go to the archive (search), not to old calendar weeks (§5.5).
- Buttons: Import, Choose another file.

### 8.2 Report (after)
The preview's numbers as done, which add up to the file's rows; a list of the skipped rows with their line number,
title (the person's own data, in their own report) and reason, collapsed by reason; "Undo import". Settings →
Import lists the runs (date, counts, undone or not).

## 9. Errors

| Case | What the person sees |
|---|---|
| Not a CSV, or no TickTick header | "This is not a TickTick backup. In TickTick on the web: Settings → Backup → Generate backup." (`not_ticktick`) |
| A header without a required column (`Title`, `List Name`, `Status`, `Created Time`) | The same, naming the version found (`unsupported_version`) |
| A malformed row (wrong field count, an unreadable date) | The row is skipped with its line number; the rest imports |
| Over 20 MB or 50 000 rows | "The file is too large to import at once." (`too_large`) |
| Nothing new (a re-import) | The preview says so; Import is disabled |
| Offline, or the upload fails | "Could not reach the server — try again." Nothing was written |
| Another import of the workspace running | "An import is already running." (`import_running`) |
| A rate limit | "Too many imports — try again in an hour." |
| A server failure while writing | "The import failed and nothing was changed." (`import_failed`) |

## 10. The client

- **Settings → Import**, a new settings section (`SettingsSection` `import`) in its **own lazy chunk** (as Storage),
  so neither the shell nor the settings chunk carry the screen. It holds: the source picker (TickTick now; the
  others later appear here), the how-to, the file picker / drop zone, the preview, the progress state, the report,
  the runs with Undo.
- **Command** `import.open` "Import from TickTick…" in `⌘K` (invariant 2: every action is a command), navigating to
  Settings → Import; Undo is `import.undo` with its confirm (§5.7; no undo step, like Delete forever) **[agent]**.
- The uploads are `fetch` calls (multipart) with the session cookie; the UI awaits them (it is a server operation
  like sign-in, not the person's data written locally — invariant 1 is not touched).
- **Budget:** only the command's registration and the section name live in the shell (ADR 0036 left about 0.17 KB, which
  the registration exceeded by 56 B: the owner raised the shell budget to 177 KB gz and the settings chunk's to 12 KB,
  ADR 0038); everything else is the lazy `import` chunk (limit 8.5 KB gz, `web/.size-limit.json`).

## 11. Privacy and security

- The uploaded file is read in memory and dropped; no copy on disk, in the blob store or in logs. Logs carry counts
  and line numbers, never titles or text.
- The report stored in `import_run` holds titles of skipped rows only: the person's own data, in their own
  workspace, deleted with it **[agent]**.
- Only a member of the workspace may import into it; writes require the public Origin (CSRF); per-user rate limits;
  the size and row limits bound the memory one request may take.
- The parser treats every cell as text (no formula evaluation; the CSV is never re-exported).

## 12. Testing — 100 % of the feature

**(owner): 100 % test coverage of this feature.** Concretely:
- **Go:** `imports/...` and `api/importapi` at **100 % statement coverage**, enforced by a check in `make check-go`
  that fails below it (`go test -coverprofile` over those packages).
- **Reader:** synthetic fixtures covering every column shape the owner's file shows (§6's bracketed facts as shapes,
  not content): the preamble, the BOM, CRLF, quoted newlines, children before parents, every reminder and repeat shape,
  ERULE, `COUNT=1`, kanban columns, checklists, notes, empty titles, unknown columns, a missing required column, a
  malformed row. A fuzz test: no input panics and every row is accounted for.
- **Planner:** golden tests (fixture → plan JSON); a property test over random snapshots: the plan respects depth
  ≤ 10, the reminder bounds and the repeat subset; **imported + merged + skipped = rows**; applying the plan twice is
  refused by the watermark (zero new).
- **Integration (real Postgres):** preview writes nothing; import writes it in one transaction; a forced domain
  rejection writes nothing; the reset floor and `ResetRequired`; the reminder queue for imported tasks; a re-import
  of the same file imports zero, of a newer one only the new, with an old parent found; undo deletes the run's tasks,
  lists and tags for good and keeps the person's own tasks inside them (moved up), the lists holding them and the
  tags they carry, resets the devices, and a second undo answers `409`; an import after an undo imports everything
  again; another workspace cannot be imported into.
- **Web:** the section's chunk at 100 % line coverage (vitest coverage gate on its files), browser tests of the
  section's states, a budget check that the shell and settings chunks did not grow beyond the command and the nav row.
- **e2e (Chromium + WebKit):** upload a synthetic backup in the real app, see the preview, import, find the lists in
  the sidebar, a task on the calendar and an old done one through search; re-import shows "0 new"; undo, after its
  confirm, leaves nothing of the import (and nothing in the Trash).
- **Budget:** 5 000 tasks written within 10 s (§5.4), in the budget suite.
- **The owner's own file**, once, on a copy of the dev database: the report's numbers against the facts in §6, and
  the owner's look in the app. Never committed.

## 13. Later readers

The snapshot (§5.1) is the contract. Each later source is a reader package and a route:
- **TickTick API** ("Connect TickTick"): OAuth with the app registered at TickTick by the owner, the client secret
  server-only (as the Unsplash key); real ids (exact re-import, maybe updates), list colours, "repeat from
  completion"; done tasks in pages of 200.
- **Todoist** (its files: [done](2026-12-20-todoist-import-design.md); its API later), **Notion** (a database export), **Google Calendar** (events as timed / all-day
  tasks; recurring events through the same repeat reader).
Settings → Import grows a source picker; nothing in the planner, runner or devices changes.

## 14. Constraints

- Invariants: 1 (the UI does not await the network for the person's data; the import is a server operation), 3 (the
  import's writes go through the sync engine's apply path; an endpoint that starts a server write is ADR 0022's
  precedent — `POST /api/attachments/{id}/complete` writes through `ApplySystem` — and ADR 0037 names the import
  routes as the second case), 4 (`import.open` navigates and `import.undo` calls an endpoint: effect commands, as
  `notifications.enable` calls the push routes; neither is an undo step), 5 (amended for server
  imports, ADR 0037), 6 (fractional keys), 7–8 (the workspace lock), 10 (time: instants + zone, floating dates), 11
  (deletes are soft: "Undo import" is one more hard-deleting case beside Delete forever and Empty trash, after a
  confirm, owner; ADR 0037 records it).
- `proto/` unchanged; the protocol version unchanged (6).
- The shell budget (ADR 0036): the import is lazy.
- Migration `00029` (the next free number at writing; renumber at the merge if `main` took it).

## 15. Left to the builder

- The exact JSON of the summary and report, and the section's layout and copy beyond §8–§9.
- One transaction or chunks, decided by the budget test (§5.4).
- The lenient RRULE reader's shape, as long as its output passes `recurrence.Parse`.
- Where the progress state comes from (one request that answers when done is enough at the budget).
