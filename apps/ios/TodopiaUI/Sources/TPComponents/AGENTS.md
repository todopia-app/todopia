# TPComponents

- **What:** Shared composite UI: the session's `PlannerContext` and `StoreRevisions`, the undo surface (`CommandHost`,
  `undoSurface`), and the rows the Tasks screen,
  search and the editor reuse — `TaskRow`, `ListRow`, `ListDot`, `TagChip`, the schedule text, the inline `RowField`,
  the tree indent and the row covers. Ports of `apps/android/components` (each file names its Kotlin source).
- **Layer:** 5 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit, TPDesign, TPPlatform.
- **Must not import:** features, TPAppShell.

## Rows (`Rows/`, `Cover/`)

| Swift | Kotlin (apps/android/components) |
|---|---|
| `Rows/TaskRow.swift` (`TaskRowModel`, `TaskRowMeta`, `TaskRowActions`, `TaskRow`) | `TaskRow.kt` + the search `HitRow` second line |
| `Rows/ListRow.swift` (`ListRowModel`, `ListRow`) | `ListRow.kt` |
| `Rows/TreeIndent.swift` | the indent half of `ListRow.kt` (`treeOffset`, `listIndent`, `taskIndent`) |
| `Rows/ListDot.swift`, `Rows/TagChip.swift`, `Rows/RowField.swift` | same names |
| `Rows/ScheduleText.swift` (`ScheduleWords`, `formatSchedule`) | `ScheduleText.kt` |
| `Rows/RowText.swift` (`displayTitle`, `subtaskProgress`, `priorityTone`, `marked`, …) | `RowItems.kt` / `SearchRowViews.kt` helpers |
| `Cover/CoverPhoto.swift`, `Cover/CoverViews.swift`, `Cover/CoverImages.swift` | `cover/CoverPaint.kt`, `cover/RowCover.kt`, `cover/CoverImages.kt` |

## Undo surface (`CommandHost.swift`, `UndoSurface.swift`)

