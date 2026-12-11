# :feature:tasks

**What:** The Tasks screen: the sidebar's rows as a screen (spec §8.3); the Backlog and Trash screens it opens (spec §2).

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components and below.
**Must not import:** other features, :app.
**Ports:** web/src/lib/features/sidebar/** (`Sidebar.svelte`, `rows.ts`), `web/src/lib/model/drop.ts` (`resolveDrop`);
`web/src/lib/features/trash/**` (`Trash.svelte`, `entries.ts`), the backlog mode of `Sidebar.svelte` (M5a).

## API

```kotlin
@Composable fun TasksScreen(planner: State<PlannerSnapshot>, state: TasksState, actions: TasksActions, modifier: Modifier = Modifier,
                            zones: DropZones? = null, showSearch: Boolean = true)
data class TasksState(groupBy: GroupBy = LIST, collapsed: List<String> = [], hideScheduled: Boolean = true) // toView() / of(SidebarView)
interface TasksActions   // toggleDone, toggleWontDo, createTask, rename, move, setPriority, unscheduleTo, toBacklog, toNote, toTask, delete,
                         // openTask, scheduleTask, placeOnCalendar, createList, renameList, setListColor, moveList, deleteList, pickListCover, removeListCover,
                         // setHideCompleted, setHideNotes, setHideCompletedSubtasks, openBacklog / Trash / Settings / Search,
                         // persistState
object NoTasksActions    // does nothing (previews)
```

The app maps each action to one command (one undo step) and `persistState` to the device's stored `SidebarView`
(`parseSidebarView` / `toMap`). `TasksPreviewData` is the seeded store of the previews and the tests.

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **The screen writes nothing.** Every user action is one [TasksActions] call; the screen keeps its own copy of the view
  state and reports every change at once, so it never waits for the app.
- **Rows are the model's.** `sidebarRows(reader, options, now)` is rebuilt only when the snapshot's revision or the
  options change (`remember`), never per frame; one lazy item per row, keyed by the row key.
- **A drag names rows by key, never by index.** A hit on the lazy layout maps to the current rows by the item's key
  (`rowIndexOf`: the layout can be one composition behind the rows, and the long press's timer can fire in between);
  the faded (lifted) rows and the tinted target are row keys, so a row list that changes under a drag (a store change, a
  completion) fades and tints the right rows; a dragged row that leaves the rows (trashed, moved or closed elsewhere)
  ends the drag with no drop.
- **Editing paused** (billing spec §5.4): `TasksActions.canEdit` false makes `TasksHost.editOrSayPaused()` call
  `editingPaused()` (the app's notice) instead of opening the inline drafts (task, subtask, list), a rename field,
  lifting a row (`lift`), a checkbox / swipe / menu Complete or Won't do, a menu's "Move to…" step (`openMovePicker`,
  the menu closes) or a list's "Set cover…" / "Change cover…". The left swipe's `placeOnCalendar` and the cover picker
  are the app's to refuse as well (`:app` `TasksHost`).
- **A drag writes once, on the drop**: the ghost is a `graphicsLayer` translation, the indicator is drawn from state read
  in the draw phase, the target is resolved on every move from the row list (`resolveDrop`).

## Non-obvious facts

- **The list has a fast-scroll thumb** (`:ui`'s `lazyListScrollbar` on the list's box; owner 2026-11-24).
- A task row's "+" (an open task or backlog task, not a note, below the depth limit) opens the inline subtask draft
  after its subtasks (`TasksHost.openSubtaskDraft`, `SubtaskDraftItem`, `TasksActions.createSubtask`; owner
  2026-11-23); where the rows have no place for it (Priority or Tag grouping) it opens the task's editor instead.

- **Completion lingers**: a task closed from here keeps its row (the model's `lingering` option) for the checkbox's moment
  plus 50 ms, then moves to "Completed (N)"; a repeating task (a real series, `Series.of`: `TasksHost.toggleDone`
  decides for the box, the swipe and the menu's "Complete" alike) never closes, its box celebrates instead; with the
  system's animations off the row moves at once. A completion that moves the task to today (the synced default) keeps the row in
  place for the linger under "hide scheduled" too. A won't-do lingers too (no moment).
- **Drag** is one gesture over the whole list (`reorderGesture`): the pointer is watched in the initial pass without
  consuming, so taps, row swipes and scrolls work; a rest of the long-press time within the touch slop lifts the row
  under the finger where it rests then, not where it went down (a list stopped from a fling follows the finger at once,
  so the row moved with it), with a haptic, and consumes the rest of the pointer, so the release is no tap.
- **Its callbacks are held by identity** (`rememberLatest`, not `rememberUpdatedState`): the screen passes references
  to local functions (`::lift`, `::update`), and a Kotlin reference to a local function equals every other reference to
  it whatever it captured, so `rememberUpdatedState`'s structural policy kept the first composition's: the gesture read
  the first row list for the screen's life, and a long press after any change of the rows lifted whichever row had the
  pressed row's index in it (the owner's "I pressed one task and it picked another", 2026-11-23).
- **Edge auto-scroll** while lifted, in px per second (the same at 60 and 120 Hz), only from an armed edge band: the band
  the lift happened in arms once the finger leaves it or goes a touch slop further towards that edge, so a row lifted
  near an edge and held still stays where it is.
  Lifts: open task rows and non-Inbox list rows in List mode; Priority mode drops on a group (`setPriority`); Tag mode has
  no drags (no retag callback). A drop's index counts the open rows the sidebar shows without the moved one;
  `END_INDEX` (`Int.MAX_VALUE`) appends.
- **Closed subtasks in place** (owner 2026-11-24, the web's): while the synced "hide completed subtasks" is off (the
  default) a parent's closed subtasks keep their rows under it (also in the Backlog). They count as siblings
  (`DropRules.doneSubtasks`, `StoreDropRules`), a drop lands before or after one (its halves: never inside), and a closed
  subtask lifts and reorders among them like an open one (List mode); it is carried to no other surface (`crossItem`).
  A closed top-level row still does not lift. The commands count the same rows (`:commands` `placeable`).
- **Cross drags** (landscape spec §4, with `zones`): a lifted task row whose pointer is over another surface's zone (the
  calendar, a portrait tab) is handed to it through `CrossDrag`: the list's ghost hides when the zone draws, no target,
  no edge scroll; released there, the zone's `drop` runs and the list calls nothing. In Tag mode task rows lift too
  (they move nowhere in the list, only across). The list box is a `DropZone` (`PanelZone`) for calendar items: a card
  dragged in shows as a row under the finger (`DragController.enter`, `external`), resolves as an outside drag
  (`DragItem.Task.offCalendar`: `DropRules.source` gives its place from the store, its own row or group is a target, the
  web's `samePlace`) and drops as `unscheduleTo` (`TaskDropTo.Move` / `Priority`); a repeating task is "not allowed"
  (blocked, reject haptic), Tag mode has no target. The pointer beside the list (x outside it) resolves nothing.
- **The left swipe** (owner 2026-11-23, landscape spec §5.1): an open row's is `placeOnCalendar` (the app shows the
  calendar with the task waiting for a tap on a time or the all-day row; it defaults to `scheduleTask`); a closed row's
  (done; a won't-do row has no swipe) stays `scheduleTask` (its editor: a closed task takes no date by a drop). The menu's
  "Schedule" stays `scheduleTask`.
- **Row menu**: the `⋯` button (the web's coarse pointer) opens it; the long press is the drag. A task's menu: Rename,
  Complete / Reopen, Won't do / Reopen, Schedule, Move to…, Move to backlog, Convert to note / task, Delete, Priority.
  A list's: New sublist, Rename, Move to…, Set / Change cover…, Remove cover, Delete (a confirmation when it holds
  anything), Colour; the Inbox its cover entries and Colour.
- Inline fields: a task or list draft is the model's `Draft` row; Enter creates and keeps adding, losing focus creates
  when there is text, Back closes without creating. A rename commits on Enter or blur, Back cancels.
- **Collapse all / Expand all** (owner 2026-11-25), the top bar's chevrons before Search (converging to fold, parting
  to open): everything that folds (`groupKeys`: every live task with a live subtask, then each live list, nested ones
  and the Inbox included, the priorities, or the tags and "No tags") folds, or opens when all of it is folded
  (`TasksHost.toggleAllGroups`). Device view state like a fold by hand, not a command; the web has no counterpart yet.
- The panel menu (`⋯` in the top bar) holds Settings first (it shows without scrolling the menu; the wide layout's only
  way in, android settings 2026-12-02), then the grouping, hide scheduled (device), hide completed, hide completed subtasks
  and hide notes (synced: `setHideCompleted` / `setHideCompletedSubtasks` / `setHideNotes`), New list, Backlog and Trash;
  Search is its own button.
- **Covers (list covers spec §4.4–4.6):** a list row shows the list's own cover, a task row the task's own only (an
  inherited list cover is never repeated on its tasks' rows), in the synced look (`Preferences.sidebarCovers`,
  `rowCoverLook`); the Backlog's rows too. A list's menu has "Set cover…" / "Change cover…" (`pickListCover`: the app
  opens `:feature:covers`' picker) and, while it has one, "Remove cover" (`removeListCover`); the Inbox's too, before its
  Colour. A task's cover entries are in the editor's ⋯ (a phone's row menu is long already). `TasksCoversTest`.
- **List multi-selection (ADR 0039) is not ported:** see `docs/plans/2026-11-22-android.md` (As-built, list covers).
- Not here: subtask drafts (`Draft.NewSubtask`: no action for it), the web's multi-selection, duplicate.
- Strings are `values/strings.xml` and `values-ru/strings.xml`.
- Tests: `TasksCrossDragTest` (the zone's drops and refusals, a row carried onto another zone and back), `TasksScreenTest`
  (rows, menus, a drag on a screen that holds every row), `TasksDragTest` (a list three
  screens tall: which row a long press lifts after a scroll, a fling, a creep, a change of the rows; drops through the
  real `task.move` / `list.move` on a `ScreenStore`, as the app runs them; the edge bands), `ReorderDragTest`
  (`rowIndexOf`, `rememberLatest`, the edge arming), `DropTest` (`resolveDrop`). The ghost carries the test tag
  `DRAG_GHOST`.

## Backlog and Trash

```kotlin
@Composable fun BacklogScreen(planner: State<PlannerSnapshot>, runner: Runner, actions: BacklogActions, modifier: Modifier = Modifier)
interface BacklogActions { back(); openTask(taskId); scheduleTask(taskId); closed(info: Closed) = Unit; movedOut() = Unit }
@Composable fun TrashScreen(planner: State<PlannerSnapshot>, runner: Runner, actions: TrashActions, modifier: Modifier = Modifier)
interface TrashActions { back(); restored(kind: TrashKind) = Unit }
```

- **Both write through the runner they are given** (invariant 3), not through an actions interface: Backlog's "Move to list"
  is `task.toggleBacklog`, its checkbox / swipe right `task.toggleDone`; Trash's Restore is `trash.restore`, Delete forever
  `trash.purge` (the command's `ConfirmPurge` effect opens the question) then `trash.purgeNow` after Confirm, Empty trash
  `trash.empty` (`ConfirmEmpty`) then `trash.emptyNow`. The two "forever" steps have no undo entry (ADR 0016).
- **`TrashEntries.kt`** is the pure port of `entries.ts`: per batch the root, its name, what went with it, the days (whole
  days on the snapshot's clock: the screen rebuilds the entries when the revision or the minute moves, never per frame),
  `blockedBy` for a nested entry (its Restore is disabled; "In “Sub”, which is in the trash"), a batch whose container is
  missing (being purged) or with several roots is hidden, newest deletion first. The texts are the screen's (plurals in
  `strings_trash.xml`, Russian included).
- **The backlog is `sidebarRows` in `SidebarMode.BACKLOG`** (lists with backlog tasks only, no "Completed", no add rows);
  collapse state is local to the screen. A task closed here lingers for the moment's length, then leaves. The app sets the
  runner's `CommandEnvironment.panel` to `Panel.BACKLOG` while the screen shows (a reopened undated task stays in the
  backlog). A subtask of a backlog task cannot come out alone: its "Move to list" is disabled until its parent moves.
  Left swipe is "Schedule" (a date takes a task out of the backlog, A15): `scheduleTask`.
- Trash's "Restored" and Backlog's "Moved out" notices are the app's (with Undo): the screens report them through the
  actions. The Trash list is a lazy column (the web's is unwindowed: bounded by 30 days of deletes).
- Tests: `TrashEntriesTest` (the web's `entries.test.ts`), `TrashScreenTest`, `BacklogScreenTest` over `ScreenStore`
  (the runner's mutations applied by the sync layer's pure rebase, a batch RESTORE / PURGE over the batch's rows).
