# TPTasks

- **What:** The Tasks screen (the web's sidebar as a phone screen): Inbox and the nested coloured lists with their
  tasks inline, grouping List / Priority / Tag, "Completed (N)", notes, won't do, subtasks, "+ Add task", drafts, the
  backlog and the trash as panels of the same screen. Port of `apps/android/feature/tasks` (spec Android §8.3).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit, TPDesign, TPPlatform, TPComponents.
- **Must not import:** other features, TPAppShell.

## Public API (what the shell calls)

- `TasksModel(context: PlannerContext, view: SidebarView = SidebarView(), seams: TasksSeams, lingerMs:)` —
  `@MainActor @Observable`. Read: `view` (the device view state to persist), `panel` (`.lists` / `.backlog` /
  `.trash`), `rows`, `backlogRows`, `prefs`. `adopt(_ stored: SidebarView)` when another scene changed the stored view.
  `motionOn` follows Reduce Motion (the screen sets it).
- `TasksSeams(openTask:schedule:openSettings:openSearch:viewChanged:panelChanged:)` — `openTask(id, occurrence)` the
  editor; `schedule(id)` the menu's and the backlog's "Schedule" (no longer a task row's swipe, owner 2026-11-28) (the editor, for its date panel, as Android's
  `scheduleTask`); `viewChanged(SidebarView)` store it on
  the device **and** set `PlannerSession.hideScheduled` from it; `panelChanged(Panel)` set `PlannerSession.panel` (the
  commands read both through `CommandEnvironment`).
- `TasksScreen(model:)` — put it in a `NavigationStack`; it sets its title and toolbar (collapse all, ⋯; "Lists" back
  and Empty trash in the panels). The shell's own toolbar (search, ＋) merges with it.

## Layout

```
Model/  TasksModel (TasksHost.kt + the screen's logic + the app's command mapping), TasksSeams, SwipeTone (the
        swipe actions' fills), Drop (Drop.kt),
        ReorderGap (iOS: the native reorder's gap onto Drop), TrashEntries (TrashEntries.kt), TrashTexts, RowNames
Views/  TasksScreen (questions, rename alert, toolbar), ListsPanel (one view per row kind), Menus (Menus.kt),
        BacklogPanel (BacklogScreen.kt), TrashPanel (TrashScreen.kt), RowChip (the lifted row's outline)
TasksStrings.swift  the catalog keys with English defaults
```

## Invariants

- **Every action is one command** through `context.run` (root invariants 2–4); nothing here writes the store. Effects
  become `TasksQuestion`s answered by the command's internal half (`list.trash`, `task.deleteRepeat`, `trash.purgeNow`,
  `trash.emptyNow`). Preferences (hide completed / notes / completed subtasks) are the synced setting commands; the
  grouping, collapsed keys and hide scheduled are device state reported through `viewChanged`.
- **Rows are memoised** on the store's revisions (lists, tasks, tags, links, settings), the options and today; a
  `List` over the flat row array keyed by the model's row keys, each row built only when shown and skipped by
  `.equatable()` when its model is unchanged.
- **A row's body reads `contentRevision(of:)`** (the revisions its kind draws from: a task row tasks + settings, a list
  row lists + settings, a group tags, a draft lists + tasks + tags). A `SidebarRow` is the tree's shape only; a rename,
  a priority, a date or a cover that keeps the shape would otherwise leave the old text on screen
  (`RowObservationTests`).
- **A task row's offers** (Move up / down, Make subtask, Move out, Add subtask, the backlog move) and the "Move to"
  targets walk siblings and lists: `offers(id)` / `shownMoveTargets(id)` work them out once per row and per store
  revision and view (a memo keyed by the revisions, the view, the panel and today), not on every render. 5 000 tasks: rows 28 ms cold and after a change, 0.007 ms memoised, 20 row
  models 0.1 ms (debug, simulator; `TasksPerformanceTests` prints them).

## Decisions (not dictated by the Kotlin)

- **Reorder is the native `List.onMove`** (UICollectionView's interactive move: lift, gap animation, edge auto-scroll,
  120 Hz, no gesture fighting the scroll view), not iOS 17 `draggable` / `dropDestination` (an item-provider drag built
  for cross-app transfer, with no position inside a row and no gap feedback in a `List`). A gap is resolved onto
  Android's `resolveDrop` beside the row it lands next to (`ReorderGap.swift`): before a task = its sibling there (right
  under a parent: its first subtask), before an add row = the end of that list, under a collapsed list = into it, a
  priority gap = the group above, a list before a list = its sibling. Nesting under the row a finger hovers is what the
  gap cannot say: **"Make subtask" / "Move out"** (`task.indent` / `task.outdent`) in the long-press menu and as
  VoiceOver actions, with "Move up" / "Move down". A refused place sends nothing (the list shows the store as it is).
