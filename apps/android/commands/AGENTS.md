# :commands

**What:** The command layer (root invariants 2–4): the `Runner` (stamping, the inverse from the pre-image, undo / redo,
coalescing, `undo = false`, reject handling), the command definitions with the web's ids, and the registry `Commands`.
Pure Kotlin/JVM.

**Layer:** 4 (apps/android/layering.gradle.kts).
**May import:** :model and below (:sync's public `Rebase`, `Row`, `Rejection`; :core's `Ids`, `Clock`).
**Must not import:** :ui and above, any `android.*` class.

## Public API (`com.todopia.appmands`)

- `Command<A>(id, title, available: ((CommandContext, A) -> Boolean)? = null, internal = false, run)`: `run` returns
  `CommandResult.Data(mutations, coalesce = null, undo = true, info = null)`, `CommandResult.Effect(value)` or null.
  `available` is the web's `when` (a menu row may stay available while running it changes nothing); without it a
  command is available when `run` gives a result.
- `Runner(sink: MutationSink, reader: () -> PlannerReader, rejections: ((Rejection) -> Unit) -> AutoCloseable, clock,
  environment: () -> CommandEnvironment, ids = Ids::uuidv7, depth = 100, access: () -> Access = { editable })`:
  `run(cmd, args): Boolean`, `execute(cmd, args): RunOutcome` (`Unavailable` / `Ran(info)` / `Effect(value)` /
  `Paywall`), `available(cmd, args)`, `undo(): Boolean`, `redo(): Boolean`, `canUndo` / `canRedo: StateFlow<Boolean>`,
  `lastUndoLabel: StateFlow<UndoLabel?>`, `addHistoryListener(() -> Unit): AutoCloseable`,
  `addStepListener((UndoStep) -> Unit): AutoCloseable`, `addFailureListener((CommandFailure) -> Unit): AutoCloseable`,
  `addPaywallListener(() -> Unit): AutoCloseable`, `close()`. `RunOutcome.Failed(error)`: the step could not be
  computed. The app wires `engine::mutate`, a snapshot of the visible state, `engine::addRejectListener` and
  `PlannerSession::currentAccess`.
