# :feature:appwidget

**What:** The home-screen widgets (spec §9): **Day** (4×2, resizable 2×2–5×6; today or tomorrow, the day's ring, ＋),
**Days** (4×3; 2–7 days as one scrolling agenda under day headers), **Week** (4×2; 3, 5 or 7 day columns of chips) and
**Calendar** (4×4, any size from 2×2; the app's time grid of Auto or 1–7 days, with a **sheet** over the home screen that
moves, stretches, completes and adds tasks: docs/specs/2026-11-25-android-calendar-widget-design.md), all RemoteViews,
all in the theme the app shows (or one picked per widget), with a configuration activity (Compose, live preview). Quick
add is `:feature:capture`'s.

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :ui, :model (and :core, :proto, :sync through them), AndroidX core, `core-remoteviews`, coroutines.
**Must not import:** other features, :app, :components, :commands. The capture window is addressed by name.
**Ports:** (none); the content comes from `model/calendar` (`dayItems`, `occurrenceItems`, `calendarSeries`, `mergeHeader`,
`dayProgress`), the words from `:core` (`formatTimeRange`, `formatTime`, `formatDay`, `formatWeekday`, `formatMonthSpan`) and the
colours from `:ui`'s theme catalog (`ThemeId.tokens`: never a literal in Kotlin; the XML literals are placeholders the renderer
overwrites).

## What the app wires (the seams)

```kotlin
// Application.onCreate (before any widget receiver can run in a cold process):
WidgetHost.install(
    dataSource = WidgetDataSource { WidgetData(reader, preferences, zone) },   // suspends until the store is hydrated
    actions = object : WidgetActions {          // the command layer, each call one command
        override suspend fun toggleDone(taskId, occurrenceDate, done)     // task.toggleDone; returns the closed copy
        override suspend fun reschedule(taskId, occurrenceDate, schedule) // task.setSchedule; returns the holder (Detached)
        override suspend fun create(title, schedule)                      // task.create in the Inbox
        override suspend fun delete(taskId, occurrenceDate, scope)        // task.delete / task.deleteRepeat
        override suspend fun canEdit()                                    // false while editing is paused (billing)
    }
)
// After every store change, debounced 500 ms, and when the app starts:
WidgetUpdater.requestUpdate(context)
// MainActivity: handle WidgetIntents.ACTION_OPEN_TASK (EXTRA_TASK_ID, EXTRA_OCCURRENCE) and ACTION_OPEN_DAY (EXTRA_DAY)
// in onCreate and onNewIntent (the intents come with NEW_TASK | SINGLE_TOP, an explicit launcher component).
```

The launcher component is the activity behind the launcher entry, not the entry: the entry is an `activity-alias` that
the app icon switches (app icons spec 2026-11-29 §5), so `WidgetIntents.launcher` names the alias's `targetActivity`,
which stays (a pending intent naming a disabled alias would open nothing). `WidgetLauncherTest`.

## The Calendar widget (spec 2026-11-25)

- **Content is fractions and minutes, never the widget's dp width** (the launcher's sizes are approximate):
  `CalendarModel.build` → `CalendarContent` (header, `DayHead`s, all-day `LaneSlot`s from `layoutHeader`, `Band`s of
  `CardSlot`s from `layoutDay`'s cascade). `CalendarViews` places them with setters that exist on API 26: a `TextView`
  strut's `setHeight` (px from `Scale`, rounded so consecutive spans add up) and a `LinearLayout`'s `setWeightSum` +
  gravity (its weight-1 child takes `1 / weightSum` at the row's gravity: `slot_outer` the left edge, `slot_inner` the
  width). No `setViewLayoutMargin` (API 31).
- **Hour bands** (`hourBands`): the day is cut at every whole hour no shown card crosses (its packed end counts), so a card
  is never split — except at the list's start, where a card that began earlier is shown from the start (`topMin` 0, its
  `startMin` / time its own); a band is a list item whose id is its start hour (stable: a data update keeps the scroll).