- **The left swipe of an open row is "Today", then "Schedule"** (owner 2026-11-28: "move the task to the calendar").
  Android's open-row left swipe is `placeOnCalendar` (the calendar tab with the task waiting for a tap on a time,
  `ZoneHub.startPlacing`); the iOS calendar has no placing mode yet, so "Today" runs `task.schedulePreset` today (the
  web's "Date: Today": all-day today for an undated task, a dated one keeps its time) with the shell's "Scheduled" +
  Undo notice. Offered while the command is available (`TaskOffers.today`: not for a task already on today, a note, a
  closed row). `TasksModel.swipes(done:note:wontDo:canToday:)` is the action list.
- **Swipe fills are `SwipeTone`**: iOS draws a swipe action's title white whatever the label asks, so the fill is the
  half of a designed pair that white reads on (Complete / Today the highlight, Schedule the blue hue), in every theme (`SwipeToneTests`, Ann's highlight the owner's known failure). Sakura's pale `secondary` under a white
  title was unreadable.
- **Rename is an alert with a field** (Android renames in place); drafts stay inline (`RowField`).
- **The task row's "+" and "⋯" are the long-press menu** on a phone ("Add subtask" among its entries); a list row keeps
  its "+" and "⋯" (and the same menu on a long press).
- **No "Set cover…"**: covers are shown, not picked, in v1 (spec §2); "Remove cover" stays (a command).
- **A row carries its task to the calendar** (the wide layout; Android's drop zones, landscape spec §4): the reorder's
  drag item is TPComponents' `TaskDrag.provider(for:)` (`.itemProvider` on a liftable task row), and the native drag is
  a system drag session that leaves the list; the calendar beside the panel takes it (TPCalendar's `CarriedDrop`, one
  command on its drop). The list's own reorder is unchanged; nothing here knows of the calendar. Not ported: Tag
  grouping's lift (Android lifts a row there for the calendar alone), and the portrait tab switch while carrying a row
  (Android §5).
- **A card dropped here** (the wide layout; the calendar-to-sidebar spec, Android landscape spec §4 "Calendar → panel"):
  `TasksModel.dropZone` (`PanelDrop.swift`, a TPComponents `TaskDropZone` the shell registers) is the lists panel while
  it is on screen (`ListsPanel` reports its own and its rows' window frames: `onGeometryChange` in `.global`, a row
  gone off screen takes its frame away). A window point is a row and a fraction of it (`rowUnder`), the row a place
  (`resolveDrop` with `offCalendar`: the task's place from the store, its own row or group a target, `samePlace`), the
  place `task.unscheduleTo`'s arguments (`unscheduleArgs`); `offCalendarDrop` answers `.blocked` where the command is
  unavailable (a repeating task: its rule would go) and `.none` for a note, a closed or unknown task or the backlog /
  trash panels. The panel draws the place (`DropMarkView`: the insertion line at the depth's indent, or the row it goes
  into tinted), resolved once per row and quarter of it, not per move. The drop is one `task.unscheduleTo` (one undo
  step, "Date removed" with Undo). Tag grouping takes no drop (Android). The rows' frame readers sit on the row's
  content, before `.moveDisabled` / `.itemProvider`, and the list's overlay and frame reader after the list's own
  modifiers: chained after the row's list modifiers they broke the native reorder (a long press opened the menu and
  never lifted the row: the smoke suite's panel → calendar drag). Not ported: the panel's auto-scroll while a
  card hovers near its top or bottom edge.
- **A lifted row is a chip** (owner 2026-11-28: the dragged row read as a stretched translucent strip): the long-press
  menu's and the drag's previews are the row clipped to `RowChip` (`.contentShape([.dragPreview, .contextMenuPreview])`),
  a rounded chip around the checkbox and the title, measured only when the system asks for the path (a lift). Over the
  calendar the calendar hides the system preview and draws its own ghost; off it again the preview is the calendar's
  compact bar of the task.

## Non-obvious facts

- A completed row lingers `lingerMs` (the checkbox's moment + 50 ms) in place before it moves to "Completed"; a series'
  box celebrates instead. Tests pass `lingerMs: 0` and `motionOn = false`.
- Android's test seed keys (`a0`, …) are not valid sort keys here (a key may not end in '0', `SortKeys`): the iOS seed
  shifts them one step up; Android's commands never placed between them in its screen tests.
- Tests: `Tests/TPTasksTests` — `DropTests` (Android's `DropTest` + the gaps), `PanelDropTests` (a card off the calendar:
  the row under a point, the place, the refusals, the one command and its undo), `TrashEntriesTests`, `SwipeToneTests`,
  `RowChipTests`, `TasksModelTests`
  (the screen over `ScreenStore`, a `StoreReader` applying the runner's mutations with the pure rebase), the timing.