- `CommandEnvironment(zone, locale, themeScheme: (String) -> ThemeScheme?, panel = LISTS, hideScheduled = true)`: the
  device and UI state the web reads from `ctx.ui` / `ctx.view` (the theme catalogue is `:ui`'s, passed in).
- `CommandContext` (built per run): `reader`, `clock`, `now`, `zone`, `today`, `prefs`, `defaults`, `idGen`, `uuidv5`,
  `inboxId`, `scheduleCtx`.
- Arguments (`Args.kt`), what the UI shows or asks (`Info.kt`), the definitions: `TaskEditCommands`,
  `TaskCloseCommands`, `TaskPlaceCommands`, `TaskScheduleCommands`, `TaskRepeatCommands`, `TagCommands`,
  `ListCommands`, `TrashCommands`, `SettingsCommands`; `Commands.all` / `Commands[id]`.

## Ports

| Kotlin | Web |
|---|---|
| `Runner.kt` | `web/src/lib/commands/runner.svelte.ts` (the history: `stamp`, `apply`, `merge`, `covers`, `step`, the reject handler) |
| `Invert.kt` | `web/src/lib/commands/invert.ts` |
| `Projection.kt` | `web/src/lib/model/projection.ts` |
| `Command.kt`, `CommandContext.kt`, `Args.kt` | `web/src/lib/commands/types.ts` (single forms of `CommandArgs`) |
| `Commands.kt` | `web/src/lib/commands/defs/index.ts`, `registry.ts` |
| `Task*Commands.kt`, `Detach.kt`, `Reads.kt`, `HeaderGroup.kt` | `web/src/lib/commands/defs/task.ts`, `convert-step.ts`; `model/header-order.ts` `startGroup` / `groupAt` |
| `TagCommands.kt`, `ListCommands.kt`, `TrashCommands.kt` | `defs/tag.ts`, `defs/list.ts`, `defs/trash.ts` |
| `SettingsCommands.kt` | `defs/settings.ts`, `defs/sidebar.ts` (toggleCompleted, toggleNotes, toggleCompletedSubtasks), `defs/calendar.ts` (dayProgressDays, toggleWeekends, toggleNight, nightHours) |
| tests | `runner.svelte.test.ts`, `runner.run.test.ts`, `runner.billing.test.ts` (`ExpiredAccessTest`: 5 of its 7 cases, the input-flag and once-per-turn cases N/A with their reasons in its KDoc; `StepListenerTest` is Android's own), `invert.test.ts`, `model/projection.test.ts`, the matching groups of `defs/defs.test.ts` |

- **Covers (list covers spec §4.4–4.5):** `task.setCover {id, cover}` and `list.setCover {id, cover}` are internal
  (the picker's; an equal cover is no step, `list.setCover` refuses `NONE`); `task.removeCover` is available while a
  cover shows (own or the list's) and writes `NONE` under a list cover, else clears the field; `task.useListCover`
  clears an own or `NONE` field while the list has a cover; `list.removeCover` needs a cover (the Inbox may have one);
  `settings.sidebarCovers` is a preference (no undo step). No reposition on the phone, so no coalescing session.
- **Hide the night (spec 2026-11-30):** `calendar.toggleNight` (one `night_hidden` UPDATE) and `calendar.nightHours
  {NightHours(start, end)}` (both ends in one UPDATE; an invalid range, `validNight`, is unavailable; the range as stored
  is no step) are preferences, no undo step. The calendar's handles and Settings → Calendar run `nightHours`. The web's
  `calendar.toggleNightOpen` is a device view state: on Android it is the calendar's own (`CalendarController`), with no
  palette to offer it, so it is not in the registry; nor is `nightHours`' no-argument form (the palette's "open Settings").
- **Completed tasks move to today (owner 2026-12-11):** `task.toggleDone` moves a completed task, or a completed
  occurrence's done copy, to the device's today in the same step (`doneToToday`: a dated task keeps its time of day by
  `pickDay`, an undated one becomes all-day today; one whose days already hold today, and a series, stay; won't do and
  a reopen never move), unless the synced `done_keeps_date` is set: `settings.moveDoneToToday {Boolean}` ("Move
  completed tasks to today", on by default) is a preference, no undo step. The web's `settings.deleteKey` (the delete
  key of a selected task, `delete_needs_mod`) is not ported: Android binds no key to delete a task. Tests about other
  things give the harness a `done_keeps_date` row, as the web's do.
- **Weekly report e-mail (retention e-mail spec 2026-12-11):** `settings.weeklyReport {Boolean}` ("Weekly report e-mail",
  on = reports sent, on by default) is a preference, no undo step; the row stores the inverse, `weekly_report_off`.
- **Repeating subtasks (ADR 0068):** `task.setRepeat` takes a subtask (a backlog subtask of a backlog parent takes no
  rule: a rule would date it, C4); `task.move` / `task.indent` nest a repeating task; a completed or detached
  occurrence's copy of a repeating subtask is its sibling under the same parent; the parent completing closes a
  repeating subtask as a plain one (its series ends, the rule kept).
- **App icon (app icons spec 2026-11-29 §4):** `settings.appIcon {AppIconChoice}` ("App icon"; the web's palette variants
  "App icon: Plastic / Realistic / Standard" are the UI's) is a preference: one `app_icon` UPDATE, no undo step. It is
  the synced preference of the web and iOS, kept test for test; Android's launcher icon is a device choice instead
  (`:app`'s `LauncherIconPrefs`, app icons spec §5 "Android"), and its Settings row does not run this command.

## Invariants

- **Main-thread confined**, like the store it writes (apps/android invariant 1). No nested runs: a run (or an
  undo) inside `sink.mutate` throws, as ADR 0005.
- **A command never writes**: it reads `ctx.reader` and returns mutations (`client_mut_id` and a DELETE's
  `trash_batch_id` empty); the runner stamps each with a fresh id from `ids` and sends the step in one `mutate`.
- **The inverse is computed from `reader()` just before the step is sent** (ADR 0004), and recomputed on every undo
  and redo, so `reader` must reflect every step sent so far (the engine's visible state, or a snapshot rebuilt when its
  revision moved).
- **No edits without access (billing spec §5.4, the web's `"paywall"`):** while `access().canEdit` is false, a step
  holding a mutation of any kind but `user_settings` — a run, an undo or a redo — is refused before anything is sent:
  `RunOutcome.Paywall` (an undo / redo returns false), no history change (the entry stays for when editing resumes), the
  paywall listeners told. `access` is read only for such a step, so preferences never pay for it. The server refuses
  the same (PAYMENT_REQUIRED, held by the engine); this one check covers every command, gesture, menu and widget.
  `executeSaved(cmd, args)` (the web's `runSaved`) is `execute` without that refusal: only for the editor's save of text
  typed before the access ended (`RunnerTest.runSavedAppliesAnEditorsSaveWithoutThePaywall`).
- One data run = one undo entry, except coalescing (ADR 0008: same key, straight after the run that opened the entry,
  only UPDATEs within its first inverse's mask paths) and `undo = false` (ADR 0011: no entry, redo kept, an open
  coalescing run stays open). Redo is cleared by any undoable data run. Stacks of 100. A reject drops the entry
  holding the rejected `client_mut_id`.

## Non-obvious facts

- **Failures (reliability spec §B):** everything before a step reaches the sink is computation — `available`, `run`,
  the stamping, the inverse — so an exception there has applied nothing: the runner reports it (`Faults`, area
  `command:<id>`), tells the failure listeners (the shell's "Couldn't do that") and returns `RunOutcome.Failed`
  (`run` → false); `available` that throws is `false`, reported. An undo or redo whose step cannot be computed sends
  nothing, keeps its entry and returns false. **Not isolated:** an exception once `sink.mutate` was entered (the
  engine validating or applying, or a step listener after it) — the engine may hold part of the step and the history
  no longer matches the store, so it crashes (the journal records it); a nested run (ADR 0005, `NestedRun`); a
  cancellation or a VM error.

- **`addStepListener` is Android's own** (the web's commands call `ctx.ui.notify`; a phone has no ⌘Z, so the app shows
  an Undo notice for undo steps): it fires after a data run pushed a new undo entry, with the command's `UndoLabel` and
  the step's `info`, inside the run (a listener must not run a command). Not for a run merged into an open entry, a
  run with `undo = false`, an undo, a redo, or a step without an inverse.

- **Effects are values.** Where the web calls `ctx.ui` (notify, select, completed, ask, confirm, pickList), a command
  returns `Info.kt` data: a step's `info` (`Closed`, `Deleted`, `Detached`, `Skipped`, `DateRemoved` — Android's own, from
  `task.schedulePreset` clear, for the "Date removed" notice of the editor's "Remove from calendar" —, ...) or an `Effect` the UI
  carries out, then runs the internal data half (`AskDeleteScope` → `task.deleteRepeat`, `ConfirmListDelete` →
  `list.trash`, `ConfirmTagDelete` → `tag.trash`, `ConfirmPurge` → `trash.purgeNow`, `ConfirmEmpty` →
  `trash.emptyNow`, `PickList` → `task.move` at `TaskMove.END`). Notice days are epoch days on the device's clock (the
  web's `chip`). The reject notice is the app's (it listens to the engine).
- **An index counts the rows the Tasks screen shows** (`Reads.placeable`, the web's): the shown open siblings and, under a
  parent while the synced "hide completed subtasks" is off (owner 2026-11-24), the closed subtasks too (only "hide
  notes" leaves one out: "hide scheduled" never hides a closed task's row; the web's `placeable` also asks
  `hiddenInSidebar` there, which its rows do not). `task.move`'s index and Move up / down read it; a list's top level
  counts open tasks only. A closed subtask moves by `task.move` (a drag) and stays closed; Move up / down stay for open
  tasks. `sidebar.toggleCompletedSubtasks` flips the preference (no undo step).
- **Single forms only** (multi-selection is not in v1): no `{items}` sets, so `Projection` is used only where a step is
  built in parts (`task.deleteRepeat`'s follow); it rebuilds an index key after an add instead of splicing.
- **The inverse's patch** is the pre-image's masked fields laid over an empty row with `Rebase.rebase` (an UPDATE of
  the empty row), so `:sync`'s mask tables stay internal; a link's two create fields are copied by hand (a link is
  immutable in the rebase). Nothing in `:sync` was made public for this module.
- **`task.create`** generalises the web's targets: an explicit `listId` (else the Inbox), an optional `priority` and
  `tagId` (the web's priority and tag groups, any list), a `description` (the capture queue's), a client-made `id`.
- **Not ported:** UI effects (`task.new`, `task.startRename`, `task.open`, editors, `list.new`, `list.pickParent`,
  `tag.startRename`, `theme.pick`, `motto.edit`, palette / sidebar / calendar view state), `app.undo` / `app.redo`
  (the UI calls `Runner.undo` / `redo`), `task.duplicate` / `task.copy`, `task.shift`,
  `task.pickCover` / `list.pickCover` (UI effects: the app opens `:feature:covers`' picker, which runs the internal
  `task.setCover` / `list.setCover`), attachments, account and
  notifications commands, a command's own `inverse` (no definition uses it). Move up / down follow the list order only:
  the web's header-bar branch for a calendar selection is `task.headerMove` here. Titles are static English labels.
- **Kept web behaviour to note:** `task.headerMove` to another day writes no default reminders (the web calls
  `setSchedule` without the user's defaults there); where the web asserts `headerDropKeys(...)!` for a schedule move,
  a null (the bar already there) writes the schedule without keys instead of throwing.