- **The list never scrolls programmatically** (`smoothScrollToPosition` only brings an item to the nearest edge): it starts
  at `startHour` (the hour before now with today shown, else the first card's hour capped at 8:00) under an "Earlier · N"
  row (the open items that end by the start) whose tap shows the whole day. The start is **never lowered to a band's
  start**: on a busy day one band runs from the morning to the evening (owner's device check 2026-11-27: 7 AM at 13:30).
- **Gutter** (`CalendarModel.gutterDp`): 36 / 40 dp for 24 / 12 h, wider when the text size and font scale need it (the
  labels are one line); the gutter views are `wrap_content` TextViews given their width by `setWidth` (a fixed
  `layout_width` would ignore it).
- **Fills behind text** (today's pill, the chips): a `wrap_content` FrameLayout measures a lone `match_parent` child once,
  at zero; the text beside it is `match_parent` in one direction so the frame measures both against its final size.
- **View state is not a setting**: `WidgetState` (page offset, earlier hours) lives in its own prefs file, holds for the
  day it was set on, is forgotten on delete and restore. The header's buttons are broadcasts to `WidgetActionReceiver`
  (`ACTION_PAGE` / `TODAY` / `CYCLE_DAYS` / `EARLIER`), each a pending intent of its own (a data URI per widget and
  action); the chip carries the day count it switches to (the one drawn), so the receiver needs no data.
- **Taps**: a card → `OP_EDIT`, an empty hour cell → `OP_CREATE`, "Earlier" → `OP_EARLIER` (fill-ins through the
  trampoline); a bar (outside the collection) opens the sheet and toggles by pending intents of its own (data URIs).
  A fill-in on a **nested RemoteViews' root view gets no click** (found by `CalendarRendererTest`): the cell and the
  Earlier row carry theirs on an inner view. **Up to API 32 a nested RemoteViews of a collection item is not a
  collection child** (the platform passes the item's flag down from API 33 only): its fill-ins are dropped, its pending
  intents work, so below API 33 a card, its box and an empty hour carry pending intents of their own (`sheetPending`,
  `togglePending`), from API 33 fill-ins (`CalendarViews.nestedFillIns`; `CalendarRendererTest` taps on API 26, 30, 32,
  33 and 36). The Earlier row is the item itself: a fill-in on every level.
- **Card text fits its card** (`CardFit`, from widget_cal_card.xml's paddings, the 18 dp box and a 1.33 × sp line): text
  that outgrew its card would stretch the band's item, as would a now line past the band's end (it is kept inside);
  `CalendarRendererTest` checks every band's height under native graphics (the legacy mode's text is far too tall).
- **The quarter-hour tick**: while a Calendar widget shows today, an inexact `RTC` alarm (`ACTION_TICK`) redraws the
  Calendar widgets only (the now line); it never wakes the device. A pass over some widgets may arm it but cancels it
  only when it saw every Calendar widget (another widget's update must not stop the line).
- **One pass at a time** (`WidgetUpdater.passes`): an update runs from its read to its hand-off under a mutex, so an older
  read never lands after a newer one (a header tap's render beaten by an app request's).
- **The sheet** (`WidgetSheetActivity`, translucent, `taskAffinity=""`, a second tap replaces it): first frame from the
  `SheetSeed` the widget put in the intent (title, hue, minutes, theme); then `SheetState` reads the store through
  `WidgetDataSource` (`SheetModel.of`, in one synchronous run) and writes through `WidgetActions`. Edits run one at a
  time under a mutex, each from a read made just before it (quick taps add up; a move synced meanwhile is not undone); a
  drop shows at once (`pending`) until the store has it; the sheet follows the task a write answers: the detached copy
  `reschedule` returns, the closed copy `toggleDone` returns (an occurrence's completion), so its box stays ticked and a
  second tap reopens it. `SheetModel.of` reads an occurrence only while it is one (closed, skipped or detached elsewhere:
  the sheet closes) and a task that stopped repeating as itself. The edits run in the app's main scope
  (`WidgetHost.Wiring.scope`): one tapped while a cold process hydrates is written even if the sheet closes first; a
  second Add creates nothing. The timeline's one gesture detector sits on
  the day (not on the moving card): `TimelineGeometry` hit-tests the card and its grips at the touch-down and the slot
  follows the finger from there (no slop lost); it edge-scrolls while held; one write on the drop. The sheet's own
  surface swallows taps with `pointerInput`, not `clickable` (which would merge it into one node for TalkBack).

## Performance and the log (2026-11-27, the owner's phone)

- **What a launcher gets is its work on its main thread**: a MIUI launcher froze 0.5–1.5 s per Calendar update of
  200–312 KB / ~2 500 views, in bursts of 4–5 (placement, a resize, the configuration's Done). Hence:
  - **Unchanged content is not sent again** (`WidgetUpdater.sent`, per widget id, this process; forgotten on delete,
    restore and a new `WidgetHost.install`): the launcher keeps a widget's views.
  - **Fill-ins use short keys** (`EXTRA_OP`, `FILL_*`, `tp.*`) and the sheet's seed is one packed string (`SheetSeed.into`):
    every card and empty hour carries one, parcelled inside the RemoteViews. The app-facing intents (`ACTION_OPEN_TASK`,
    its extras) keep their names.
  - **Nested views are fresh** (a band re-adds its columns, a column its cards): they set only what differs from their
    layout (`fresh` in `RowViews.box`, `tintImage`, `surface`); a card is 11 views (the root's top padding is its start,
    the edge is its strut), a one-hour band's empty hour is its column's cells view.
  - `CalendarBudgetTest` guards the sizes (a typical 3-day widget < 96 KB and < 800 item views).
- **`WidgetLog`** (logcat `tp-widget`): every pass (read / build ms), update (render / send ms) or skip, system update,
  resize, deletion, tap, toggle, view change, the configuration (open, save, cancel, refused ids, the preview's build) and
  the sheet (open, reads, writes). Sizes at DEBUG only: `adb shell setprop log.tag.tp-widget DEBUG`.
- **The sheet**: a tap on another card of the day moves it there (`SheetState.select`; the day's one detector reads a tap
  that no scroll took, `TimelineGeometry.itemAt`; TalkBack's click on the card).
- **The sheet's height** (`SheetDrag`, owner 2026-11-27): the handle and the header pull it up — the timeline grows
  until the sheet's top meets the status bar (`maxGrow`: the screen less the sheet's chrome, measured by whichever of
  the two sizes arrives last), full past 72 dp or on a fling — and down: a full sheet goes back to half past 72 dp, a half
  one closes past 96 dp or on a fling. The timeline's height is read in the layout phase (a drag composes nothing).
  TalkBack: Expand / Collapse on the handle. A full sheet follows `maxGrow` only at rest: under the finger it never snaps
  back (the chrome is measured with the layout's own rounding, and a changing view height alone never scrolls the day).
- **Boxes on the timeline's cards** (a card of 21 dp or more): the task's toggles as the header's does, another card's
  toggles that task without moving the sheet (`SheetState.toggleOther`). The sheet is a `MomentLayer` (the theme's
  moment over the clipping cards) and plays the voice (`SheetData.voice`: the theme's own, else the user's sound, the
  app's rule) on its own `CompletionSound` at the tap; the app's `CommandHost` plays only while the app is started, so a
  completion never sounds twice. The cards' boxes are keyed by item, so a moment plays on its own card.
- **Delete** (the trash at the shifts' end; none for a new task): a question card that rises in place of the shifts
  (`AnimatedContent`, the sheet's height follows) — Cancel and a red Delete for a plain task, Only this / All future / All unfinished for an occurrence of a series (the editor's words) — then
  `WidgetActions.delete` (`task.delete` / `task.deleteRepeat`, one undo step) and the sheet closes.

## Invariants

- **Editing paused** (billing spec §5.4): every write of the Calendar sheet (`SheetState`: a drop, a shift, the day
  arrows, All day, a checkbox, Delete, Add) asks `SheetIo.canEdit()` (`WidgetActions.canEdit`) first; false, nothing is
  written, a dropped slot goes back, and the sheet shows "Editing is paused on this account. Your data is safe."
  (`SheetState.paused`, a polite live region). A new task's sheet that reads the account cannot edit shows the notice
  in place of its title field, so nothing is typed in vain. While paused the sheet asks again every 5 s
  (`recheckAccess`) and the next read or edit does too: access back clears the notice. No completion voice plays while
  the account cannot edit. A home-screen widget's box asks `canEdit()` in `WidgetActionReceiver` too and says the same
  words in a toast instead of running the toggle.

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **The store is read on the main thread, in one synchronous run.** `WidgetDataSource.load()` is called on the main thread; the
  reader it returns is valid only for the code that follows it, so `WidgetUpdater.update` builds every widget's `WidgetContent`
  right there (one `WidgetWindow` of the union of all widgets' days is shared); the content is plain data, so the RemoteViews
  rendering (rows, ring bitmaps) and `updateAppWidget` (a binder call per widget, up to about 1 MB) then run on
  `WidgetHost.install`'s `renderDispatcher` (`Dispatchers.Default`), off the main thread. Nothing keeps a reader across a suspension.
- **No widget placed, no read:** `requestUpdate` asks the manager for ids first; without any it returns before `load()`.
- **Writes go through `WidgetActions`** (the app maps it to the command): this module never touches the store.
- **Content is data, rendering is thin.** `WidgetModel.build(config, env, window)` is a pure function to `WidgetContent` (rows,
  words, `ListHue`, `Priority`, fades); `WidgetRenderer` turns it into RemoteViews with the theme's tokens. Rows carry a hue and
  a priority, never a colour.
- **Every RemoteViews state is set both ways** (visibility, mark, empty / list). The launcher re-applies a new RemoteViews of the
  same layout onto the old views, so an unset default keeps the previous render's value. Nested views are `removeAllViews`ed
  before they are added again (the Week widget's `week_columns` too: `reapplyingTheWeekWidgetOntoTheOldViewsKeepsOneSetOfColumns`).
- **The capture window is addressed by name** (`WidgetIntents.CAPTURE_ACTIVITY` / `ACTION_CAPTURE`, the strings
  `:feature:capture` owns); a change there is a change here.

## Non-obvious facts

- **A collection takes one pending-intent template**, and a row has two kinds of taps (open the task, toggle it), so the template
  is `WidgetTrampolineActivity` (invisible, `Theme.NoDisplay`, finishes in `onCreate`: the way Glance does it) and a row's
  fill-in intent carries `EXTRA_OP` (`open_task`, `open_day`, `toggle`). A toggle becomes a broadcast to `WidgetActionReceiver`
  (`goAsync`, 9 s, runs `WidgetActions.toggleDone`, then re-renders at once). Header, ＋ and Week columns are plain pending
  intents outside the collection: open-day ones use the epoch day as request code (one pending intent per day, no data URI).
- **The checkbox**: a `row_check` view of the row layout. API 31+ (`layout-v31`) it is a real `CheckBox` (RemoteViews allows
  none before): `setCompoundButtonChecked`, a tint state list (checked → `primary`, a card's `cardCheck`, else the priority tone) through
  `setButtonTintList`, the selector through `setButtonDrawable` (the names androidx's own compat wrappers use) and
  `setOnCheckedChangeResponse` (the launcher flips the box at once and adds `EXTRA_CHECKED`, which wins over the row's own
  `EXTRA_DONE`). Below 31 it is an `ImageView` whose tap re-renders after the receiver ran. The check mark is a hole in the
  filled box, so it shows the widget's background (near the theme's `primaryForeground` in every theme). A won't-do row shows
  `row_mark` (the cross) instead and its tap reopens.
- **Drawables cannot take a corner at runtime**, so a theme's radii round to the nearest of eight pre-made rectangles and four
  checkbox families (`ShapeBuckets`; Sakura's pill checkbox is a circle). The drawables in `res/drawable` are plain white
  shapes (tinted by `setColorFilter` / the button tint list); the checkbox vectors were computed from the web's box and Feather
  check / cross geometry (18 dp box, 1.5 dp border, the mark cut out with an even-odd fill).
- **`RemoteViewsCompat.setRemoteAdapter` uses the platform's collection items above API 31 and a `RemoteViewsCompatService` at
  31 and below**; both are in the merged manifest. A RemoteViews with a collection can only be applied under an
  `AppWidgetHostView` (the tests do), so the configuration preview is Compose drawing the same `WidgetContent`.
- **Updates:** the app's `requestUpdate` (coalesced), `onUpdate` and a resize (`onAppWidgetOptionsChanged`: the Week widget fits its
  chips to the new height), midnight (one inexact `setAndAllowWhileIdle` alarm re-armed by every update, `RTC`, a second after
  local midnight) and `WidgetTimeReceiver` for time, zone, locale, boot and app update; `updatePeriodMillis` is the 30-minute
  safety net. A widget that fails to build or render is reported (`Faults`, `widget.build.<KIND>` / `widget.render.<KIND>`)
  and skipped; the others still update. An update that fails is `widget.update`; the scope's handler reports anything
  past those catches (`WidgetHost.AREA`, an `Error` such as a stripped class) and the job ends alone (reliability spec
  §B): the launcher keeps the last views.
- **Week chips fit by height**: RemoteViews cannot measure, so `WeekMetrics` counts dp from the layout's fixed sizes and the text's
  sp times the user's font scale; if not all fit, the last slot becomes "+N". The launcher's `OPTION_APPWIDGET_*` sizes give the
  height (portrait: max height, landscape: min height).
- **Rows are capped at 120** (`WidgetModel.MAX_ROWS`): the update crosses a 1 MB binder limit and a widget is a glance.
- **Not here:** a note never reaches the widgets (the calendar views drop it), so there is no note mark; no fonts (RemoteViews
  has only the system's); no strike-through on done rows (the web has none on calendar cards): they fade, and keep their colour.
- **Calendar fills are card fills** (Neon, 2026-11-28, the web's `--pop-<hue>-card`): the Calendar widget's cards and bars,
  the Week widget's chips, the sheet's cards and the configuration previews of them are filled by `cardFill` (`Tints.kt`:
  the hue's `card`, `wontDoTint` for won't do) under `cardText` / `cardTextMuted`, and a card's or bar's checked box is
  `cardCheck` (`RowViews.box(card = true)`; the sheet's Compose box takes `DopeColors.onCard`); the agenda rows keep the
  foreground on the widget's background. Every theme but Neon resolves the card tokens to its surface and its own inks.
- Title case is applied to the display only (`displayTitle`: every word's first letter), like the web's `text-transform`.
- The theme a widget wears is `WidgetConfig.theme` (`""` = follow the app: `resolveTheme` over the synced choice and the system's
  night mode; an unknown id follows the app again). The widget never reads the system theme for colours.

## Tests

JVM and Robolectric (`robolectric.properties`: SDK 36; API 26 where a branch needs it): the Calendar widget's
`CalendarModelTest` (bands, start hour, Earlier, cascade, lanes and "+N", Auto days, paging, the cap), `CalendarRendererTest`
(struts and weight sums, header, cards, cells and bars tapped through a laid-out list), `CalendarInteractionTest` (header
broadcasts, trampoline ops, the bar's check response), `WidgetStateTest`, the sheet's `SheetEditsTest` /
`TimelineGeometryTest` / `SheetModelTest` / `SheetStateTest` (a fake store: `FakeSheetIo`) / `SheetDragTest` /
`SheetScreenTest` (drags, grips, chips, boxes and their voice, delete, expand, TalkBack actions, adding) / `WidgetSheetActivityTest` (the real wiring); `WidgetPreviewLayoutsTest` (every
picker preview inflates as RemoteViews: no `Space` or other non-remote view); `WidgetModelTest` (ordering, all-day first,
ranges on 12 / 24 h clocks, occurrences, done / won't-do, rings, headers, theme resolution, the cap), `WeekMetricsTest`,
`WidgetConfigTest` / `WidgetConfigStoreTest` (persistence per widget id, defaults, restore, delete), `WidgetRendererTest` (the
RemoteViews of each kind applied under an `AppWidgetHostView`: texts, marks, empty state, pending intents by performing the
click), `WidgetInteractionTest` (template, fill-ins, trampoline, toggle receiver), `WidgetUpdaterTest` (end to end through the
shadow widget manager), `WidgetScheduleTest` (midnight across DST, the receiver), `WidgetConfigScreenTest` and
`WidgetConfigActivityTest` (Compose; a foreign id finishes, the edits survive a recreate). Not covered on the JVM: a real launcher's re-apply of RemoteViews, the API 34+ pending-intent
rules and how it looks; an emulator pass owns them.
