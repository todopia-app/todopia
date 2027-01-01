# assistants

- **What:** the AI assistants' work on a person's plan (spec `docs/specs/2026-12-13-ai-assistants-design.md` §2,
  §4–§5, ADR 0071, ADR 0072, ADR 0103: what they can do and what stays the person's, with the inventory): the tools an assistant calls (`assistants/tools`) and the action log its changes are
  undone from (`assistants/actions`). The access itself (grants, tokens) is `identity/grant`; the HTTP side
  `api/mcpapi`.
- **Layer:** 5, beside notify, imports, calendars, billing and growth.
- **May import:** sync (`sync/engine`, `sync/entity`), planner, identity, platform.
- **Must not import:** api, or another layer-5 block (growth, billing, imports, notify, calendars).
- **Invariants:**
  - An assistant changes data only through `Engine.Apply` as the person, its context carrying `actions.WithMeta` (a
    change, recorded as an action) or `actions.WithUndo` (an undo, which marks its action undone): the payment gate,
    validation, conflicts, the change log and the publish are a client's. One write tool call is one push (at most
    `engine.MaxMutations`): a change's made by `tools`' `push` alone (`write.go`: the action id, the `client_mut_id`s,
    the payment refusal), after the whole call was validated; an undo's by `actions.Undo` (undo_change and the
    settings section alike), or none when it has nothing to send.
  - A life record is changed through `Engine.ApplyFn` (`tools`' `writeLife`, `actions.WithMetaRef`): read, changed and written under the
    workspace lock. Money and the Journal are closed unless the person's `assistants_money` / `assistants_journal` says otherwise, checked at
    the call's beginning and again in the push (ADR 0101). No tool and no undo writes those two settings (ADR 0103): the consent page and
    Settings do.
  - What the tools create gets ids the tools mint as a client does (UUIDv7; a `task_tag` the UUIDv5 of its pair):
    root invariant 5's exception.
- **Packages:** `assistants/tools` (the MCP tool server; its own [AGENTS.md](tools/AGENTS.md)), `assistants/actions`.

## assistants/actions

- **What:** the action log (`assistant_action`, migration 00051, queries in `queries/assistant.sql`) and its undo
  (spec §4). `Recorder.Hook` (an `engine.Hook`; cmd/server registers `actions.NewRecorder(reg).Hook` with
  `eng.OnApply`, `reg` the engine's registry) writes one row per push whose context carries a `Meta` (`WithMeta`): the
  action id (minted by the tool), the account (the push's actor, `entity.ActorFrom`), the workspace, the grant, the
  client's id and name at the time, the tool, the summary, the steps' titles, the steps and `created_at` (the push's
  clock, `entity.NowFrom`); a push whose context carries an undo (`WithUndo`) sets that action's `undone_at` instead.
  `Load(db, user, id)` (`ErrNotFound`, another account's action included) reads one back; Settings' list is `Page(db,
  user, since, after *Cursor, limit) []Entry` (ruling R40): newest first, no older than `since`, the page below the keyset
  `Cursor{CreatedAt, ID}` (the last entry's own values, no lookup, so a pruned action never breaks paging), without
  the steps (`Entry`); `worker prune` deletes the rows older than `Window` (`PruneAssistantActions`).
- **Steps:** one per root row of the push, in apply order — the row of a create, an update, a move to Trash or a purge
  (the engine sets `Change.Prev` or `Created` on a mutation's own row only) and the root of a restore (the first change
  of its `client_mut_id`: `Entity.Restore` returns the batch's single root first, its rows parent first). A cascade's
  rows (a trashed subtree, moved subtasks, a purge's links, attachment flips) and a restore's other rows are no steps:
  the root's inverse (a restore, a re-trash) covers them. A restore's other rows are listed on its root's step
  (`Restored`, the engine's order), so its undo tells them from the rows the person added since (ruling R50).
  - `Before` is the engine's pre-image encoded with the codec's `entity.ChangeEncoder`, the function that fills
    `Change.Msg`'s row (every shipped codec implements it: `TestEveryCodecEncodesChanges`); nil for a create and a
    restore.
  - `After` is the change the push emitted for the row (its post-image; no row on a purge).
  - `TrashBatchID` is the batch of a DELETE; "" for every other op. `Restored` the other rows of a RESTORE's batch.
  - Stored as a JSON list, the two changes as protojson; read with `DiscardUnknown` (a row a newer server wrote).
- **Titles:** the steps' task titles and list and tag names, one per row (its last value), in step order; links and
  settings rows have none. Never NULL (`'{}'`).
- **Invariants:**
  - A push without `Meta` or an undo (every client's) costs one context lookup and writes nothing
    (`TestHookIgnoresPushesWithoutMeta`), so client pushes keep the §12.1 apply budget.
  - One INSERT in the push's own transaction: a rolled back push leaves no action
    (`TestHookWritesNothingWhenPushRollsBack`); a rejected mutation emits no change, so no step
    (`TestHookSkipsRejectedMutations`); a push whose every mutation is refused changed nothing and is no action.
  - A recorded push without its action id, actor or clock, or with a mutation that changed rows but has no step (a
    batch purge — `delete_forever` alone sends one, `Final`: recorded with the `Meta.Titles` of what it deleted and no steps — checked per `client_mut_id`, so a step of another mutation of the push does not
    cover it), is an error and rolls the push back: no assistant change goes unrecorded
    (`TestHookRefusesAPushWithoutSteps`, `TestHookRefusesAMutationWithoutSteps`).
  - The row outlives its grant: `grant_id` goes NULL (a hosted assistant's reconnect replaces its grant) and
    `client_id`, `client_name` and `known` (the grant's known assistant key at the time, ruling R42: Settings shows what the
    consent page showed, even after Disconnect) stay, so the action is still shown and undoable by its client
    (`TestActionOutlivesItsGrant`).
- **Undo (`undo.go`, `inverse.go`, `groups.go`, `normalize.go`):** `Undo(ctx, db, e Applier, now, user, id, only Only) (Outcome,
  error)` — `Applier` is `tools.Applier`'s method set (this package cannot import tools); `now` the engine's clock;
  `Only{}` any of the account's actions, whichever assistant made it (Settings and `undo_change` alike, ADR 0103);
  `Only{Allow}` unless `Allow` refuses it (a closed page's). Refusals, nothing changed:
  `ErrNotYours` (unknown, another account's), `ErrFinal` (the tool deletes for good: `Final`), `ErrAlreadyUndone`, `ErrTooOld` (`Window`, 30 days from
  `created_at`), `ErrPaymentRequired` (the engine's gate refused the push: the action stays undoable), `ErrTooLarge`
  (an inverse over `engine.MaxMutations`, refused whole — never applied in part; no tool records one, every step's
  inverse being at most one mutation), `ErrRefused` (a `*RefusedError`: the engine refused every mutation of the
  push — nothing changed, the action is **not** marked and stays undoable, ruling R35: the person retries once the
  blocker is gone, a parent restored from Trash, say; each `Refusal` its item's kind and title and the reject's code
  and message, the message naming ids: logged, never shown). It reads the action's rows as they are now (`readCurrent`, workspace-scoped:
  `AssistantTaskChains` — the tasks with their ancestors —, `AssistantUndoLists` — the lists with theirs —,
  `AssistantUndoTags`, `AssistantUndoLinks`; every link's task and tag too, and the container each row a step moved was
  in before — a task's parent task and list, a list's parent — with its ancestors; encoded as the change log encodes
  rows), the live subtree height of each row the action moved and did not create (`readHeights`,
  `AssistantUndoHeights`) and which of the tasks,
  lists and tags it created or restored the person has filled since (`readHolding`, `AssistantUndoHolding`: a live
  task or list below one, any depth through live rows — a list's tasks from its top-level ones down —, or a link of a
  tag on a live task the action did not create — none of them a row of the action's steps or one its restores brought
  back; the descent stops at a row the action moved in that the undo moves back out, `movedBack`: a task or list,
  neither created nor restored by the action, whose last run's revert writes its place back — `revertOf`, the one
  decision `revert` sends too, over the rows as they are now — its lists, tasks and subtasks leave with it, so a list
  created and filled by moving the person's list in goes to Trash empty, ledger I1,
  `TestUndoMovedInRowsLeaveTheirContainer`), computes `Inverse`,
  mints a UUIDv7 `client_mut_id` per mutation and a trash batch per DELETE, and applies it in one `Engine.Apply` under
  `WithUndo`. The hook marks the action in that push's transaction (`MarkAssistantActionUndone`: `undone_at` set only
  where NULL; 0 rows → `ErrAlreadyUndone`, the push rolls back: `TestHookRefusesASecondUndo`), so two undos at once
  never both apply; an inverse with nothing to send (everything kept: nothing left to undo) is marked by the same
  conditional UPDATE alone. A push the engine refuses whole marks nothing (`ErrRefused`,
  `TestUndoRefusedWholeStaysUndoable`) — unless the action was undone meanwhile: no hook ran, so Undo reads the action
  again and answers `ErrAlreadyUndone` (the loser of two undos at once, whose stale inverse the engine refuses whole:
  `TestUndoLoserOfARace`, a racer `Applier` that completes the other undo first); one refused in part is marked, its refused items counted kept — not undone —
  by title (`TestUndoPartlyRefusedReportsKept`). The undo is no action (no redo); `WithMeta` and `WithUndo` share one
  context key, the later wins (`TestUndoAndMetaExclusive`).
  - `Inverse(a, current, holding, heights) ([]*pb.Mutation, Outcome, error)` is a pure function over the action, the
    rows now, the containers holding a row of the person's and the moved rows' subtree heights (unit tests in
    `inverse_test.go` build them in memory; a row absent from `current` was purged, so a test that moves a row includes
    the container it came from); its error is a row that does not decode or encode (bad stored
    data, named by kind and id, never a title): Undo fails then rather than guess (`TestInverseFailsOnARowThatDoesNotDecode`);
    a stored UPDATE step without its row before or after is kept, counted, its row unwritten and in no repeat unit —
    never a panic (`TestInverseKeepsMalformedSteps`). It runs the action backwards, each step's inverse on the rows as the
    later steps' inverses leave them: a row's UPDATE steps (consecutive in its own steps) go back as **one** UPDATE to
    the row before the first of them, group by group (`Groups`: the web's masks — a task's schedule `SCHEDULE_PATHS`,
    repeat `REPEAT_PATHS`, `reminders`, place `list_id parent_task_id sort_key`, status `status completed_at`
    (`completed_at` compared, never written: it follows the status), a goal `goal_id goal_sort_key` (the steps'
    order key goes with its goal: goals' `setTaskGoal` writes both, the server clears it with a new goal, ADR 0069),
    each other field alone; a list's place `parent_id sort_key`; `TestGroupsCoverEveryField`), each group the action
    changed going back only while the whole
    group still holds what it wrote (kept and counted otherwise; already back counts undone). **A move the engine would
    refuse (review I-1):** a place group goes back only where the engine takes the row (`returns`: the container of
    its place before — a task's parent task, else its list; a list's parent — there and live, and `planner.CheckAncestry`
    over that container's chain with the row's subtree height: no cycle, at most 10 levels; the chain as the inverse
    so far leaves the rows). Else — the person moved the old container to Trash or into the row since, or deepened it —
    the place is kept as a change since (the coordinator's ruling: what the person changed stays, the rest is undone):
    no move back is sent, the row counts kept with its title, its other groups go back, and a container it is in holds
    it and is never moved to Trash with it. When that move was the action's only change, the action is marked undone
    with the row kept: the person moves it by hand (`TestUndoMovedInRowWhoseMoveBackIsRefused`: in Trash, below it, too
    deep, a task's parent in Trash, the rest of the action undone; `TestInverseKeepsAMovedRowTheEngineWouldNotTakeBack`,
    `TestInverseKeepsAMovedTaskWhoseParentIsInTrash`). A row in Trash or purged
    keeps everything (delete beats update: no UPDATE of a trashed row, no restore).
  - **Normalization (ruling R37, `settle`):** the groups chosen go back only as far as the planner's own
    normalization allows — the codec's merge (`entity.TaskCodec{}.Merge`, `TagCodec`) of the row now with them written,
    then `task.Normalize` (`tag.Normalize`; a list has none), never a copy of its rules. A group normalization would
    change cannot go back as written; one whose write-back makes it change a group not written — a field the person
    owns now: a schedule put back to none would clear their repeat (A5) or reminders (O2), a note put back their
    priority — is the trigger (the group whose removal alone stops it; all written when none alone does): both kept,
    the row counted kept, repeated until stable (keeping the schedule can let the action's default reminder go back:
    `TestInverseKeepsGroupsNormalizationWouldErase`, `TestUndoKeepsWhatNormalizationWouldErase`). A repeat unit holds
    only if its series' schedule and repeat survive it. A candidate the codec refuses to merge (a planner reject) is
    kept; a row purged since (no row) keeps everything without a normalization run (`TestInverseKeepsRowsPurgedSince`).
    It runs without the codec's facts (`task.Facts{}`), skipping one rule on purpose: a subtask's list following its
    parent's only rewrites `list_id` inside the place group being put back, nothing the person owns elsewhere. A create goes to Trash even if
    edited since (a DELETE without a batch, Undo mints it), a row created under another created one going with it (no
    batch of its own) unless the person moved it out since, the links made on what it created going to Trash with
    their task; one already in Trash or purged is left. A DELETE restores its batch while the row is still in it; a
    RESTORE trashes its root again while live; a link the action made is unlinked, one it removed made again (its id),
    both only while the link's task and tag are live. **A created or restored container the person filled (ruling
    R50):** a list, task or tag the action created or restored that holds a live row of the person's (`holds`: one
    `holding` names, or a row of the steps the inverse leaves inside it — a row of the person's whose move into it is
    kept, a created row or a restore's root kept itself; inside by its chain of containers as the inverse leaves them, a
    subtask by its parent, never its own `list_id`, which the engine moves with the parent:
    `TestInverseMovedInSubtaskLeavesWithItsParent`; never a row a restore brought back with its root, `Restored`, even
    one the action changed too — restore_from_trash under a backlog parent puts the batch's to-do tasks into the
    backlog —: it goes back to Trash with its batch, ledger M1, `TestInverseRestoredRowsNeverHold`,
    `TestUndoChangeRestoreUnderBacklogParent`) is kept, counted with its title, never trashed with the person's rows;
    the rows the action created inside it, deferred to go with it (`deferred`; the rows inside are created later, so
    decided first), go to Trash each on its own. A completed occurrence's copy holding one keeps its unit whole
    (`TestInverseKeepsCreatedContainersThePersonFilled`, `TestInverseKeepsCreatedListAMovedRowStaysIn`,
    `TestInverseKeepsRestoredContainerThePersonFilled`, `TestUndoKeepsContainersThePersonFilled`). A tag deletion is a soft DELETE with its links in place (ruling
    R33), undone as a restore of its batch: no link is created again.
  - **Repeat units:** a completed occurrence (update_tasks' done copy beside the series' exdate or advance) and a "this
    and following" split (the new series, a copy given a rule, with its copied subtasks; the series ended) are one
    unit: a task the action created whose list, parent and title are those of the next UPDATE step's repeating task
    (its row before), that series' run of UPDATEs changing its schedule or repeat, and the series' subtasks whose run
    only reopened them (closed → to do, below it now). The log records no link between a copy and its series: the
    pairing depends on `planner/repeat`'s builders writing a copy with the series' list, parent and title, right
    before the series' own edit (`copyOf` — its doc says so); a builder that writes copies otherwise must change it. The unit holds while the series is live and its schedule and
    repeat are what the action wrote: then all goes back together (copies to Trash, schedule and repeat back,
    subtasks closed again); else all is kept (`TestInverseCompletedOccurrenceIsOneUnit`). The series' other groups
    go back on their own.
  - **Outcome** counts items: a task, a list, a tag or a goal (a link counts as its task; a unit as its series). `Kept`: an
    item of which something stays as changed since (a group, a row in Trash or emptied from it, a batch restored, a
    link whose ends are not live, a mutation the engine refused in a push it partly applied, a created or restored
    container the person filled); `Undone` the others; `KeptTitles` the kept ones' titles now, in
    the action's order; `KeptKind` their shared kind (none when they differ): the answer's noun.
  - The rows are read before the push, outside the workspace lock: a change of the person's landing in the
    milliseconds between is overwritten where the inverse writes the same group — the app's own undo has the same
    window (its inverse is computed before its push too).
- **Non-obvious:**
  - A restore step has no `Before` and no batch: the engine loads no pre-image for a restore and the restored rows'
    trash fields are cleared, so its inverse trashes the root into a new batch.
  - `cmd/worker` does not register the hook: its writes (the trash purge) carry no `Meta`.
  - Recording adds one statement to a push (`TestRecordedApplyWork`).
  - Kept 30 days (spec §4, `Window`: an older action is refused `ErrTooOld`) — pruning by `worker prune` is not wired
    yet — and deleted with the account (cascade from `app_user` and `workspace`).

### Life records (`actions/life.go`, ADR 0101)

- A record is counted by its name (collection/key), however many rows it has; `doc/progress` and `heat` are settled on the way and never
  counted. `readCurrent` reads every row of the names: the one that counts may be another than the action wrote.
- **Changed:** groups of top-level fields (`lifeGroup`: a habit's progress, an expense's sum and account, a book's place, a mood; a document and a
  move of money are whole) go back while they hold what the action wrote, compared by value (`revertRecord`, `TestRevertRecord`). Another row that
  counts now → kept: an UPDATE would put this one over it.
- **Removed:** made again with its id, the row that counted alone, unless something stands under the name.
- **Made:** PURGED only while it says what was written, its place in the list aside (`sameRecord`); else kept, for there is no trash.
- `Only.Allow` lets `undo_change` refuse an action on a closed page after it is known to be the caller's. Settings' undo has none.
- Titles: `planner/life.Title`; of a journal page only its day.

### Settings, check-ins, calendars, files (ADR 0103)

- `user_settings`, `external_calendar` and `goal_checkin` go back by `Groups` too; the first two have no Trash, so their row is live while it
  is there. `Changed(kind, before, after)` gives a tool the patch and mask of whole groups, so it writes nothing an undo could not put
  back. The fields in no group are listed in `TestGroupsCoverEveryField` (`notUndone`) with why.
- **A goal's number** (`checkin`): made → PURGED while it says what was written; removed → made again with its id while the goal is live;
  it counts for its goal, and with a goal the action made it goes along (`AssistantUndoGoalHolding` leaves the action's own out).
- **A file** is no item and has no inverse: the description that showed it goes back, and the file is collected (ADR 0022).
- No title of a connected calendar is recorded: a list of changes would tell an assistant its name.
