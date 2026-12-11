# :feature:editor

**What:** The task editor (spec §8.3): a bottom sheet in the compact form (the web popover's anatomy) that drags up to full
screen, the date panel (schedule, repeat, reminders) as a second sheet over it, the description as Markdown text with a
rendered view, subtasks, tags, the list picker and the ⋯ menu.

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components and below (:ui, :commands, :model, :core, :sync), `androidx.activity.compose` (`BackHandler` of
the delete question) and `androidx.lifecycle.compose` (save when the app stops).
**Must not import:** other features, :app.
**Ports:** web/src/lib/widgets/{TaskEditor,SchedulePanel,SubtaskList,TagField}.svelte,
widgets/schedule/{RepeatSection,RemindersSection,ReminderEditor,ReminderCustom}.svelte, widgets/schedule/repeat-rules.ts,
model/{subtask-list,subtask-drop}.ts, ui/{MonthGrid,TimeField}.svelte (the time field as a picker); the Markdown the
description writes follows widgets/editor/corpus (TipTap's output).

## Public API (`com.todopia.feature.editor`)

- `TaskEditorSheet(planner: State<PlannerSnapshot>, runner: Runner, target: EditorTarget, actions: EditorActions, modifier,
  folds: HeadingFolds? = null)`: fills its parent; place it at the root, above both tabs, only while a target is open.
  Reads the snapshot, writes only through the runner. `folds` is the device's store of folded headings (without it they
  last while the sheet does).
- `HeadingFolds` (`get(taskId)` / `set(taskId, keys)`), `MemoryHeadingFolds`, `withHeadingFolds` (the device's map, least
  recently changed first, capped at `MAX_FOLDED_TASKS` = 200): folded headings of descriptions (owner 2026-11-24,
  `docs/specs/2026-11-24-heading-folds-design.md`; ports web model/heading-folds.ts and heading-fold-store.ts). The rules
  are `description/Folds.kt`: a heading of level 1–3 with something under it folds up to the next heading of its level
  or higher, named `level|n|text` as the web names it. Only the rendered view folds (a chevron at the heading's end); the
  field being edited shows everything. A fold is a view: no command, nothing synced, the Markdown unchanged.
- `EditorTarget.Existing(taskId, occurrenceDate? = null)` / `EditorTarget.Draft(schedule? = null, listId? = null,
  parentId? = null)`; `EditorActions` (`close()`, `openTask(taskId, occurrenceDate?)`, and defaults for `celebrate(ids)`,
  `reported(info)`, `reminderAdded()`, `pickCover(taskId)`: open the cover picker, which the app hosts over the editor;
  `canGoBack` / `back()`: the host's history of `openTask`s, which Back walks before the sheet closes — the editor's
  `BackHandler` sits in the sheet's content, so it is asked before the sheet's own; `canEdit` / `editingPaused()`: see
  "Editing paused" below).

## Invariants

- **Every control is one command** of the runner (root invariants 2-4); the editor holds only transient state (the title
  and description being typed, the open panel, a question). A panel session shares one coalesce key
  (`sched:` / `repeat:` / `remind:`), the description saves share another (`desc:`): one undo step each.
- **Nothing is written until the user changes something.** A draft is created by exactly one `task.create` (with the
  schedule, list, priority and description it holds) on the first non-empty title commit (IME Done, blur, a dismissal of
  the sheet, the app stopping); closing it without a title creates nothing. Its tags, subtasks, repeat, reminders and
  menu wait for the task.
- **Decisions use the task's id and the runner's own reads, never the published snapshot**, which lags the store by a
  frame (a draft just created has no row there yet; the controller shows the draft's values for that frame).
- The text fields differ from the store exactly when the user edited them (`syncedTitle` / `syncedDescription`): a remote
  change never overwrites typing, and nothing is replaced by an equal text (the caret stays).
- Names are string resources (`values/`, `values-ru/`); a number before a noun is a plural. Time uses `:core`'s
  `formatTime` (the web's English AM / PM), days and months follow the locale.

- **Editing paused** (billing spec §5.4: a lapsed account reads only). When `canEdit` flips to false with the sheet open
  (the app's exact `AccessEndTimer` at the end), `EditorHost` first calls `EditorController.saveTypedAtAccessEnd()`: the
  title being typed (a draft's creates it), then the description, through `Runner.executeSaved` (no client refusal; the
  server holds them and they sync after payment), so nothing typed is lost; the fields' focus-loss saves skip while
  `canEdit` is false, and a refused description save keeps the text pending (`TaskEditorSheetTest.a…BeingTypedWhenAccessEnds…`).
  `EditorActions.canEdit` (the host's snapshot state, read in composition) false: the title is `readOnly` (selects and copies, takes no typing, no autofocus), the
  description shows only its rendered view inside a `SelectionContainer` (no field, no tap to edit; an empty one shows
  nothing; a task item's box says paused), the subtasks have no "Add subtask" field and no long-press drag. The checkbox,
  the schedule chip, the priority flag, the list chip, the tag chips and the cover picker (the strip's "Change cover",
  the ⋯ menu's "Set cover…"; `EditorHost` refuses it too) call `EditorController.editOrSayPaused()`, which
  calls `editingPaused()` (the host's "Editing is paused" notice) and opens no picker. Opening, reading, scrolling, the
  breadcrumbs, opening a subtask, ⤢ and "Show in calendar" still work; the ⋯ menu's commands are refused by the runner
  with the same notice.

## Non-obvious facts

- **`==text==`** (TickTick's highlight, from an import before the importer made it bold) shows bold, its markers dimmed.
- **An HTML comment within a line is not shown** (`<!-- … -->`, TickTick's folded-heading mark): the rendered view
  drops it, the live field styles it `Hidden`; the text keeps it until edited away. A closed task's title keeps the
  text's ink (owner 2026-11-24). The footer's calendar button (`canShowInCalendar`: a saved task with a date) calls
  `EditorActions.showInCalendar`.
- **The controller holds `LatestEditorActions`** (`TaskEditorSheet.kt`), which forwards every member of `EditorActions` to
  the host's current object. A new member of `EditorActions` is forwarded there too: one left out runs the interface's
  empty default (the calendar button did nothing on the phone this way until 2026-11-25); `LatestEditorActionsTest`
  calls every member through it.
- The cover strip is pinned at the sheet's top, out of the scrolling content, and drawn up under the sheet's handle row
  (`SheetHandleArea`; the handle is drawn again on the photo); its actions sit at the bottom right, the credit at the
  left (owner 2026-11-23). The footer has no expand / collapse button (the sheet's drag does it); a screen reader gets
  it as the footer's custom action.

- The parents' breadcrumbs show at both sizes, under the bar, as filled `Chip`s (owner 2026-11-23); opening a parent or
  a subtask goes through `EditorActions.openTask`, which the app records so that Back returns (`ShellNavigation`).
- A subtask completed in the list keeps its place for `LINGER_MS` (the checkbox's moment), then every row glides to
  its new place (`animateBounds` in a `LookaheadScope`; off while the system's animations are off).
- A Markdown task item's text is padded so its first line sits on the 44 dp checkbox's centre.

- **`EditorController`** is the script of the web's `TaskEditor.svelte`; the composables only draw it. Tests drive it
  directly (`EditorControllerTest`) and through semantics (`TaskEditorSheetTest`) over a fake store that applies each step
  with `:sync`'s `Rebase`.
- **The date panel is a second `Sheet`** (full height, reopened afresh per session). Presets Today / Tomorrow / Next week
  and Clear are `:model`'s `preset`; a day tap is `pickDay`, a range (the "Select a range" switch, then two taps) is
  `pickRange`; the All day switch `setAllDay`; start and end `setStart` / `setEnd` (an end at 00:00 is minute 1440).
  Repeat rules are `schedule/RepeatRules.kt`, a pure port of `repeat-rules.ts` (the model has only the palette's
  `repeatPresets`); `rruleToWrite` makes a due-mode rule carry every BY part, a completion-mode one the simple form.
  The Repeat section shows for a subtask too (ADR 0068), never for a closed task, and not while the panel refuses every
  date (a backlog subtask of a backlog parent, C4: a rule would date it).
  Reminders are the task's own list (a series' are the series').
- **The scope question** is the delete question (web A18): a repeating task asks "Only this recurrence / All future /
  All unfinished" (`AskDeleteScope`), then `task.deleteRepeat`. Edits of an occurrence's editor are the series' fields,
  as the web's.
- **Opening an upcoming occurrence** shows its line and completes it as a closed copy (the series stays open: the box
  flashes its moment); "Skip" and "Edit this occurrence separately" re-target through `openTask`.
- **The rendered description** (`description/Markdown.kt`, pure) reads what TipTap writes: headings, lists, task items,
  quotes, code, GFM tables as text, emphasis, links, `att:` references as chips, named entities decoded. A task item's
  box toggles the `[ ]` of its line and saves at once. The source text is edited and stored as is (entities included).
  A list item's depth counts its open parents (a child sits at its parent's content column: 2 under `- `, 3 under `1. `).
- **The formatting bar** (`description/FormatBar.kt`, owner 2026-11-23) replaces the footer while the description field
  has the focus, so it sits over the keyboard: H (cycles H1 → H2 → H3 → text), bold, italic, strikethrough, checklist,
  bullets, numbers, outdent, indent, quote, code, link, and Done (clears the focus: the rendered view shows). Each tap is
  one edit of the Markdown source by the pure `description/MarkdownEdits.kt` (text + selection → changes + selection),
  applied to the field as its changed ranges only; marks wrap the selection, or the word under the caret, or insert a
  pair to type into, and unwrap when already there; block buttons toggle the touched lines' marker; a new link selects
  its `https://` placeholder (a paste replaces it). A button is `selected` when the caret's line or text has its format
  (`formatState`, read from the touched lines only, in a `derivedStateOf`). The dialect is TipTap's
  (`web/src/lib/widgets/editor/corpus`), so the web reads back what the phone writes.
- **Enter in a list** (`ListContinuation`, the field's `InputTransformation`, a typed newline only, never a paste or
  the controller's own edits): continues a bullet, task (unchecked), number (the numbers below follow) or quote; on an
  empty item it ends the list (a nested one moves out a level; after an item a blank line stays, so the next line is not
  a lazy continuation of the list). Nothing inside a fenced code block.
- **The field shows the Markdown formatted while it is typed** (owner 2026-11-23, TipTap-like; `description/LiveMarkdown.kt`
  pure, `description/LiveMarkdownField.kt` the field). The stored text is the source, unchanged: an `OutputTransformation`
  adds styles only (foundation 1.13's `TextFieldBuffer.addStyle`, span and paragraph styles). Headings sized and bold;
  bold, italic, strike, inline code, links, attachment names styled; a checked item's text and quotes muted; fenced code
  in monospace on a drawn ground. Block markers (`# `, `- `, `- [ ] `, `> `) have no ink: a heading's no width, the others
  are a gutter (the marker stretched by scale X to a set width measured in the theme's font) with a drawn bullet, a quote
  bar or a real `Checkbox` that toggles `[ ]` / `[x]` in place (focus and caret stay) and saves at once; an ordered item's
  number stays, dimmed; an item's indent is its depth's width; wrapped lines hang under the content. Inline markers
  (`**`, `*`, `~~`, `` ` ``, `[`, `](url)`) stay, dimmed: hidden, the caret's side of a mark's edge could not be seen.
  The caret never rests in a block prefix (a tap or arrow there lands at the content's start, a step left goes to the
  line above); Backspace at the content's start lifts the block (a nested item outdents, anything else becomes a
  paragraph) — `BlockInput`, after `ListContinuation`, user edits only. Not styled: tables (plain), `&amp;` entities (as
  stored), a `> - item` (a quote, as the rendered view reads it).
- **Subtask reorder** is a long press and a drag on an open row: a graphics layer moves it, a line shows the slot
  (`resolveSubtaskDrop`, with the dragged row's centre as `y`), the drop is one `task.move` under the same parent. The
  command's index counts the rows the sidebar shows (`hide scheduled`), as the web's.
- **Time picking is two lists** (hours, minutes in 5-minute steps; AM / PM on a 12-hour clock): a minute that is not a
  multiple of 5 stays selectable as its own item. Compose tests pick a wheel's items by `OnClick`: a Robolectric window
  is a few rows tall.
- A re-target (`openTask` changing the target) keeps the sheet and its size and starts the content afresh; the old
  target's typing is saved first (`DisposableEffect`), also when the app stops (`ON_STOP`).

- **The cover strip** (`cover/CoverStrip.kt`, web `TaskEditor.svelte` `.strip` + `CoverControls.svelte`): the cover the
  cards show (`EditorController.cover` = the model's `shownCover`: its own, else its list's) above the bar, edge to edge
  through the content's padding (a `coverMount` theme: inside it, small corners), 120 dp compact / 200 dp full, the 1080 px
  rendition under the strip's two scrims and the dim; "Change" (`pickCover`) and, while available, "Use list cover"
  (`task.useListCover`); the credit "Photo by <name> on Unsplash" with both links (UTM). No Reposition on a phone (a drag
  on the strip would fight the sheet's; the stored focal point is honoured). A `NONE` cover shows no strip.
- **"Remove from calendar"** (⋯, owner 2026-11-23: a task thrown back to its list, a subtask under its parent) is the
  web's "Remove date", `task.schedulePreset` clear: one undo step, the place untouched; offered while the command is
  available, never for a series (owner: unscheduling one deletes its rule, the Tasks panel's drop refuses it too; the date
  panel's Clear still clears a series) nor an occurrence (the preset refuses it). The step's `DateRemoved` info gives the
  app's "Date removed · Undo".
- **The ⋯ menu's cover entries**, before Delete (which stays last): "Set cover…" / "Change cover…" (by the shown cover),
  "Remove cover" (`task.removeCover`: `NONE` under a list cover) and "Use list cover", each while its command is
  available. `EditorCoverTest`.
- **The live field's mechanics.** Lines are analysed once and cached by their text (an edit re-reads its line only; a
  caret move reuses the last analysis). The text is laid out in paragraphs — each heading alone (its taller line), the
  rest in runs of at most 16 lines that wrap alike (one `TextIndent` each): Compose lays out one paragraph's spans in
  more than linear time, so a long description in one paragraph took several times longer than in runs. A paragraph
  style next to a `\n` adds an empty line (every arrangement of ranges tried, foundation 1.13), so the line break between
  two paragraphs is *shown* as a zero-width space (same length: every offset is the source's). Compose copies the shown
  text; while the field is shown, a `ClipboardManager` listener (`CopiedSource`) puts the source text of the current
  selection, or of the one just left (a copy collapses it, a cut removes it, before the platform reports the clip), back
  on the platform clipboard — every way to copy ends there. **Never put a `Clipboard` of your own in `LocalClipboard`**:
  Compose's selection reads the platform clipboard through it and throws on any other implementation (a crash on
  selecting text, the owner's phone 2026-11-23; `selectingByTouchAndCopyingWorks` runs that path, on native graphics). `LiveOutput` first adds one neutral style over the whole text: a buffer
  merges each style into its change list, and one change spanning everything keeps that linear (4 000 ranges: 20 ms →
  0.6 ms on the JVM). Gutters are stretched (`TextGeometricTransform.scaleX`), never letter-spaced: Android lays half of a
  letter spacing after the character, which put the caret at a content's start in the gutter. Boxes are composed only
  for lines on screen and a screen around them (`onGloballyPositioned` → `boundsInWindow`). Measured (Robolectric native
  graphics, interleaved runs, a 36 000-character description): a keystroke costs the field's own relayout (~24–32 ms on
  the JVM before this change) plus ~25–40 %; Compose re-lays out the whole text per keystroke either way. Robolectric's
  default (legacy) graphics fakes text geometry: tests assert structure (styles, semantics, stored text), not positions.
- **Links in a description**: only `http`, `https` and `mailto` targets are links (`isOpenableLink`); a scheme-less, relative or `file:`
  target renders as plain text, and a failing `openUri` is swallowed (a tap never crashes).
- A delete whose command failed (`RunOutcome.Failed`, reliability spec §B) leaves the editor open; the shell says
  "Couldn't do that".
- **A draft with a too-long description** is created without it (`syncedDescription` is what was stored) and raises
  `descriptionTooLong` at once, like a later edit would.
