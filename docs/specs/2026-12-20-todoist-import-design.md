# Todoist import — moving a Todoist account in

The second reader of the import pipeline ([TickTick import](2026-11-22-ticktick-import-design.md) §5, §13;
[ADR 0037](../adr/0037-server-imports.md)). Asked for by the owner on 2026-12-20. Everything that spec decides holds
here too (a preview that writes nothing, one all-or-nothing import, a report that accounts for every row, "Undo
import"); this one says only what is different. **Status:** built on its branch on 2026-12-20 without a real Todoist
file to check against (§10). **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

A person who uses Todoist brings their projects, sections, tasks, sub-tasks, labels, priorities, dates and comments in
one step. Where Todoist's file does not say something, todopia says so instead of guessing: a date or a repeat it
cannot read stays on the task as text, and the report names it.

**Non-goals:** the Todoist API (§9), completed tasks (the files do not hold them), updating tasks imported before.

**Anti-goals:** a date that is silently wrong; a repeat that silently changed; duplicates from a second import.

## 2. The source

All pages read on 2026-12-20. No live account was looked at: what only a real file can settle is in §10.

| Way out | Who has it | What it holds |
|---|---|---|
| **Backup** ([help](https://www.todoist.com/help/account-and-billing/security/download-or-restore-backups-in-todoist-ywaJeQbN)): Settings → Backups → Download, web and desktop | Pro, Business | a ZIP, one CSV per active project |
| **Project CSV** ([help](https://www.todoist.com/help/account-and-billing/security/import-or-export-a-project-as-a-csv-file-in-todoist-YC8YvN)): the project → ⋯ → Import & export → Export to CSV | every plan | one project, the same CSV |
| **API v1** ([docs](https://developer.todoist.com/api/v1/)) | every plan | everything, with ids, next dates, colours and done tasks; needs a token, or an app registered at Todoist |

**The files come first [agent]**: they need nothing from Todoist. Both hold the same CSV, so one reader takes a backup
ZIP, one project CSV, or several CSVs at once. Several at once matters twice: the free plan has no backups, and a
browser that unpacks downloads leaves a folder of CSVs.

**What the CSV is.** A header, then one row per thing, its kind in `TYPE`: `meta` (the view, and the project's
description), `section`, `task`, `note` (a comment on what is above it); rows of only commas separate blocks. Todoist
keeps adding columns (9 in 2016, 20 to 23 in 2026), so columns are found by name. It holds **no** project name (only
the file's name has it), task id, creation time, parent project, colour, completed task, or next date of a repeat.

## 3. The mapping

| Todoist | todopia |
|---|---|
| `Inbox.csv`, `Inbox [id].csv` | the Inbox |
| a project (the file's name without ` [id]` and `.csv`) | a top-level list; a live list of the same name takes the tasks |
| a section | a list nested in the project's **[agent]**: the person's structure survives |
| a section of the Inbox | its tasks go to the Inbox, reported (`section_dropped`): the Inbox holds no lists |
| `INDENT` | subtasks: the parent is the nearest row above with a smaller indent, within the section |
| `CONTENT` | the title, as written (markdown included) |
| the `@labels` ending `CONTENT` | tags. An `@word` in the middle stays in the title and makes no tag **[agent]**: the file cannot tell it from text |
| a title starting `* ` (a task that cannot be completed) | a note; with a date it stays a task, so that the date lives (`uncompletable_task`) |
| `PRIORITY` `1` `2` `3` `4` | High, Medium, Low, None. In the CSV **1 is the highest** ("Type 1 to add p1 … highest priority"); in the API 4 is. An empty cell is None |
| `DATE`, `DATE_LANG`, `TIMEZONE` | §4 |
| `DURATION`, `DURATION_UNIT` | the length of a timed task (minutes); `day` is the span of an all-day one. A length that does not fit the date is reported (`duration_dropped`) |
| `DESCRIPTION` | the description |
| `DEADLINE` | a line in the description, reported (`deadline_kept`): todopia has no deadlines |
| `RESPONSIBLE` | a line in the description, reported (`assignee_kept`) |
| `note` rows | the description's end, under "Comments", each with its author and day; reported (`comments_kept`) |
| `[[file {…}]]` in a comment | "📎 name — left in Todoist", the name a link to the file; reported (`attachment_left`). Link previews become plain links |
| the description or a comment of a project or a section | a note "About ‹name›" in its list **[agent]**: lists have no description |

`AUTHOR` of a task, `ICON`, `IS_COLLAPSED` and `CALENDAR_*` have no place here and are ignored.

**Kept as text.** Whatever todopia has no field for goes into the description as a paragraph ("Todoist deadline:
2027-03-31"). The person finds it on the task itself, not only in a report they close.

## 4. Dates and repeats

`DATE` is what a person reads, not a machine's date: `Nov 26`, `26 окт 17:45`, `tomorrow`, `every friday at 4pm`, in the
language of `DATE_LANG`. The reader reads the **whole** text or none of it.

**The day of the file.** Short forms mean something only against the day the file was made: for a backup the stamp in
its name (`Todoist_backup_2026-09-19_2210_UTC.zip`), else the newest time inside the ZIP; for a CSV (and a ZIP with
neither) the file's own modification time, which the browser sends with it. The day is the one in the account's zone (the last `TIMEZONE` seen in the file, UTC without one).

| Text | Read as |
|---|---|
| `2026-11-15`, `2026-11-15T09:30:00`, `…Z` | that day or time |
| a day and a month by name, with a year, in any order | that day. Month names of Todoist's languages: English, German, French, Spanish, Portuguese, Italian, Dutch, Swedish, Danish, Norwegian, Finnish, Polish, Russian; `11月26日`, `11월 26일` |
| the same without a year | the year of the file's day, **only when** that lands within six months of it; reported (`date_assumed`) |
| `today`, `tomorrow`, `yesterday`, `in 4 days`, `4 days ago` | in a CSV, counted from the file's day; reported (`date_assumed`). In a backup's ZIP not read: backups write absolute dates, so such a word is an old one. (A backup unpacked into CSVs cannot be told from project exports: there it is read, and reported) |
| any of these with a time: `17:45`, `4pm`, `at 4:30 pm`, `@ 13:00` | timed, in `TIMEZONE` (the user's zone without one) |
| anything else | **no date**; the text stays in the description; reported (`date_kept`) |

**Why six months [agent].** It is not documented whether the file leaves the year out because it is the current one, or
prints what the person once typed. The readings differ only far from the file's day: `jan 5` in a file of 20 December
is last January by one and next January by the other. Where they disagree the date is not read.

**Repeats.** The file drops a repeat's start ("the task's date will be changed to *every year*") and never says when
it falls next. So a repeat is imported only **when its text alone names every date it falls on**:

| Text (English) | Rule |
|---|---|
| `every day`, `everyday`, `daily` | daily |
| `every weekday`, `every workday` | Monday to Friday |
| `every mon, fri`, `every monday and friday` | weekly on those days |
| `every 15`, `every 1st` (1 to 28) | monthly on the day |
| `every 3rd tuesday`, `every last friday` | monthly on that weekday |
| `every 14 jan` | yearly |

Each takes a time as above. The first date is the first one on or after the file's day, reported
(`repeat_start_assumed`): if the person had already done today's, they see it once more, rather than lose one.

Everything else (`every week`, `every month`, `every 2 weeks`, `every! 3 days`, an end date, another language) is
imported **without a date and without the repeat**, its text in the description, reported (`repeat_kept`; in another
language than English `date_kept`, since the reader cannot tell that it repeats). Days 29 to
31 are among them: what Todoist does in a short month is not documented. So is "every second monday", which may mean
every other one.

**Reminders.** Todoist's newest files have `REMINDER_*` columns that no page documents. A reminder is not imported and
is reported (`reminder_left`) until a real file shows its units (§10).

## 5. The report

Every `task` row is one created task, one skip or one already imported; `rows` counts them, and the "About" notes.

- **Skipped:** `malformed_row` (a wrong number of fields, a broken quote; a comment on such a row goes with it),
  `unknown_row` (a `TYPE` todopia does not know), `unreadable_file` (one file among several that is not Todoist's, or
  not UTF-8: its text would be garbled), `older_file` (of two files with one project id the newer is read).
- **Counted** (`dropped`): `empty_projects`, `empty_sections` (no list is made for them), `other_files` in the ZIP.
- A row whose parent could not be read goes to the top of its list (`parent_missing`), never under a wrong parent; the
  tasks of a section row that could not be read go to the project's own list. An open quote takes the lines after it
  along: the report names them.
- Lines are per file, so an issue carries its file: "Work, line 12: Pay rent (Nov 26 → 2026-11-26)".
- Unknown columns are named, as for TickTick.
- The screen says before the import that completed tasks are not in Todoist's files.

## 6. A second import

The files have neither ids nor creation times, so TickTick's watermark cannot work. A task is recognised **by what it
is**: its source key is a hash of the project's name, the parent's key, the title, and which one of several equal
tasks it is.

- A task whose key an earlier, not undone run of this source imported is left out and counted, **also when the person
  deleted it here since**: deleted stays deleted.
- A change of its date, priority, section, labels or description in Todoist does not make it new (and is not brought
  over, as for TickTick).
- A task **renamed** in Todoist, moved to another project, or in a renamed project comes as a new one. The preview
  shows it before anything is written, and the import can be undone **[agent]**: without ids there is no better answer.
- A new sub-task of a task imported before goes under it.
- **What cannot be told apart.** Tasks of one name in one place are only counted, so a new "Buy milk" made after the
  first was completed looks like the first and is left out, and with two "Trip"s the sub-tasks may go under the other
  one. The same holds for a second project of one name made later. The report therefore says what the count means:
  "with the name and place of one imported before". The API has ids and none of this (§9).

A browser names a second download `Work (1).csv`. Without an id in the name that is a project "Work (1)": the preview
shows it as a new list.

The key uses the project's name, not the id in a backup's file names, so a project first tried as a CSV is recognised
in a whole backup later.

**Undo** is TickTick's, unchanged.

## 7. What changes in the pipeline

- **`imports/todoist`** (new, pure): `Read([]model.File)` → a snapshot.
- **`imports/model`:** `SourceTodoistFile` (`todoist_file`); `File` (a name, a modification time, the bytes' reader);
  `Task.File`, `Container.File` and `Issue.File` (JSON `file`, absent for TickTick); the new codes.
- **`imports/plan`:** a row without a creation time is old when `State.Imported` has its key; a row with one is judged by
  the watermark as before (`State.Old`). Nothing else.
- **`imports/run`:** `PreviewFiles` / `ImportFiles` take several named files; `Preview` / `Import` are the same for one. A
  new query reads the imported keys, only for a source without creation times. No migration.
- **`api/importapi`:** `POST /api/import/todoist/preview` and `POST /api/import/todoist`, behind the same checks and the
  same hourly limits as TickTick's. Body: one or more parts `file`, each optionally preceded by a part `modified` (Unix
  milliseconds). `422 not_todoist` for anything that is not Todoist's.
- **Limits:** 20 MB uploaded; 100 MB unpacked, 1 000 files, 50 000 rows (`413 too_large`).
- **No ADR:** no foundation decision changes.

## 8. The client

Settings → Import starts with a choice, **TickTick | Todoist** (TickTick first, as today), each with its own steps:

1. Open todoist.com and sign in.
2. Settings → Backups → download the latest. On the free plan: open a project → ⋯ → Import & export → Export to CSV.
3. Choose the `.zip`, or all the `.csv` files at once.

(Redesigned 2026-12-20, owner: a tile with its logo for each app, one large drop zone, the steps as a path under
"Where to find it" with a button that opens the app, and the preview as one large number over a table.)

The preview, report and "Your imports" are the same; texts that name the app name the right one. `⌘K`: "Import from
TickTick or Todoist…".

## 9. Later: the API

"Connect Todoist" would bring what no file has: the next date of every repeat, real ids (an exact second import),
colours, parent projects, reminders, completed tasks. It needs an app registered at Todoist by the owner, and is one
more reader of the same snapshot.

## 10. What only a real file can settle

A backup and one project CSV from a real account, with one case of each:

1. **`DATE_TYPE` and `DATE_TIME`.** The API docs announce these columns; no file seen has them. If `DATE_TIME` holds a
   repeat's next date, `every week`, `every month` and `every 2 weeks` can all be imported. This matters most.
2. The `REMINDER_*` columns: values and units.
3. Whether a date without a year is this year's, or what was typed.
4. How a project CSV's file is named (with the id or not), and `/` or `[ ]` in a project's name.
5. Whether a sub-project says anywhere whose it is.
6. How a label with a space is written.
7. The name of the Inbox's file in an account that is not in English.

Until then each is either reported or, for 4, 5 and 7, seen in the preview (a list's name and place).

## 11. Testing

Test-first, as TickTick's §12, at 100 % statement coverage (`go-cover-imports`, `pnpm test:coverage`). All fixtures are
synthetic: built from the documented columns, no person's data.

- **Reader:** every row of §3 and §4; each header generation from 9 to 20 columns; ZIP, CSV, several CSVs; the limits;
  a fuzz test (no panic, every task row accounted for).
- **Planner:** a source without creation times: the same file twice plans nothing; a new sub-task under an old task.
- **Integration:** import, the same again, a newer file, a task deleted here that stays deleted, undo, and TickTick's
  and Todoist's runs not seeing each other.
- **API:** both routes, several files, `modified`, every error.
- **Web:** the choice, the steps, several files, the texts per app; e2e: a Todoist file through the real app.

## 12. Decisions made without the owner

The owner was away and asked for the work to be finished without their answers (2026-12-20). Each call takes the safest
reading for a person's data; all of them can be changed later.

| Decision | Instead of | Why |
|---|---|---|
| Files now, the API later (§2, §9) | an app registered at Todoist first | needs nothing from the owner or from Todoist |
| ZIP, one CSV or several at once (§2) | the ZIP only | the free plan has no backups |
| A section is a nested list; an Inbox section is dropped and reported (§3) | dropping all sections, as TickTick's columns | the structure is the person's |
| A task that cannot be completed is a note, with a date a task (§3) | always a note | a note would lose the date |
| What has no field stays in the description as text (§3) | only a line in the report | the person finds it on the task |
| Only labels at the end of a title become tags (§3) | every `@word` | a title is never cut in the middle |
| A date without a year only within six months of the file's day (§4) | always this year's | far from it the year would be a guess |
| Only repeats that name all their dates; the rest keep their text, without a date (§4) | starting them on the day of the file | a wrong rhythm is a silent change |
| Reminders are reported, not imported (§4) | reading `REMINDER_OFFSET` as minutes | its unit is not documented |
| Equal name and place means the same task (§6) | importing it again | no duplicates; the report says what the count means |
| What was deleted here does not come back (§6) | bringing it back | deleting was the person's choice |
| The newer of two files of one project (§5) | both | no duplicates |
| TickTick stays the first choice in Settings → Import (§8) | asking first | nothing changes for its people |
| The welcome tour and the README still name only TickTick | changing them here | the landing's session is changing the public words |

**Missing, and only the owner can give it:** a real backup and a real project CSV (§10), and later an app registered at
Todoist (§9). Nothing built here waits for either.
