# :components

**What:** Shared composite UI: task row, list row, schedule text, sheets — what several features show. Built so far (A3.2):
the sidebar's rows and their small parts.

**Layer:** 5 (apps/android/layering.gradle.kts).
**May import:** :ui, :commands (and below).
**Must not import:** features, :app.
**Ports:** web/src/lib/widgets/**.

## Contents (package `com.todopia.appponents`)

| Kotlin | Port / what |
|---|---|
| `PlannerSnapshot.kt` | what every screen reads (store reader, prefs, zone, locale, now); `LocalPlanner` |
| `TaskRow.kt` | `widgets/TaskRow.svelte`: checkbox (priority tone, cross for won't do, the completion moment, `celebrate`), note mark, title, schedule text, repeat / paperclip marks, subtask ring, chevron, inline rename, `⋯` + `menu` slot, `TaskSwipe` (right / left swipe actions); `SubtaskProgress`, `priorityTone` |
| `ListRow.kt` | `widgets/ListRow.svelte`, `widgets/tree-indent.ts` (`treeOffset`, `listIndent`, `taskIndent`): chevron, dot, name, count, "+", `⋯` + `menu` slot, inline rename |
| `ListDot.kt` | the hue dot with its ring; `Hue.listHue()` (the model's sidebar `Hue` → the theme's `ListHue`) |
| `TagChip.kt` | a tag as a read-only `#name` chip in its hue |
| `ScheduleText.kt` | `schedule.ts` `scheduleLabel`'s text over the model's structured `ScheduleLabel`: `formatSchedule` (pure, testable), `scheduleText` (composable, localised words) |
| `RowField.kt` | the inline field of a row (rename, new task, new list): focus on appear, action key, blur |
| `RowPreviews.kt` | previews of the above in Default Light / Dark |
| `cover/CoverImages.kt` | the covers' photos (Android spec §4.2, no image library): one decoded bitmap per rendition URL in a memory LRU (an eighth of the heap, ≤ 32 MB), a URL loaded once however many ask, decoded off the main thread and uploaded ahead of its first draw (`prepareToDraw`); `LocalCoverImages` (the app's; null paints colours only); the bytes come from the app (`CoverFetch`) |
| `cover/CoverImages.kt` failures | a fetch or decode that throws is reported (`Faults`, `CoverImages.AREA` = `cover.load`) and is a load without an image (the cover's colour); not remembered, a later load tries again; a VM error passes (`CoverImagesFailureTest`) |
| `cover/CoverPaint.kt` | the web's `coverStyle` and `.cover` backgrounds: `CoverPhoto` (rendition URL, colour, focal point, `ref`), `coverPhoto(cover, size)`, `coverColor`, `rememberCoverBitmap(url)`, `DrawScope.drawCoverPhoto` (CSS `cover` at the focal point), `drawCoverDim`, `drawCoverVignette` (the theme's `--cover-vignette`, over the scrim, under the dim), `CoverScrims` (card, bar, strip; brushes per density), the semantics key `CoverRef` |
| `cover/RowCover.kt` | `ListRow.svelte` / `TaskRow.svelte` `.cover` and `.cover-thumb`: `RowCoverLook` (Photo / Thumbnail), `RowCoverPhoto` (the 112 dp masked photo at the row's end, at the touch opacity), `RowCoverThumb` (36 × 20 dp), `haloStyle` |
| `drag/DropZones.kt` | `widgets/drag` drop zones (M3b §6): `DragTask`, `DragSurface`, `DropZone`, `DropZones` (one per shell, `session`; `placing`, `startPlacing`, `endPlacing`: a task waiting for a tap, Android's own, landscape spec §5.1), `Modifier.dropZone`, `CrossDrag` (a source's side) — the seam a task crosses from the Tasks screen to the calendar and back (landscape spec §4) |

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- Rows are stateless: what they show is a parameter, what they do is a callback. A row never calls a command; the screen
  that holds it maps the callbacks to its actions.
- Rows read tokens only (`Dope.colors / shapes / type / motion`) and use only `:ui` primitives.
- A row is 44 dp tall (the web's coarse-pointer height); the checkbox and every button keep a 44 dp touch target.
- **A cross drag writes nothing itself**: a zone's `drop` makes its surface's one call (one command); `over` is called
  at most once per pointer move and changes the zone's ghost per step only. Points are each zone's own px (`toLocal`);
  zone bounds are cached at layout (`onGloballyPositioned`), so a move costs a transform and a rectangle test. A
  source's own zone is never hit; a zone registered later is hit first.
- **A placement is a drag made of a tap**: `DropZones.placing` only holds the task; the surface whose zone takes it
  notices the tap itself and runs its zone's own `over` / `drop` path (one call), then `endPlacing`. Nothing else writes.
- **No row consumes a long press**: the drag-to-reorder of the list that holds the rows watches the pointer in the
  initial pass and consumes only after the long press (see `:feature:tasks`).

## Non-obvious facts

- **`DropZones.dragging`** is the task a source carries from its `CrossDrag`'s first `move` until the drag ends, foreign
  zone or not (`session` is only set over a foreign zone): the app shows its trash zone meanwhile. A source's release
  over itself must not `move` its `CrossDrag` again after `drop` ended it (nothing would end it: the trash stayed in
  place of New task after a Tasks reorder until 2026-11-25; `TasksScreen`'s `update(at, carry = false)`).
- `TaskRow`'s `onAddSubtask` shows a "+" before the "⋯" (a list row's "+" for tasks).
- A closed `TaskRow` (done or won't do) is muted with no strike-through on its title (owner 2026-11-24, the web's
  sidebar and editor subtasks; Android struck done rows until 2026-12-02; `:feature:editor`'s subtask rows never did).

- `TaskRow`'s swipe is a horizontal `draggable` on the whole row: the offset is a state read in `graphicsLayer` and
  `drawBehind` only, the action layer exists only while a swipe is in progress; a release past 96 dp fires the action
  and the row springs back (the store decides what changes). Notes and rows being renamed are not swipeable. Both
  actions are also custom accessibility actions.
- A task row's `depth` is the model row's depth + 1 (a list's own tasks are one level below it), as the web passes it.
- `taskIndent(depth)` is where the checkbox's *box* starts on the web; the 44 dp target extends 13 dp to the left of the
  box, so the row pads by `taskIndent - 13 dp`.
- A list's task's box starts under its list's name (owner 2026-11-23, as the web's sidebar): `taskIndent` is derived
  from `ListRow`'s own chevron, dot and gaps, so a change there moves the tasks with it; a task's chevron icon is drawn
  `TaskChevronToBox` from its box at every depth (under the list's dot), its touch box staying left of the checkbox's.
- Strings are `values/strings.xml` and `values-ru/strings.xml`; lint fails a missing translation.
- **Covers draw with nothing made per frame:** a bitmap is the shared one of its URL (a list's cover on fifty cards is
  one bitmap), held in a state read only in the draw phase (its arrival redraws that node, recomposes nothing); the crop
  is integer arithmetic, the scrims are brushes made once per density, the card scrim's tail is a unit brush scaled by
  the transform (a zoom frame allocates nothing), and so is the vignette's unit radial brush (made once per theme). A `NONE` cover never reaches a painter (`shownCover`, `coverUrl`).
- **Row covers (list covers spec §4.6):** `ListRow` / `TaskRow` take the row's own `cover` and the synced look. Photo is
  the web's touch look: the photo masked in from the left (an offscreen layer with a `DstIn` gradient) at 0.3 (a closed
  task row 0.45, the web's `.cover.done` winning over `hover: none`), the name and count on a halo of the screen's
  ground, a subtask ring on a tile of it. Thumbnail is a capsule after the name (a list) or before the "+" (a task). A
  covered row carries `CoverRef` (tests). A task row never shows its list's inherited cover.
- **The tree indent stops at `COARSE_TREE_LEVELS` (6)** (fix/main-red, `tree-indent.ts`): the phone is always a coarse
  pointer, so `listIndent` / `taskIndent` cap their offset there; deeper rows keep their depth (and chevrons) at the
  sixth level's indent. The "Add task" row's text already gives way (`weight(1f)`, one line).
- The swipe's reveal icons are physical (a swipe right completes, left schedules), drawn in an LTR scope so they do not mirror in RTL.