Port of `apps/android/app/src/main/kotlin/com/todopia/app/shell/CommandHost.kt` (notices only; the questions, sound and
fanfare are later rounds') and the web's `app/reject.ts`.

- `CompletionSound` (`Sound/`, the Kotlin's `CompletionSound.kt`): one per process (the shell's), an `AVAudioEngine` built on
  the first sound and stopped after 4 s idle, `.ambient` (mixes, silent on the silent switch); synthesized voices
  rendered by TPDesign's `CompletionSynth` per streak step on its queue, the next step ahead; Christmas's bells are the
  web's two clips (`Sound/Clips`, a package resource) decoded on `prepare`; a sound later than 150 ms is dropped; a
  failure reports `sound` and silences it for good. `completionVoice(_:theme:)` / `chosenVoice` map the synced choice.
  `CommandHost.sound` / `.voice` (set by the shell) play a completion step's voice (`Closed.celebrate` non-empty: never
  won't do, an undo or a redo).
- `CommandHost(runner:rejections:snackbar:locale:now:)`, one per session: a new undo step's notice with Undo (`noticeOf`,
  Kotlin's table by command id: closes / reopens, deletes, list / tag deletes, restores, backlog, notes, skip, a date preset
  ("Date removed", else "Scheduled": the Tasks screen's "Today" swipe; the date panel runs `task.setSchedule`), and
  moves / reschedules / priority only for `run` — a tab's gesture, `fromTabs`); "Couldn't do that" on a runner failure;
  a reject's notice (the web's `REJECT_MESSAGES`, none for a `task_tag` PURGE `NOT_FOUND`; Android shows none). Any
  history change takes the notice away. `undo()` / `redo()`, `execute` (= `run`, for TPCalendar's protocol),
  `suspendsUndoKeys` (an editor's text field owns `⌘Z`), `release()`.
- `View.undoSurface(_:bottomInset:)`: TPDesign's `SnackbarHost` at the bottom (`bottomInset` + 8 above the edge, the
  safe area ignored), `⌘Z` / `⇧⌘Z` as zero-size key-command buttons (off with nothing to undo / redo), and the
  system-style "Undo <command>" alert on `ShakeGesture.notification` (posted by the shell's windows).
- Strings: `NoticeTexts`, keys of the app's catalog with Android's English.
- Tests: `Tests/TPComponentsTests/CommandHostTests.swift` (a runner over a `MapPlannerReader` and a recording sink).

## Drag (`Drag/TaskDrag.swift`)

The seam a task crosses from the Tasks panel onto the calendar (Android's `drag/DropZones.kt` `DragTask`; features never
import each other). `TaskDrag.provider(for:)` is a task row's drag item (type `app.todopia.task`, `.ownProcess`, the id
as its data and its `suggestedName`); `TaskDrag.taskId(in:)` reads the id from a local drop session synchronously while
it hovers (an in-process session hands the same provider over), `taskId(of:)` from a provider. Tests: `TaskDragTests`.

The other direction, a calendar card or bar dragged onto the Tasks panel (`Drag/TaskDropZones.swift`, Android's
`DropZones` / `DropZone` / `CrossDrag`), is the calendar's own UIKit drag, which keeps its touch beyond the grid's edge:
`TaskDropZones` (one per session, made by the shell) holds the zones weakly, `zone(at:)` the one on screen under a window
point (the last registered first); a `TaskDropZone` gives its window `dropFrame` (nil off screen), `over` (→ `ZoneHover`:
`.target`, `.blocked` "not allowed", `.none`), `leave` and `drop` (runs its one command). `CrossDrag` is the source's side:
`move(to:)` tells the zone under the finger and the one it left, `drop(at:)` runs the zone's drop only over a `.target`.
Tests: `TaskDropZonesTests`.

## Invariants

- **A row is one equatable value.** `TaskRow` / `ListRow` are `Equatable` over their model (`TaskRowModel`,
  `ListRowModel`: `Hashable`, `Sendable`), never over their closures: the actions act on the model's id, so a list can
  wrap a row in `.equatable()` and SwiftUI skips a row whose model did not change. No `GeometryReader`, no `AnyView`.
- **Gestures belong to the list.** A row has no swipe and no long press: the list that holds it adds `.swipeActions`,
  `.contextMenu` and its VoiceOver moves.
- **One VoiceOver element per row.** Label = the name ("Untitled task" / "Untitled list" when empty); value = state,
  schedule, marks, second line; activation opens the task (toggles a list); "Complete" / "Reopen", "Expand" /
  "Collapse", "Add task" are actions. A list row's "⋯" menu reaches VoiceOver as the context menu the list attaches.
- **Strings** are keys of the app's catalog with English defaults (`RowStrings`, `ScheduleWords.localized`); a title is
  always `verbatim`.

## Non-obvious facts

- `TaskRowModel.done` is the struck "done" look; `closed` is done or won't do (muted). `depth` is the tree depth that
  places the checkbox (the sidebar row's depth + 1).
- `marked` takes TPModel's UTF-16 `MatchRange`s and sets `inlinePresentationIntent = .stronglyEmphasized` (bold; Android
  uses SemiBold): `AttributedString` has no weight attribute SwiftUI's `Text` reads alone.
- Covers are shown, not picked (spec §2). `CoverImages` (main actor) dedups loads per URL, decodes off the main actor
  (`byPreparingForDisplay`) and keeps decoded images in an `NSCache` by pixel cost; the shell provides one through
  `\.coverImages` (nil: the stored colour only — tests and previews); it is the one loader of the app (the editor's
  strip uses it too). A failed fetch is reported (`cover.load`) unless it is the network being unreachable or a
  cancellation (`CoverImages.isReported`): scrolling covers offline must not flood the journal.
- TPModel and this module both name a `TaskRow` and a `ListRow` (the sidebar's row values, the row views): a file that
  imports both spells the views `TPComponents.TaskRow` (TPTasks aliases the model's as `SidebarTaskRow`).
- Tests: `Tests/TPComponentsTests` (the Kotlin `ScheduleTextTest`, the row helpers, indent relations, covers, the
  models' VoiceOver text and equality, the photo loader).
