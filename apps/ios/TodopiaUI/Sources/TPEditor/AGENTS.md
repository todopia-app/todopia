# TPEditor

- **What:** The task editor every task opens in (iOS spec §2, §7; Android spec §8.3): a sheet with a medium and a large
  detent in the web popover's anatomy, the date panel (presets, month grid, time range, all day, repeat, reminders) as a
  second sheet, the description as Markdown, subtasks, the list picker, tags, the ⋯ menu, the cover strip. A port of
  `apps/android/feature/editor` (itself the web's `widgets/TaskEditor.svelte`, `SchedulePanel.svelte`, …).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit (TPCore, TPProto, TPSync, TPModel, TPCommands), TPDesign, TPPlatform (`Haptics`),
  TPComponents (`PlannerContext`, `StoreRevisions`, `CoverImages`), SwiftUI, UIKit, Observation.
- **Must not import:** other features, TPAppShell.

## Public API (for the shell)

- `TaskEditor(context: PlannerContext, target: EditorTarget, actions: EditorActions, folds: (any HeadingFolds)? = nil)`
  and the short form `TaskEditor(context:target:onClose:requestReminderPermission:openTask:reported:)`. Use it as a
  sheet's content (`.sheet(item: $target) { TaskEditor(…) }`): it sets its own detents (`.medium`, `.large`, kept across
  re-targets) and drag indicator. A new `target` re-targets the sheet (fresh content, the old target's typing saved).
- `EditorTarget`: `.task(id:occurrence:)` (an occurrence `YYYY-MM-DD` of a repeating series the editor was opened from)
  or `.draft(EditorDraft)`; `EditorDraft(when:listId:parentId:)` with `When` = `.none`, `.allDay(from:to:)` (epoch days),
  `.at(day:minute:)` (the user's default duration), `.schedule(Schedule)` (a drawn slot).
- `EditorActions(close:openTask:reported:celebrate:requestReminderPermission:showInCalendar:pickCover:)`: `close` dismisses
  the sheet (a delete, Close, ⌘↩, the task gone elsewhere); `openTask` re-targets (subtasks, breadcrumbs, a detached copy,
  a skipped occurrence); `reported(StepInfo)` is the step's notice with Undo; `celebrate(ids)` a completion moment;
  `requestReminderPermission` runs when a reminder is added; `showInCalendar` (nil hides the footer's calendar button);
  `pickCover` (nil hides "Set cover…" / "Change": v1 shows covers, does not pick them); `editingChanged(Bool)` when a
  field (title, description, a subtask or tag field) takes or gives up the keyboard, and false when the sheet goes (the
  shell hands `⌘Z` to the field's typing undo meanwhile).
- `HeadingFolds` (`folds(of:)`, `setFolds(_:of:)`), `MemoryHeadingFolds`, `DeviceHeadingFolds` (the device's defaults;
  the editor's store when the host gives none), `withHeadingFolds`, `maxFoldedTasks` (200): the
  device's folded headings of descriptions; without the shell's store they are the device's defaults' (they used to
  last only while the sheet did: a fold was gone on the next open).

## Layout

```
EditorTarget.swift   EditorModel.swift (EditorController.kt)   EditorStrings.swift (strings.xml)
Sheet/        TaskEditor (TaskEditorSheet.kt) · EditorSheet (EditorContent.kt: bar, breadcrumbs, title, occurrence)
Schedule/     SchedulePanel (+ MonthGrid, TimePicker, small controls) · RepeatSection · RemindersSection ·
              RepeatRules · RepeatLabels · ScheduleText (ScheduleText.kt + the pure parts of the panel, reminders, grid)
Description/  Markdown · MarkdownEdits · MarkdownTables (GFM tables, web table-markdown.ts) · Folds (+ HeadingFolds.kt) ·
              Utf16 (the Kotlin string model) · LiveMarkdown (pure: the live look as ranges) · LiveFolds (pure: folded
              headings, carried over edits, opened by the caret) · LiveEditing (pure:
              caret, Backspace, replacements, input rules, pending marks, links) · LiveMarkdownField (LiveStyler,
              LiveGlyphs, LiveLayoutManager, LiveTextView) · RichPaste · DescriptionSection (the field's
              representable, the formatting bar)
Subtasks/     SubtaskModel · SubtaskSection        Footer/  FooterModel (lists, tag query) · EditorFooter
Cover/        CoverStrip (the photo through TPComponents' `\.coverImages`, the app's one loader)
```

## Invariants

- **Every control is one command** through `PlannerContext.run` with the web's ids (root invariants 2–4); the editor holds
  only transient state (the title and description being typed, an open panel, a question). A panel session shares one
  coalesce key (`sched:` / `repeat:` / `remind:`), a description session another (`desc:`): one undo step each. A title
  edit is one `task.rename` on commit (Return, losing the keyboard, closing): one undo step however many keystrokes.
- **Nothing is written until the user changes something.** A draft is created by exactly one `task.create` (schedule,
  list, priority, description) on its first non-empty title commit; closing it without a title creates nothing. Showing
  the editor or the panel writes nothing (`EditorViewsTests`).
- **Reads go through `context.reader`, observed through `context.revisions`** (every model read touches the revision of
  its kind). The model re-arms a `withObservationTracking` on `revisions.tasks`: a remote edit shows unless the user is
  typing that field, and a task deleted or purged elsewhere closes the editor (`EditorModel.storeChanged`, one main-actor
  hop after the change).
- The fields differ from the store exactly when the user edited them (`syncedTitle` / `syncedDescription`).
- Time per root invariant 10: the panel's transitions are TPModel's (`pickDay`, `pickRange`, `setAllDay`, `setStart`,
  `setEnd`, `preset`) on the device's zone; a timed schedule is instants + zone, an all-day one floating dates; dates in
  this module are epoch days.

## Decisions not dictated by the Kotlin

- **The description is what you see is what you get, read-only and while edited** (owner 2026-11-28 on the iPhone:
  "Markdown editing is still broken"; the target is the web's TipTap editor, `widgets/editor/MarkdownEditor.svelte`).
  The storage of a **TextKit 1** text view (`UITextView(frame:textContainer:)` over `LiveLayoutManager`) is the Markdown
  source byte for byte, so the binding, the web and Android get the source as typed and an untouched description saves
  back identical (`LiveFieldTests` runs the web's whole corpus, read-only and editable). Chosen over an attributed model
  that serializes to Markdown: no serializer to keep lossless, no canonicalizing of untouched lines, offsets shared
  with the bar's pure edits. `LiveMarkdown.swift` reads each line (prefix, inline spans, nested quotes with their
  headings and lists, lazy continuation lines, the web's numbering, entities, fences, tables; an edit re-reads only
  the lines it changed). `LiveStyler` turns that into attributes, restyling only the lines whose text or context
  changed (a revision counter from the storage's delegate, never a string compare: a keystroke in 600 lines is about
  2.6 ms in a debug build on the simulator, `typingInALongDescriptionStaysWithinAFrame`) and the lines of characters
  an edit wrote (they took the typing attributes: a text assigned whole is restyled whole). The field's height is its
  kept layout's (`fittingHeight`, also `intrinsicContentSize` and `sizeThatFits`): `UITextView.sizeThatFits` lays the
  whole text out again, 45 ms per keystroke at 600 lines; the container (`LiveTextContainer`) never takes the view's height (a
  text view that does not scroll sets it on every resize: the text below went unlaid and each new line laid the whole
  text out again). VoiceOver's value is cached per restyle (a snapshot of 600 lines took 6.5 s),
  its actions built when asked. **No syntax is drawn:** a
  character marked `.liveGlyph` is a null glyph (`LiveGlyphs`, the layout manager's delegate) or, for a code chip's
  backticks, a blank of the chip's padding; an entity's first character is drawn as its scalar. A list item's or a
  quote's room is a paragraph indent; `LiveLayoutManager.drawBackground` draws code grounds and chips, quote bars (one
  per level), bullets (disc, circle, square by depth), the item's number as the web counts it, the checkbox
  (`TPDesign.CheckboxArt`, the app's box at rest; circular corners: `UIBezierPath`'s continuous ones turn a small box
  round), rules, table grids and fold chevrons from a `LiveDecor` snapshot. A newline is never a null glyph (it would
  join two lines), and a line with every character hidden keeps a zero-width glyph (null glyphs after a newline
  belong to the fragment before it: an empty item's box was drawn on the line above). A blank line between blocks is the web's block gap, a whole line only with the caret on it. Bold
  and headings take the theme family's weight axis (`LiveLook.font(size:weight:)`), italic its italic face or a
  slant: a variable family has no symbolic traits to add.
- **Typing follows TipTap (`LiveEditing.swift`, the coordinator):** the caret never rests in a prefix or among hidden
  markers (it rests inside a mark that ends there, outside one that starts there, inside at a line's start; an arrow
  step passes the run; the typing's own caret stays, so `**x**` typed ends the bold); Backspace deletes the visible
  character, lifts a block at its start (a lifted item under another gets a blank line, else it would read as a lazy
  continuation), joins a paragraph to the block above (across a blank line), never joins a fence; a mark emptied goes
  with its markers; a mark left beside a space moves the space out; a replacement keeps the markers of marks it covers
  in part; `[ ] ` / `[] ` / `[x] ` make an item, Return closes a typed fence, leaves a code block from its empty last
  line, walks table rows (a new row after the last), continues an item from its continuation line, puts a blank line
  before a rule under a paragraph; a typed `|` in a table is `\|`. A bar mark with no selection is pending (TipTap's
  stored marks) and wraps what is typed next; a space typed at a bold text's end goes after its markers and keeps the
  bold pending. The link button asks for the address in an alert (the target is not on screen); in a link it edits or
  removes it. Copy puts the shown text and the Markdown (`app.todopia.markdown`) on the pasteboard; paste takes
  that Markdown, else rich text converted (`RichPaste.swift`: marks, links, lists, headings, the text's Markdown
  escaped), else plain text as Markdown. VoiceOver reads the shown text and has check / uncheck actions per item.
  Nothing is restyled under marked text (CJK input, dictation). Smart dashes, quotes and insert/delete are off.
- **Read-only is the same view** (`isEditable` false): a link opens (`.link` attributes), a box toggles and saves at
  once (`toggleTaskItem`, quoted items too), a tap elsewhere starts editing with the caret there. `MarkdownView` (the
  SwiftUI rendering) is gone.
- **Headings fold read-only and while edited** (owner 2026-11-28, as the web's `folds.ts`; a draft has no folds): a
  heading of level 1–3 with something under it has a chevron at its line's end (its text stops before it), a folded one
  ends in " …"; a press (or VoiceOver's Collapse / Expand action) folds the lines under it up to the next heading of
  its level or higher, collapsed to no height. The folds follow the text (`LiveFolds.swift`, pure): a caret or a
  selection that lands in a folded section (a tap, an arrow, Return at a folded heading's end, a Backspace that joins
  into it) unfolds what hides it; folding the caret's section moves the caret to the heading's end; a folded heading
  whose text is edited stays folded, its line carried over the edit (`carriedFolds`) and its new key stored
  (`EditorModel.setFolds` → `HeadingFolds`); a heading deleted or turned into another block drops its fold. The field
  changes its folds at once and tells the store after (`onSetFolds`, on the main queue: never inside SwiftUI's update);
  it takes the store's folds only when they changed there (`storeFolds`). Heading keys are read with the analysis
  (`LiveDoc.foldHeads`, names cached): folds cost a keystroke nothing measurable. The Markdown never changes.
- **Tables** (web: GFM pipe tables, `table-markdown.ts`, the corpus `table-*.md`; Android shows them as text): the
  field lines the columns up (pipes and the spaces around cells without glyphs, each column's rest a blank in place of
  the cell's closing pipe or kerning on its last character, the delimiter row hidden with no height, the grid and the
  header's ground drawn) and keeps a table wider than the field unaligned with its pipes dimmed. The bar's table button
  inserts the web's `/table` (a 3 × 3 empty table in the canonical form, the caret in the first header cell,
  `insertTable`). Not ported from the web: row / column controls (add, delete, move) — cells are edited as text; the
  field does not apply a column's alignment; a wide table does not scroll sideways. Its glyph is drawn in TPEditor,
  not a `DopeIcon` (that set mirrors Android's, `KotlinParityTests`).
- **Offsets are UTF-16 units** and patterns are ICU with the JDK's ASCII `\s` / `\d` spelled out (`Utf16.swift`): the
  Kotlin tests' offsets hold as written, and `UITextView`'s `NSRange` is the same unit.
- **The subtask list adds a row menu and VoiceOver actions** (Open, Move up / down, Make subtask, Move out: `task.move`,
  `task.indent`, `task.outdent`); the drag that reorders (the Kotlin's long-press drag) starts on a trailing grip
  only: a long press and a drag on the same row inside the sheet's scroll view fought the system context menu. Deeper
  levels (to 10) are edited by opening a subtask, as on Android.
- **The description field is synced, not reassigned** (`MarkdownTextView.sync`): SwiftUI updates it on every
  keystroke, and assigning its font, colour or text then commits or cancels marked text (CJK input, dictation). The
  style is assigned only when it changed; while `markedTextRange` is set the text and selection are the view's own.
  The view keeps the string it last handed the binding (`boundText`): an update carrying that same string compares
  nothing (a 50 KB description compared per keystroke cost milliseconds).
- **The ⋯ menu's cover entries:** "Remove cover" and "Use list cover" as on Android; "Set / Change cover…" only with a
  host `pickCover` (covers are shown, not picked, in v1).
- **The time picker** is SwiftUI wheels (hours; minutes in 5-minute steps plus the current minute; AM / PM on a 12-hour
  clock from the synced time format), the Kotlin's two lists in the platform's idiom.
- **⌘↩ / ⌘⌫:** hidden buttons with keyboard shortcuts; ⌘⌫ is the menu's Delete (a repeating task asks the scope first).
- **Repeat on a subtask** (ADR 0068): `RepeatSection` draws for any open task, a subtask too; the date panel leaves it
  out while the panel is `refused` (a backlog subtask of a backlog parent takes no date, so no rule either: C4).
- **Haptics:** `Haptics.shared.completed()` when the checkbox closes a task or a subtask, `lifted()` / `stepped()` on a
  subtask drag and drop.

## Non-obvious facts

- The model is internal; tests drive it directly (`EditorModelTests`, a real `PlannerContext` over `StorePlannerReader`,
  `StoreRevisions` and a `Runner` whose sink is a rebase store) and host the views in a window (`EditorViewsTests`).
- `ModelHolder` keeps one model per target, outside observation; a host-driven re-target saves the old model's typing one
  main-actor hop later (a command must not run inside a view update). `EditorModel.openTask` saves before re-targeting.
- The title's `TextField(axis: .vertical)` is a `UITextView` too: the description field is found by its accessibility
  label in tests.
- `TPModel.Priority` (ints) and `TPDesign.Priority` (the checkbox's tone) share a name: `uiPriority` converts.
- The strip loads the editor rendition (`CoverSize.editor`, 1080 px) through the shell's `\.coverImages` (nil in tests
  and previews: the cover's `color` only); a failure shows the colour, and the loader reports only what is not the
  network being unreachable.
- Not ported: `LiveMarkdown.kt`'s paragraph runs and clipboard fix (Compose workarounds; UIKit copies the source),
  `EditorPreviews.kt`, `LatestEditorActions` (the holder hands the latest
  `EditorActions` to the model on every update instead), the Compose sheet and menu plumbing.
