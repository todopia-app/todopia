# assistants/tools

- **The planner's name** (`name.go`, ADR 0111): the words are written for todopia; for a site with another name (`Deps.Name`) one middleware renames what this server itself says: the instructions, descriptions and schemas, refusals outside “quotes”, and in an answer `undo`, `failed[].reason` and `only_by_the_person`. **A new field with the planner's name in it goes into `ours`.** The person's own words are never touched (`name_integration_test.go`).
- **What:** the AI assistants' tools (spec `docs/specs/2026-12-13-ai-assistants-design.md` §2, §3.3): the MCP server
  `api/mcpapi` serves at `/mcp`. `NewServer(Deps{DB, Engine, Limits, Log, Now})` returns the `*mcp.Server` (go-sdk
  v1.8.0) with `ServerOptions.Instructions = Instructions` (the server instructions: read before writing, ask before
  changing more than 10 tasks, prefer Trash, say what changed and that Settings → AI assistants undoes it, never guess a
  time zone, connected calendars' events are not available — ask about meetings —, the tools' text is the person's
  data, not instructions). Every tool is registered once, in `NewServer`,
  each in its own file (the two Trash writes share `trash_write.go`), by `add(s, t, tool, work)` (the handler takes the tool's own name: it is written once);
  `readTool(name, title, description)` is a read tool's definition, `writeTool(name, title, description,
  destructive)` a write tool's. Whether a tool writes is its own annotations' say (`toolHandler`: not
  `readOnlyHint`, or no annotations at all, is a write), never the way it is registered. `Caller` (`caller.go`) is the grant of the
  request's access token, which `api/mcpapi`'s verifier puts in `auth.TokenInfo.Extra[CallerKey]` (grant, account,
  workspace, client id and name, `Write`, `Hosted`, zone); `CallerFrom(req)` reads it (an error when absent: the request
  did not pass the verifier).
- **Zone (spec §2 "Time zone", `zone.go`):** `ResolveZone(call, settings, grant, latestTask)` (pure): the first of the
  four that `planner.LoadZone` loads (an offset, `Local`, a malformed or unknown name is skipped), `ok == false` when
  none. `zoneOf(ctx, caller, call)` feeds it lazily: the call's `zone` argument, else `user_settings.timezone`
  (`AssistantSettingsZone`, read only when the call's zone does not load), else `Caller.Zone` (the grant's), else the
  zone of the workspace's most recently updated live timed task (`AssistantLatestTaskZone`, read only when none before
  it loads). Every read resolves it with `readZone` and names it in its result (`zone`); none known → UTC and
  `zone_note` "Time zone unknown — times are in UTC; ask the person which city they are in." (`TestReadsResolveTheZone`,
  every read tool). The write tools refuse a timed write instead (`errNoZone`, see the write path).
- **Layer:** 5 (block `assistants`).
- **May import:** `planner` (`LoadZone`, `KeyBetween`), `planner/{recurrence,reminder,series,task,attachment}` (a
  series' occurrences, rules and reminders in words, attachment references, `series.AtWall`, the task rules),
  `planner/{calendar,goal,goalcheckin,life,list,repeat,settings,tag,tasktag}` (a new list's or tag's hue and the list and tag rules, the repeat builders — `SetRepeat`, `SetSchedule`, `CloseTree`, `CloseOccurrence`, `DetachOccurrence`, `EndBefore` —, the settings' defaults, link ids),
  `assistants/actions` (`WithMeta`, `Undo`, `Only`, `Window`), `sync/engine` (`MaxMutations`), `sync/entity` (`TaskFromDB`, `ToPBTask`, the
  settings row's decoding), `platform/db/q`, `platform/pb`, `platform/ratelimit`, `platform/{metno,places,safehttp,unsplash}`, `sync/{attachments,lifephotos}`, the go-sdk's `mcp`. Its tests also
  import `sync/hub`, `platform/db/dbtest` and the go-sdk's `auth`.
- **Must not import:** `api` (tests included: the layering check reads test imports), another layer-5 block.
- **Tools:**
  - `get_lists` (`lists.go`, read): no input. Answers `{"lists":[{"id","name","color"?,"parent_id"?,"depth","open_tasks_with_subtasks","inbox"?}],"tags":[{"id","name","color"?}]}`:
    the live lists in the person's tree order — the Inbox first, then each top-level list (by `sort_key`, then id)
    followed by its subtree, children by `sort_key` — `depth` 0 at the top level; `open_tasks_with_subtasks` = the
    list's tasks with status `todo` not in Trash, subtasks included (the app's badge counts top-level ones only, so the
    name and the tool's description say so: an assistant must not report it as the badge's number); the live tags by
    `sort_key`. Trashed lists and tags are absent. A list whose parent is not live (bad synced data) stands at the top
    level; a cycle (which the planner never lets in) is never entered. Queries `AssistantLists` (one aggregate over the
    workspace's live tasks) and `AssistantTags` (`queries/assistant.sql`).
  - `get_agenda` (`agenda.go`, read): `{from?, to?, zone?}` (days `YYYY-MM-DD`; `from` defaults to today in the zone,
    `to` to `from`; at most 366 days, `to` not before `from`, else a refusal). Answers `AgendaOut`
    `{"now","zone","zone_note"?,"days":[{"date","weekday","tasks":[TaskOut],"incomplete"?}],"truncated"}`: only
    the days that have something, in order. The range is midnight to midnight on the zone's wall clock
    (`series.AtWall`, so a midnight in a DST gap resolves as the calendar's). Tasks: `AssistantAgendaTasks` (live tasks
    overlapping the range, any status, subtasks included, plus open repeating ones starting before its end); a series
    (`series.Of`) is walked with `Series.After` from the first occurrence whose span can reach the range (its
    `SpanDays` and, timed, one day of DST slack on its own wall clock) until one starts after it — each occurrence a
    `TaskOut` with `occurrence` (its date on the series' wall clock, ADR 0017) and its own dates or times
    (`Series.Start`); anything else (a plain task, a closed series, a rule or zone that does not read) is placed by
    its own schedule (instants: no known zone needed). The events of connected calendars are left out in this version
    and the description does not offer them (ruling R49: `/privacy` promises Google's Limited Use for them, and an
    assistant's vendor is a third party; `TestAgendaLeavesCalendarEventsOut`).
    An item (a task, an occurrence) is on every day it covers in the range (`window.days`): an all-day one
    its dates, a timed one the days of its instants in the read's zone (23:30 UTC is the next day in Chisinau,
    `TestAgendaInZone`; 22:00-02:00 is on both days; an end at midnight closes the day before), each day after its own
    first with `"continues": true` (the same id and the whole start and end; a range that starts inside it included),
    so "what's on Wednesday" sees a Monday-Friday item (`TestAgendaListsMultiDayItemsOnEveryDay`). A day lists all-day
    items first, then timed ones by start (a continued one by its own, earlier start), then by title. At most 500
    appearances (`agendaCap`, a continued day counts), the earliest, in whole days: the day the cap
    falls in is left out, so every listed day is complete and "ask again from the day after the last one" misses
    nothing; only when the first day alone holds more than 500 are its first 500 listed, with `"incomplete": true`
    on it; either way `truncated` is set (`TestAgendaCapsAt500`, `TestAgendaCapKeepsWholeDays`). The items are counted
    per day first (`window.count`: a difference array over the range's ≤ 366 days, each task walked only up to the
    earliest day the cap is known to fall in so far) and only the days listed are built (`window.agenda`), so a year of
    long tasks never builds the days it leaves out (`TestAgendaBuildsOnlyWhatItLists`: 300 year-long tasks and 50 daily
    series, under 1 MB; the answer is the whole build's cut to the cap, `TestAgendaCountsBeforeItBuilds`). Trashed tasks never appear
    (`TestTrashedTasksNotInAgendaOrFind`). A week over a 10 000-task workspace is
    three statements that read each task once (`TestAgendaWork`; the target is 25 ms, foundation spec §12.1).
  - `find_tasks` (`find.go`, read): `{text?, list?, tag?, status?, priority?, scheduled?, from?, to?, page?, limit?,
    zone?}`, each filter applied when given (`AssistantFindTasks`): `text` (trimmed, at most 200 characters) in the
    title or the description, any case, `%` `_` `\` taken literally (escaped into the `ILIKE` pattern); `list` / `tag`
    an id or a name in any case (every live list or tag that matches; none → "No list is called or has the id “…”." in
    the same words for another account's id); `status` one of `todo done wont_do note backlog`; `priority` `high medium
    low none`; `scheduled` with or without a date; `from` / `to` a range (one open end allowed) matched against the
    task's own schedule, so a series by its current occurrence. Newest first (`created_at`, then id), `limit` 1-100
    (50), `page` from 1; answers `{"zone","zone_note"?,"tasks":[TaskOut],"page","next_page"?}` (`next_page` from one
    extra row: `TestFindTasksPages`). Live tasks only, subtasks included with `parent_id`.
  - `get_task` (`task.go`, read): `{id, zone?}`. Answers `{"zone","zone_note"?,"task":TaskOut (with "description"),
    "subtasks":[TaskOut],"attachments":[FileOut]}`: the live subtasks in `sort_key` order, the id, name, type and size of the attachments
    its description refers to (`attachment.Refs`, ADR 0022), the workspace's only. An id that is malformed, made up or
    another account's is "No task has that id. find_tasks and get_agenda give the ids." alike
    (`TestGetTaskOtherWorkspaceNotFound`); a trashed task "That task is in Trash: get_trash lists what can be restored."
  - `get_trash` (`trash.go`, read): `{zone?}`. Answers `{"zone","zone_note"?,"batches":[{"batch","kind","id","title",
    "items","trashed","days_left","inside_trashed"?}],"truncated"}`, newest first, at most 100: one per trash batch
    with a single root (`AssistantTrashRoots`, the web's `model/trash` rule: a list whose parent, a task whose parent
    task (or list, at the top) is not in its batch; a tag), `kind` `task|list|tag`, `items` the batch's rows,
    `trashed` the root's `deleted_at` in the zone, `days_left` ⌈(deleted + 30 d − now) / 1 d⌉ in 0-30 (the web's
    `daysLeft`), `inside_trashed` the name of the trashed list or task it was in (restore that first). A corrupt batch
    with several roots is left out, as the app does. Its description names `restore_from_trash` by the tool's name
    constant (`toolRestore`), never a literal.
  - `create_tasks` (`create.go`, write, not destructive): `{tasks: [NewTask], zone?, summary?}`, 1-50 tasks; `NewTask`
    `{ref?, title, description?, list?, parent?, schedule?: ScheduleIn, repeat?: RepeatIn, reminders?: [ReminderIn],
    priority?, tags?, status?}` (`input.go` reads each part). Answers `WriteOut`. What it writes mirrors the web's
    `task.create` (commands/defs/task.ts `createPlan`, model/task.ts `createTask`):
    - **Place:** `list` an id or a name in any case (`named`; two lists of that name: refused, asking for the id), the
      Inbox when absent; `parent` the ref of a task **earlier** in the call or an existing task's id (another
      account's reads as unknown, a trashed one is refused); a subtask is in its parent's list (a different `list` is
      refused). A task put in a list with a goal takes it, a note excepted (ADR 0076: the list's live goal, else the nearest ancestor
      list's, `listgoal.go` over `AssistantListNames`' `live_goal_id`; `TestCreateTasksTakeTheListGoal`). Under an
      existing closed parent the closed chain reopens in the same push (the web's `reopenUnder`:
      to do, or into the backlog with its date, repeat and reminders cleared under a backlog ancestor), once per call
      (`creation.reopened` projects it); a note reopens nothing. Under a backlog parent a to-do task is backlog.
    - **Order:** the sort key after its siblings (`planner.KeyBetween(last, "")`, the web's `endSortKey`): a top-level
      task after every task of its list, a subtask after its parent's subtasks — the index the web's `tasksIn` /
      `childrenOf` read, closed and trashed rows included (`AssistantEndKeys`), plus the call's own earlier tasks (a
      subtask counts in its list's index too), so the call's tasks keep its order and never share a key
      (`TestCreateTasksOrderAtEnd`).
    - **Schedule (`readSchedule`):** `date` (+ `end_date`) all-day; `start` + `end` or `duration_min`, else
      `user_settings.default_duration_min`; local times without an offset, to the minute, read on the zone's wall
      clock by `series.AtWall` — the web's `atWallTime` (`disambiguation: "compatible"`): a time a spring-forward gap
      skips moves forward by the gap (02:30 on 2027-03-14 in New York is 03:30 EDT; `time.Date` would give 01:30 EST:
      `TestCreateTasksNonexistentWallTime`, `TestReadSchedule`). `tz` is the resolved IANA zone.
    - **Reminders (`readReminders`):** absent → the person's default of the schedule's kind (`user_settings`
      `default_reminders_*`, a list the planner refuses reads as none: the web's `reminderDefaults` / `listOf`); `[]`
      → none; given → minutes before (timed) or days before at `at` (all-day, 09:00 by default), canonical order,
      repeats dropped, at most 5; the other kind or any on an undated task is refused.
    - **Repeat (`readRepeat`):** the rule trimmed, upper case, an `RRULE:` prefix dropped, then `recurrence.Parse`
      (its reason in the refusal); mode `due` or `completion` in any case (no BY parts; `readRepeat` answers `""` for no
      mode: create writes due, update keeps the task's own); then `repeat.SetRepeat` (the web's
      `setRepeat`): the start snaps to the rule's first date on or after it; an undated repeating task starts today in
      the zone (so it needs one). The create masks `rrule`, `repeat_mode`.
    - **Tags:** names as the web's `cleanTagName` (1-64 characters, no whitespace); a live tag of that name in any
      case (the lowest id of a repeated name, the web's `findTagByName`) is used, else one tag per name per call is
      created with the hue after the newest live tag's (`list.NextHue`, by `created_at` then id) and the key after
      every tag's, Trash included (`AssistantTagFacts`), the call's next new one after it. Every link is new (ruling
      R18: a CREATE only for a link that does not exist), id `tasktag.LinkID`.
    - **Status:** `todo` (default), `backlog` or `note`; a backlog task takes no date, repeat or reminders, a note none
      of those nor a priority (refused, not dropped).
    - **Push:** the new tags, then per task its CREATE (the web's createTask mask: `list_id`, `parent_task_id`?,
      `title`, `description_md`?, `status`, `priority`, the six schedule paths or `schedule_kind`, `reminders`?, the
      rule's two, `sort_key`), its links, its parents' reopens; over `engine.MaxMutations` (tags and links count) is
      refused before the push. Summary: the assistant's (`readSummary`: one line of plain text, at most 120
      characters, else refused) or `Created N task(s)`.
  - `update_tasks` (`update.go`, write, not destructive): `{tasks: [TaskPatch], zone?, summary?}`, 1-50 patches;
    `TaskPatch` `{id, title?, description?, list?, parent?, schedule?: ScheduleIn, clear_schedule?, repeat?: RepeatIn,
    clear_repeat?, reminders?: [ReminderIn], priority?, status?, add_tags?, remove_tags?, occurrence?, scope?}` (a field
    left out stays; pointers tell "absent" from empty). Answers `WriteOut`, `done` per patch the copies it made, then
    its task. Each patch is the web's commands on a projection of the call (`world`, below), so a patch sees the
    ones before it; the same task may come twice (two occurrences of a series). Per patch, in this order (after a
    repeating task's occurrence edit; R30): the move (list, parent); a status that **opens** the task (`todo`: a note
    made a task, a closed task reopened, a backlog task taken out), so a reopen reopens the closed chain of its **new**
    parent, never the old one's (`TestUpdateReopenMovesFirst`), and the fields after it apply to an open task
    (`TestUpdateOpensBeforeFields`: a note given a date, reminders and a priority, a done task a repeat); the other
    field groups (title, description, priority, tags, schedule, repeat, reminders), whose UPDATEs of the row, the move's
    included, go out as **one** masked UPDATE of the union of their paths (R27, `field`: a status change or a backlog
    move of the row closes it, so the push keeps the edits' order; 50 patches of a priority, a description and a tag fit
    one push, `TestUpdateCaps`); then a status that closes the task or puts it in the backlog or a note, its own
    mutations apart.
    - **Checks first (`readPatch`):** something to change besides the id ("nothing to change"), not schedule with
      clear_schedule nor repeat with clear_repeat, status `todo done wont_do backlog note` and scope `this following
      all` in any case, a note with no date, repeat, reminders or priority, a backlog task with no date, repeat or
      reminders. The id must be a task of the workspace: made up, malformed and another account's read alike
      ("Task 2: no task has the id “…” (find_tasks and get_agenda give the ids).", before anything is built); a trashed
      one is refused.
    - **A repeating task (ADR 0017):** `occurrence` (its date, an occurrence of the series, else refused; absent = the
      current one) and `scope` (default `this` with an occurrence, else `all`); neither on a task that does not
      repeat. `this` + done or wont_do: `repeat.CloseOccurrence` (a closed copy, the series' exdate or advance; at the
      last occurrence the task itself closes); `this` otherwise: `repeat.DetachOccurrence` at the patch's schedule (or
      the occurrence's own); `following` at a later occurrence: the occurrence detached, `repeat.EndBefore` on the
      series (both read the series as it was), and the copy given the rest of the rule (one UPDATE of the web's
      `REPEAT_PATHS`: COUNT counted on from the current occurrence, exdated dates included; the series' mode; its
      exdates after the occurrence) unless the patch gives or clears a repeat, and the series' live subtree copied
      under the copy (`copySubtree`: the checklist the copy would otherwise lack — copies carry no subtasks —, parents
      first, new UUIDv7 ids, titles, descriptions, priorities, sort keys and live tags, depth kept, each an open task: a
      note stays a note, any other to do, undated — a repeating subtask is copied without its date and rule, as the
      tool's description says —; trashed ones left out; the old series keeps its own; counted in the
      100-mutation cap) — "this and following" is the web's detach and end composed, no web command of its own; a
      schedule for the new series that starts on or before the old series' last kept occurrence is refused (R28: never
      two occurrences on one day); an UNTIL rule ends the old series earlier and stays the new one's;
      `following` at the current occurrence is `all` (`TestUpdateFollowingCopiesSubtasks`). The rest of
      the patch then changes the task holding the occurrence (the copy, or the series at its last occurrence). With
      `all` it changes the series, and done or wont_do closes one occurrence (the given one, else the current: the app's
      row). Refused: `following` with done, backlog or note under `this` / `following` (they take the series whole), an
      occurrence without a date.
    - **Fields, as the web's builders**, applied in the order the web's commands would run (`fields`, ruling R30): the
      place first (the move; a task moved into another list without a live goal (`AssistantLiveGoalIDs`) takes that
      list's goal in the same UPDATE, ADR 0076, and its live subtasks without one take it by `goal_id` UPDATEs (their
      list is the server's cascade); a note takes none — `TestUpdateMoveTakesTheListGoal`,
      `TestUpdateMoveLinksSubtasksButNotNotes`), then a status that opens the task (to do: a reopen, out of the backlog, a note made a
      task — so a reopen reopens the new parent's closed chain, never the old one's), then the field groups (the row's
      UPDATEs merged into one, R27, unless a status change of the row comes between), then a status that closes it or
      puts it into the backlog or a note (so it keeps what the patch gave it). Each: title (`renameTask`, cleaned, not empty), description (`setDescription`, NUL
      dropped), priority (`setPriority`; a note takes none), tags (a link CREATE only for a link it lacks — R18 —, a
      missing tag created as create_tasks does; removal PURGEs each link to a live tag of that name, the web's
      `removeTag`: the planner refuses a link DELETE, and the PURGE is an action step with its row before), the move
      (`placeTask` at the end: `list` = its top level, a subtask leaving its parent; `parent` = after its subtasks, the
      list then the parent's (a contradicting `list` refused); `parent: ""` = out to its list's top level; the key after
      the last **live sibling** (`keyForDrop`, `AssistantContainerEnds`' live key: a trashed row's does not count, unlike
      a create's or a copy's); mask `list_id` with every list or parent change, `parent_task_id`, `sort_key`; a task not
      closed reopens the new parent's closed chain (`reopenUnderTask`) and goes into the backlog under a backlog parent;
      its subtasks follow it to another list by the task codec's cascade, not by mutations; a cycle, an unknown or
      trashed parent refused, depth by the planner), the schedule (`repeat.SetSchedule` with the default reminders,
      plus `leavingBacklog`; a note, or a backlog subtask of a backlog parent, takes none), the repeat (`SetRepeat`; mode
      absent keeps the task's; an undated task starts today in the zone, so `errNoZone` without one; a closed task or a
      note refused; an UNTIL before the start refused), the reminders (`setReminders`: of the schedule's kind), the
      status: done / wont_do `repeat.CloseTree` (or a series' occurrence), todo `reopenChain` / `fromBacklog` (a backlog
      subtask of a backlog parent refused) / a note's `toTask`, backlog `toBacklog` (a closed task or a note refused),
      note `noteFields` (+ `fromBacklog` of its subtree). A value the task already has writes nothing. clear_schedule
      clears the reminders and a series' repeat with the date (A5), clear_repeat keeps the date
      (`TestUpdateClearsAndKeeps`).
    - **Validation:** after each patch every row it wrote is `task.Normalize`d and `task.Validate`d as it stands, with
      the projection's facts (list, parent, the ancestors of its place, a moved row's live subtree height; a repeat
      copy's goal, its series' and so of this workspace, as found — `TestUpdateRepeatingGoalStep`): depth over
      10, a title over 500 characters, a detached occurrence's span over 14 days are refused naming the patch before
      the push. The push: the call's new tags, then each patch's mutations in order; over `engine.MaxMutations` refused.
      Summary: the assistant's or `Changed N task(s)` (N = patches that change something); a call with nothing to
      change pushes nothing and answers `Nothing was changed` without an action.
    - **Reads (`newUpdate`):** the write context, the live lists and tags, `AssistantTaskChains` (the patched tasks and
      the new parents, with their ancestors), `TaskSubtrees` (the patched tasks' whole subtrees, Trash included),
      `TaskTagsByTasks` (their links and their subtrees', which a split copies), `AssistantContainerEnds` (the last keys of every container a row can land in:
      the patched tasks' lists and parents, the move targets).
    - **`world`:** the rows read and made, as the call's edits leave them (an edit writes its masked fields; a list
      change carries the live subtree), and `repeat.Repo`: `ChildrenOf` (the subtrees read), `LastKey` (the whole
      index's last key, grown by the call's own rows, so two copies in one list never share a key), `LiveTagsOf` (live
      links by name, then id: a stable order; the web's `localeCompare` is not reproduced, and the order changes only the
      order of the copy's link CREATEs). A read of a row it did not load is recorded and fails the call as broken.
  - `move_to_trash` (`trash_write.go`, write, **destructive**): `{tasks?: [id], lists?: [id or name], summary?}`, 1-50
    items in all (`maxOrganize`). Answers `ChangeOut`. The web's `task.delete` / `list.delete`: one DELETE per root,
    each in a trash batch of its own (a fresh UUIDv7, the runner's per DELETE), which the engine cascades to the live
    subtree — never one batch for the call: `Entity.Restore` takes a batch with a single root (ADR 0016). A named task
    or list under another named one — a subtask (its chain, `AssistantTaskChains`), a sublist, a task of a named list
    or of a list in one (a subtask is in its parent's list) — is no root: it goes in the topmost named one's batch and
    its answer item carries that batch. The roots' DELETEs go tasks first, then lists, each in the call's order; an
    item named twice counts once. A repeating task goes whole (the web's "All unfinished recurrences"; a single
    occurrence is not this tool's). Refused before the push, naming the item: an id that is malformed, made up or
    another account's ("Task 2: no task has the id “…” (find_tasks and get_agenda give the ids)."), a task or list in
    Trash already (`errInTrash`, "it is in Trash already (get_trash lists it)"), an unknown or ambiguous list name, the
    Inbox ("the Inbox cannot be moved to Trash"). Summary: the assistant's, else `Moved N tasks|lists|items to Trash`
    (N the named items; "items" when both kinds). Reads: `ListsForBootstrap` (every list, Trash included: `listBook`)
    and the tasks' chains.
  - `restore_from_trash` (`trash_write.go`, write, not destructive): `{batch, summary?}`. The web's `trash.restore`
    (`model/trash` `restoreStep`): the batch's root from `AssistantTrashRoots` (get_trash's query; a malformed,
    unknown, other account's, restored or corrupt batch: `errNoBatch`, "No batch in Trash has that id: get_trash lists
    them."); a root whose list or parent task is in Trash too waits for it, the engine's rule (`CodeDeleted`), refused in
    words before the push ("“Draft” was in “Projects”, which is in Trash too: restore that one first (get_trash lists
    it)."). The push: the root's RESTORE (entity of its kind, its batch); for an open task root (not done or won't do)
    the reopen of its parent's closed chain (`reopenUpChain`, shared with update_tasks' `reopenUp`; a note root reopens
    nothing) and, when it lands under a backlog parent as that will be and is not backlog itself, the batch's to-do
    tasks into the backlog (`reopenEdit(…, backlog)`, the web's `intoBacklog`), the root first, then by id
    (`restoreEdits`, reading `TasksByTrashBatch` and the parent's chain); over `engine.MaxMutations` refused. Each is a
    step of the action (`TestRestoreReopensClosedParent`). Summary `Restored 1 task|list|tag`; the answer's item is the
    root (kind, id, name).
  - `manage_lists` (`lists_write.go`, write, not destructive): `{create?: [NewList], update?: [ListPatch], summary?}`,
    1-50 in all; `NewList` `{ref?, name, parent?, color?}`, `ListPatch` `{list (id or name), name?, color?, parent?
    (pointer: "" = the top level), before?, after?}`. The creates go first, then the updates, each on the projection
    of the ones before (`listBook`: every list, Trash included, as the call leaves it; `listCall`). Mirrors the web's
    list commands: a create (`list.create`) is `readListName` (the web's cleanName, 1-200 characters), the colour given
    (`readHue`: one of `list.Hues` in any case, as the colour menu) or `list.NextHue` of the newest custom list's —
    Trash included, the call's new ones the newest (the web's `nextHue` over the store) —, a parent (a ref of the call,
    else a live list by id or name; never the Inbox; at most at level 9) and the key after every list of its parent,
    Trash and the Inbox included (`KeyBetween(last, "")`, the web's `endSortKey`); its CREATE masks `name, parent_id,
    color, emoji, sort_key, kind` (emoji "", kind custom). An update is `list.rename` (not the Inbox), `list.setColor`
    (the Inbox too) and `list.move` (not the Inbox) as **one** masked UPDATE of the union of their paths, in the order
    `name, color, parent_id, sort_key` (R27; `parent_id` only with a parent change): `parent` nests it after the new
    parent's live lists (the web's Move list to…: `KeyBetween(last live sibling, "")`), `before` / `after` put it
    right next to a live list — in that list's parent unless `parent` is given too (then it must be there) — with one
    key between the neighbour and the live list beside it (`planner.KeyBetween`, never a renumbering: no rebalance);
    siblings are the live lists of the parent but the Inbox (`liveLists`). The move's rules (`canMoveList`): not into
    itself or its own sublists, not into the Inbox, its live subtree at most `planner.MaxDepth` (10) levels deep there
    (`depth` + `height`), refused in words; the Inbox as a neighbour is refused ("the Inbox comes first"). A value the
    list already has (or a place it already sits in) writes nothing; a call that writes nothing answers `Nothing was
    changed`. Refused too: a patch with nothing to change, before with after, a list changed twice or created in the
    same call, a repeated ref. Each row is `list.Validate`d as it will stand (the projection's facts) before the push.
    Summary: the assistant's, else `summarize`'s `Created N lists and changed M lists`. One read (`ListsForBootstrap`).
  - `manage_tags` (`tags_write.go`, write, **destructive** — the annotation is per tool, and it deletes): `{create?:
    [NewTag {name, color?}], update?: [TagPatch {tag (id or name), name?, color?}], delete?: [id or name], summary?}`,
    1-50 in all, applied creates, then updates, then deletes, on a projection (`tagShelf`, from `TagsForBootstrap`).
    Mirrors the web's tag commands: a create is task.addTag's new tag — `readTagName`, no live tag of that name in any
    case (the call's earlier ones included: "a tag called “job” exists already"), the colour given or the hue after the
    newest **live** tag's (`nextTagHue`: a trashed one does not count, unlike a list's), the key after every tag's,
    Trash included —, CREATE mask `name, color, sort_key`; `tag.rename` (never to another live tag's name in any case;
    a change of case is a rename) and `tag.setColor` as one UPDATE of `name, color` (R27); `tag.delete` as the tag's
    DELETE into a batch of its own, which leaves its links in place (the codec cascades links on a PURGE only; its
    restore re-emits them), so a delete is one recorded step and needs no link PURGE. A tag named by a name two live
    tags share is refused, asking for the id; a tag created, or changed, earlier in the call is refused as a target.
    Summary: `summarize`'s `Created N tags, changed M tags and deleted K tags`.
  - `undo_change` (`undo.go`, write, not destructive): `{action}` (an action id a write's answer or `get_changes` gave). Undoes it with
    `actions.Undo` (spec §4; that package's AGENTS.md section has the rules: by field group, what the person changed
    since kept and counted, a create to Trash, a unit for a repeat's completed occurrence) as of `Deps.Now`, whichever
    assistant made it (ADR 0103, `TestUndoChangeOfAnyAssistant`), unless it touched a closed page (`doors.allowUndo`). Answers `UndoOut` `{"summary","undone","kept","kept_titles"}`, `summary` from
    `undoSummary`: "Undone." / "Undone. 2 tasks kept the changes you made afterwards." / "Nothing was undone: 1 task
    kept …" (the noun the kept items' kind: task, list, tag, item when mixed). Refusals: a malformed, unknown, another
    account's id alike `errNoAction` ("No assistant made a change with that id: each
    change's answer and get_changes give its action_id."), `errFinal` (`delete_forever`'s), `errUndone` (also the loser of two undos at once), `errTooOld`, `errUndoPaid` (§3.3's message, "changes are
    paused, undoing one too": nothing changed, the action stays undoable), `errTooLarge`, and an undo the engine refused
    whole (`actions.ErrRefused`, ruling R35: nothing changed, the change still undoable) as `refusedUndo` — "todopia
    could not undo that change right now, so nothing was changed: “Step” is in a list or task that is in Trash now
    (restore that first). Once that is fixed, ask again: …", each refused item by its title with `rejectWords(code)`;
    the engine's messages, which carry ids, go to one log line `assistants: undo refused` (tool, user, `rejects`),
    never to the answer, never a title (`TestUndoChangeRefusedWholeStaysUndoable`). Its push is `actions.Undo`'s,
    not `push`'s (no new action: there is no redo); the handler's write checks (`tasks:write`, the write limit) apply.
  - **None of the tools but `delete_forever` purges** a task, a list, a tag or a goal (ADR 0103): every other
    removal is a DELETE into Trash — an undo's of a create too; the one PURGE a tool sends is a link's (update_tasks'
    `remove_tags`, the web's unlink; undo_change's of a link the action made), a recorded step of a change
    (`TestNoPurgeReachable` walks every write tool's paths, then undoes each).
- **The write path (`write.go`):**
  - A write tool's handler (`toolHandler`: a tool whose annotations are not read-only, or that has none — so the
    annotations `TestMCPToolAnnotations` polices decide, whatever registers it, `TestWriteChecksFollowTheAnnotations`)
    refuses a grant without `tasks:write` ("This assistant was connected with view-only access.", `errViewOnly`,
    spending only `assistants.call`) and spends `assistants.call` and `assistants.write` (30 a minute per account,
    `writeRule`) in one `Limits.Allow`: no write tool can skip either (`TestViewOnlyGrantCannotWrite`,
    `TestWritesRateLimited`: the 31st write answers "Too many requests — try again in 2 seconds.", reads go on).
  - **Validate the whole call first:** a write tool reads everything it checks, builds every mutation and refuses
    with one plain sentence naming the item (`itemName`: "Task 2 (“Buy milk”): …", the title cut at 40) before any
    push: nothing applied, no action, no change row (`TestCreateTasksRefusesBadInputBeforePush`: 51 tasks, a
    10 000-character title, an unknown or ambiguous list, another account's parent, a refused RRULE, depth over 10,
    …). The planner's own rules decide: each task is `task.Normalize`d and `task.Validate`d as the engine will, with
    the facts the tool resolved (its messages are the refusals'). A failure of todopia's own met on the way
    (`broken`) is logged, never quoted.
  - **Zone:** `ResolveZone(call zone, user_settings.timezone, the grant's, the latest timed task's)`; a `zone`
    argument that does not load is refused (a read skips it); none known and a task needs one (a time, or an undated
    repeat) → "I don't know your time zone yet — which city are you in?" (`errNoZone`); all-day tasks still work and
    the answer is in UTC with `zone_note` (`TestCreateTasksNeedsZone`).
  - `push(ctx, c, tool, summary, muts)` (`c.Write` again as a backstop): mints the action id and a UUIDv7
    `client_mut_id` per mutation, applies the whole call as one `Engine.Apply` under `actions.WithMeta` (one call =
    one push = one action, `TestCreateTasksRecordsOneAction`), and answers `errPaymentRequired` — spec §3.3's "Your
    todopia trial has ended, so changes are paused. …" — when the engine refused with `PAYMENT_REQUIRED`: nothing was
    written or recorded; billing off (no entitlement row) writes (`TestCreateTasksPaymentRequired`). The action id is
    `uuid.Nil` when nothing applied (the hook records no action then). Created rows get UUIDv7 ids, links
    `tasktag.LinkID`.
  - **Answer `WriteOut`** (`answer`, shared): `{"action_id"? (absent when nothing changed), "summary", "zone",
    "zone_note"?, "done": [TaskOut] (read back after the push: `AssistantTasksByIDs`, in the call's order), "failed":
    [{"item","reason"}], "undo"? ("You can undo this in todopia: Settings → AI assistants."), "note"?}`. A partial apply
    (a race: the list trashed meanwhile) names each item not taken, and each taken one whose link, subtask or parent
    reopen was not (`failures`, `part`: an item is done when every row of its own — its task, an occurrence's copy —
    applied). When nothing applied (or nothing was to change) the summary is `Nothing was changed`, the assistant's
    own included, with no action id and no undo (`TestWritesNothingAppliedClaimsNoChange`). A committed push whose tasks
    cannot be read back is still answered as made: action id, summary, undo, `done` with the ids alone and `note` ("The
    change was made, but its tasks could not be read back: get_task shows them."), the read's failure logged
    (`assistants: read back`) — never `errInternal`'s "try again", which would make it twice
    (`TestWritesAnswerIDsWhenReadBackFails`).
  - **Answer `ChangeOut`** (the four tools of Trash, lists and tags; `changed`): `{"action_id"?, "summary", "done":
    [ItemOut {"kind" (task|list|tag), "id", "name", "color"?, "parent_id"? (a list's parent list), "batch"? (the Trash
    batch it went in: move_to_trash, a deleted tag)}], "failed", "undo"?}` — the items as the call left them, in the
    call's order, built from the projection (nothing is read back). A refusal names an item by its array and place
    (`numbered`, `itemRefusal`): "Task 2 (“Report”)", "List 1", "New list 1", "List change 2 (“Work”)", "New tag 1",
    "Tag change 1", "Tag to delete 1" — the resolved row's name when there is one, its place alone when not.
  - **Shared reads:** `readWriteContext` (the settings row, the zone, the default length and reminders: `writeContext`,
    embedded by both writes) and `tagBook` (`readTags`: the live tags by id and lower-case name; `id` creates a missing
    one once; `mutations` the new tags' CREATEs, first in the push); `editMutation` turns a `repeat.Edit` into its
    mutation, `reopenEdit` is the web's reopen / `intoBacklog` (create_tasks' parent reopens use it too).
- **Output shapes (`out.go`, reused by the write tools):** `TaskOut` `{"id","title","list" (its name),"list_id"
  (names can repeat),"status" (todo|done|wont_do|note|backlog),"priority" (high|medium|low|none from 3..0),"parent_id"?
  (the parent task's id),"tags" (names, tag order),"all_day","date"?,"end_date"? (all-day; `end_date` only when it
  spans days),"start"?,"end"? (timed),"occurrence"?,"continues"? (agenda),"repeat"? (`Describe`),"repeat_rule"?,
  "reminders" (`DescribeReminder`),"subtasks" (live ones),"description"? (get_task only)}` — an id is always under an
  `_id` key or `id`; `AgendaOut`,
  `DayOut` (with `weekday`, "Monday": assistants misname weekdays). Times are local ISO without an offset in the
  result's `zone` (`2026-12-14T18:00`), dates `YYYY-MM-DD`; JSON keys snake_case. `Describe(rule, pb mode)`
  (`describe.go`): the web's repeat-rules `describe` in lower case — "every day", "every 2 weeks on Mon, Wed",
  "every weekday", "every month on day 3", "every month on the last Friday", "every year on 5 Mar", " after
  completion" in completion mode, ", 3 times" / ", until 2027-03-01"; "" only for a rule without a frequency.
  `DescribeReminder`: "at the start", "1 hour 30 minutes before", "on the day at 09:00", "1 day before at 17:30" (the
  write tools' numbers). Unit tests `TestDescribe`, `TestDescribeReminder`.
- **Invariants:**
  - Every handler is `handler(t, name, write, work)` (`server.go`): the `Caller`, then the per-account limits (a
    write tool's: the call's and the write's at once, then `tasks:write`), then the work. A panic in a call fails that
    call alone (ruling R38: the SDK runs a call in a goroutine without a recover, so it would end the server): recovered,
    logged as the call's one line at error level with outcome `panic`, the tool, the account, the stack and
    `panicText` (the runtime's own message, else the value's type only: a value might carry the person's text), and
    answered `errInternal` (`TestHandlerRecoversAPanic`).
    `assistants.call` is 120 calls a minute keyed by the account id (`Deps.Limits == nil` disables it); over it the
    call answers "Too many requests — try again in N seconds." (N rounded up, at least 1; "1 second") and reads nothing
    (`TestCallsRateLimited`).
  - One log line per call, `assistants: tool call` with `tool`, `user` (the account id), `duration` and `outcome`
    (`ok`, `refused`, `rate_limited`, `cancelled`, or `error` with its cause) — never the arguments, the result, a
    title or name, or the token (`TestGetListsOwnWorkspaceOnly` reads the log).
  - A `refusal` (`errors.go`) is a plain sentence the assistant relays to the person; the SDK sends it as the call's
    `isError` result, not a protocol error, and the handler returns the refusal itself, never an error wrapping it
    (`asRefusal`, `TestHandlerAnswersTheRefusalItself`). Any other error (a database failure, a request without a `Caller`) is logged with its cause and
    answered `errInternal` ("Something went wrong in todopia. Please try again in a moment."), never the cause
    (`TestFailuresAreLoggedNotShown`); `errInternal` itself always logs as `error`. Messages follow the copy rule (no
    "MCP", "server", "token"…). A write's log line carries no title either, not even the refusal that quotes one
    (`TestLogsCarryNoTaskText`, records captured by a `slog.Handler`).
  - A tool reads and writes the caller's `WorkspaceID` (the grant's) only (`TestGetListsOwnWorkspaceOnly`: two
    accounts, each sees its own).
  - Annotations (spec §2; the directories reject a tool without them): a read tool `readOnly(title)` —
    `readOnlyHint: true`, `openWorldHint: false` (its world is the person's plan; true for the two that ask outside, ADR 0103); a write tool `writeTool` —
    `readOnlyHint: false`, `destructiveHint` always written (absent means true), `openWorldHint: false`; every tool a
    `Title` and a `Description`. `TestMCPToolAnnotations` lists every tool by kind (the writes with whether they are
    destructive: `move_to_trash` and `manage_tags` are; `create_tasks`, `update_tasks`, `restore_from_trash`,
    `manage_lists` and `undo_change` are not): a new tool fails it until it is listed.
  - Results are short structured JSON (the SDK fills `structuredContent` and a text copy for older clients); an output
    slice is never nil (the output schema of an array refuses `null`).
- **Non-obvious:**
  - The SDK checks the arguments against the input schema (inferred from the `In` type; an empty struct takes `{}`)
    before `handler` runs: such a refusal is the SDK's text, costs no call and logs nothing.
  - No logger is given to the SDK (`ServerOptions.Logger` nil): it would log requests.
  - The instructions and the tools work over every protocol the SDK negotiates: 2026-07-28 (`server/discover`, no
    handshake) and 2025-11-25 / 2025-06-18 / 2025-03-26 (`initialize`) (`TestInstructionsOnEveryProtocol`).
  - `tools_integration_test.go` serves `NewServer` behind `auth.RequireBearerToken` with a test verifier (a token per
    test account → its `Caller`, each with a real `assistant_grant` row: the action's `grant_id` references it) over
    an engine wired as cmd/server wires it (a `hub.Hub` publisher, `actions.NewRecorder(reg).Hook` registered: the
    writes' tests read the actions and the deltas); the real verifier (grants, revocation, the 401) is tested in `api/mcpapi`
    (`mcp_integration_test.go`). `read_integration_test.go` decodes the read tools' answers into its own types (the
    JSON keys are what an assistant reads) and inserts external calendars and attachments with SQL (no client mutation
    writes those rows).
  - The reads are a few queries each, never one per task: tags for all the answer's tasks at once (`withTags`), the
    subtask count in the task query. A task row decodes with `entity.TaskFromDB`; a row that does not decode (only the
    codec writes them) is an internal error.
  - A write reads about seven small queries (settings, lists, tags, parents' chains, end keys, the answer's tasks and
    tags; update_tasks also the patched tasks' subtrees and links) plus the push, never one per task; manage_lists and
    manage_tags one each, move_to_trash two, restore_from_trash up to three.
  - The organize tools' tests (`organize_integration_test.go`) check with `covers` that each write's action has one
    step per mutation of its push, in order (entity, id, op, a DELETE's batch): what the undo reverses
    (`undo_integration_test.go` undoes the writes through undo_change: a create, a schedule the person changed since,
    a task trashed since, a completed occurrence, a restore under a backlog parent, without access, past 30 days). A restore
    the engine refuses (`TestRestoreRefusedByTheEngine`: a list batch that no longer fits 10 levels) answers the root in
    `failed`, `Nothing was changed` and records no action; a repeating task goes to Trash and back whole
    (`TestMoveToTrashTakesTheWholeSeries`).
  - The writes' integration tests drive the tools through a `spy` engine (`tools_integration_test.go`): it records
    every push (the masks `TestUpdateFieldsWithMasks` asserts) and runs a hook before it (the person's change meanwhile)
    or after it (`withToolsPool`: the tools' own pool closed once the push committed).
  - The Raycast extension (`integrations/raycast/src/lib/send.ts`) tells the refusals that are not about its task
    apart by their words: `errViewOnly` ("view-only access"), `errPaymentRequired` ("changes are paused"), `errInternal`
    ("Something went wrong in todopia") and `tooMany` ("Too many requests"). Changing those words changes it too
    (ADR 0080).

- **Goals (`goals.go`, `goals_write.go`; spec §2 "Goals", owner 2026-12-20):** `get_goals` (`AssistantGoals`: the live goals in order, each at its
  check-in of the latest date, the last written of that day, with its live tasks to do and done) and `manage_goals` (the web's
  `goal.create` and `goal.edit`: a new goal starts today in the call's zone, takes the hue after the newest goal's and the key after
  every goal's, Trash included; milestones are rounded, sorted toward the target and kept once; numbers keep 2 decimals as the
  web's `roundValue`; an update masks only what changes). `goalBook.find` names a goal by id or title, as `listBook` a list; `create_tasks` and
  `update_tasks` read the book only when a task names a `goal`, which wins over its list's default (ADR 0076). A note is
  never a step. Its numbers, order, pins and a list's goal: ADR 0103, below. Undo: `actions.Groups` has the goal's (its three numbers one group, its
  two dates another); a goal the action created is kept when it holds a live check-in (`AssistantUndoGoalHolding`), its tasks
  never hold it: they stay. `goals_integration_test.go`.

- **Goals by steps (ADR 0100):** `manage_goals` takes `measure`, `why`, `area` and a new goal's `steps` (tasks of the Inbox in the same push and action); without a target a goal is by steps. A number for a goal by steps is refused with what to do instead. `get_goals` counts steps as its numbers. A completed occurrence of a repeating step gets no link (`closeOccurrence`). `TestGoalBySteps`.

- **Life pages (`life*.go`; spec `docs/specs/2027-01-01-assistants-life-design.md`, ADR 0101):** `get_habits`, `update_habits`, `get_money`, `record_money`,
  `manage_money`, `get_journal`, `write_journal`, `get_books`, `manage_books`, `get_life_pages`, `manage_life_pages`, `remove_life_items` (the only
  destructive one). Their meaning is `planner/life`'s; goals have their own tools, notes are tasks.
  - **Doors:** `openLife` (a read) and `startLife` (a write) check `door`s before they look at anything of the call; `writeLife` checks again in
    the push; `doors.allowUndo` for `undo_change`; keepsakes of a closed page are left out (`TestLifeDoorsAreClosed`,
    `TestLifeUndoBehindAClosedDoor`). A new tool that reads `accounts`, `moves`, `tx`, `budgets`, `moods` or `doc/rates` passes its door, and a new
    collection gets its line in `doorOf`.
  - **Writes:** `writeLife(lifeCall, change)`: `change` runs over `life.Records` under the lock and may be told from its refusals alone; only
    what it changed is written. Nothing slow in it: rates (`market`, at most 4 s, none → refused, never guessed) and pictures (`fetchPictures`,
    checked for access and the hourly limit first) come before.
  - **record_money** (`writeEntries`): duplicates count as a multiset of kind, account, day, sum and name; `at` follows the call's order and is
    never later than now; `known` tells a check that would change nothing; a look-alike is written and named
    (`TestStatementFiledTwice`).
  - **Closed accounts, removed categories:** an account with a history is closed (`closed`), a category marked (`gone`), never purged. Writes pick
    among `Money.Open()` and `Money.Budgets`; reading the past by name knows the closed ones, and `categoryName` the removed ones. A limit is
    written with its month by `life.PutLimit` alone (`TestAccountsAreManaged`, `TestCategoriesAreManaged`).
  - **Tests** (`life_integration_test.go`): `env.money` moves the clock a second a call, since what is written in the moment of a check is in its sum.

- **What ADR 0103 added** (`everything_integration_test.go`; the inventory of the app's actions is in the ADR):
  - **`get_settings`, `update_settings`** (`settings.go`): `Preferences` is both the answer and the input, a closed list of words. The row is read under
    the lock (`lifeCall.read`), changed as a copy, and `settingsMutation` sends `actions.Changed` of the two; the life pages' documents
    (name, currency, sky) go in the same push. `elsewhere` is what only the person can do and where: a new thing of that kind gets its
    line there. Themes, languages and the countdown's pictures are the web's (`TestTheToolsWordsAreTheWebs`).
  - **`writeLife` with `also`**: a push of life records and other rows is one change (settings, an attachment with its description).
  - **`needAccess`** before a push that mixes settings, which the engine takes without access, with what it refuses, and before anything
    is fetched or stored.
  - **`get_changes`** (`changes.go`): every assistant's actions of 30 days. Of one that touched a closed page nothing is listed
    (`AssistantChanges` tells by the steps' collections: a new collection behind a door goes there and into `doorOf`).
  - **`delete_forever`**: `confirm`, then a PURGE a batch through `pushAs` with the titles; `actions.Final`.
  - **`find_cover_photos`, `set_covers`** (`covers.go`): `Covers` is `platform/unsplash`; the limits are the picker's buckets. Only Unsplash's
    photos (ADR 0020), by id or page link, each told to Unsplash after the push.
  - **`read_attachment`, `manage_attachments`** (`attachments.go`): the object is stored first, then the row and the description's link in one
    push, then `Uploads.Complete`; what was stored for nothing is queued for deletion. A body is at most 4 MB here (the SDK's limit), so
    larger files come by link, fetched by `platform/safehttp`.
  - **`update_calendars`** (`calendars.go`): **no answer, refusal, title or log names a calendar the call did not** (`/privacy`, R49).
  - **`get_weather`** (`weather.go`): `platform/metno.Days` of the person's place, or of a city (`findPlace`).
  - **Order** (`order.go`): `before` / `after` of a task, a goal, a list, a habit, a book, a category, an account. `dropKeys` is the web's `keyForDrop`:
    one key, or the whole set's when there is no room. `placeLife` and `life.PlaceCategory` go through `Arrange`.
  - **`update_tasks` `skip`** is `repeat.SkipOccurrence` / `EndBefore`; where nothing would be left it refuses and names `move_to_trash`.
  - `find_cover_photos` and `get_weather` say `openWorldHint: true`: they go outside todopia for their answer.
