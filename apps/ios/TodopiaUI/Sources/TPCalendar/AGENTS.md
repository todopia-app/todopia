# TPCalendar — the calendar grid (iOS)

The app's home screen: the time grid of Day / N days / Week as an endless ribbon of days, the date row, the all-day
lanes, cards, the now line, the pinch of the time axis and the touch gestures (draw, move, resize, stretch, the header's
drop), in **UIKit** wrapped for SwiftUI (`CalendarGrid`). Ported from the Android feature
`apps/android/feature/calendar` (spec `docs/specs/2026-11-22-android-design.md` §8.2; the web's M3a / M3b specs).

## Layer

6 (a feature). May import TPCore, TPModel (the calendar layout that fills the snapshot), TPDesign (the theme that fills
`CalendarStyle`), TPComponents; **`Feature/` alone** also imports TPCommands (the commands a drop runs) and TPProto.
**Must not import** another feature or TPSync. The renderer (`Model/`, `Geometry/`, `Gesture/`, `Style/`, `Render/`)
never reads the store and never writes it: its input is one value (`CalendarSnapshot` + `CalendarStyle` +
`CalendarViewState`), its output `CalendarActions` callbacks. `Feature/` is the glue TPAppShell mounts: a snapshot of the
store (`CalendarFeature`), the callbacks as commands (`CalendarHost`), a theme as a style (`CalendarStyle(theme:)`).

## Layout

```
Model/      CalendarModels (cards, bars, days, header: Models.kt), CalendarSnapshot, CalendarViewState
            (CalendarState.kt + ViewRules.kt), CalendarDemo (the preview week, placed by hand; the busy week of the perf tests)
Geometry/   RibbonGeometry (model/view/Ribbon.kt), RibbonMath (ribbon/RibbonMath.kt), HitTest (gesture/HitTest.kt),
            NightGeometry (the web's night counts, axis anchoring, handle steps: Hide the night)
Gesture/    CalendarGesture (gesture/CalendarGesture.kt in wall terms), HeaderDrop, DragSession (the pure half of
            gesture/GestureLayer.kt: touchTarget, the drag's steps, ghost and drop, EdgeRules, PageHover),
            AccessibleMoves (VoiceOver's moves of a card or bar: the same `CalendarMove` a drop makes)
Style/      CalendarStyle (the only source of colours, fonts and sizes; Default Light / Dark built in)
Render/     CalendarGridView (CalendarController.kt + the screen), GestureDriver (the UIKit half of GestureLayer.kt),
            CardView, BarView, DayViews (column, date cell), Overlays (gutter, now line, ghost, lifted, corner), CalendarPaint,
            CarriedDrop (the drop zone of a task carried from the Tasks panel: CalendarScreen.kt's `CalendarZone`),
            NightViews (the night's band, hour lines, gutter controls), CalendarGridNight (the grid's axis and night)
Feature/    CalendarData (data/CalendarData.kt: the day items, cascade, progress, header lanes and looks of a store,
            memoised per revision), CalendarFeature (the snapshot of a window) + CalendarHost (CalendarHost.kt of the
            Android app: callbacks → task.toggleDone / task.setSchedule / task.headerMove, the editor's open and draft),
            CalendarDrops (the instants of a drop: GestureLayer.kt's `timedWall`, `fitSpan`, DraftSchedule),
            CalendarTheme (`CalendarStyle(theme:)`), TitleCase, CalendarPreviewData (CalendarPreviewData.kt: a week as
            a store, for previews, a demo mode and the tests)
CalendarGrid.swift   the UIViewRepresentable, the demo host and the #Previews
```

## Invariants

1. **Gestures change nothing until the drop** (root invariant 12): during a drag only the ghost's transform (and its
   size on a step) changes; the snapshot is untouched and no callback runs; the drop makes one call
   (`move`, `headerMove`, `draft`, `allDayDraft`, `moveCarried`, `headerMoveCarried`). Taps call `open` / `toggle` (VoiceOver's actions the same calls);
   nothing else calls out but `visibleDaysChanged` and `viewStateChanged` (at rest) and the query `carried` (when a
   carried task first comes over the grid), and never inside the host's own
   update: `CalendarGrid.updateUIView` applies its inputs through `applyHostUpdate`, which holds those two reports for
   the next main-actor turn (a SwiftUI state written during a view update is undefined behaviour).
2. **Zoom is one scale** (points per minute, 0.25-4, floored so the day fills the grid). A zoom sets frames only: no
   view is created, no text redrawn (chrome is a stretchable cached image, labels keep their size). During a pinch the
   mounted minutes only grow.
3. **Views are recycled by key.** `setSnapshot` diffs only the days whose data changed; a card is configured only when
   its value (or its pending checkbox) changed, otherwise only placed. Tests count it (`stats`).
4. **All gesture and geometry math is pure** (`nonisolated`, `Sendable`, tested without UIKit); the renderer places its
   views with the same functions (`CalendarMetrics`) that hit-testing uses.
5. **No cascade, no lanes here.** Cards come placed (column of columns), bars with their lane; the grid draws them.
6. **The style is the only source of colours and fonts**; fonts resolve per trait collection (Dynamic Type, capped at
   1.5×), colours once per trait change (`CalendarPaint`). Sizes that hold text follow the fonts: `CalendarPaint`'s
   `dateRowHeight` and `metrics` (bars and lanes `fitting` the title line) are the style's while the text fits them, and
   the renderer and hit-testing (`touchFrame`) read the same `metrics`, never `style.metrics` directly.
7. **Input from outside never traps.** A persisted `CalendarViewState` holds every field within bounds whoever sets it
   (`firstDay` within the civil years 0-9999, `dayRange`; a NaN scale is the default); synced `CalendarPrefs` take an
   unset `weekStart` (0) as the locale's and a bad duration as an hour; placed cards and bars clamp their placement.
   Preconditions are for this module's own contracts only.
8. **A drop is one command** with a fresh session (two gestures, two undo steps) and the occurrence an item stands for;
   a resize keeps the stored instant of the end it did not move (`CalendarMove.edge`), so an untouched end never
   rounds to a wall minute. A tap and a held empty slot run no command: they open the editor (`open`, `newTask`).
9. **A snapshot is rebuilt per store revision, a day per change.** `CalendarData` is memoised per `DataKey` (zone,
   today, clock, title case, celebrations, locale: a new one starts afresh) and per revision; a day or header equal to
   the last one is the last value (its arrays' storage), so `setSnapshot`'s diff stops at a pointer check.
   `CalendarDataPerformanceTests` holds it with 500 tasks.
10. **No per-frame work beyond frames.** A scroll, a pinch or a border drag sets frames; the header corner configures
   only when its state changes, accessibility lists are made only when an assistive technology asks
   (`LazyAccessibilityView`, `DayColumnView`). `stats` counts each, and `GridPerformanceTests` asserts the counts stay
   put during a warmed-up swipe and pinch.

## Non-obvious facts

- The view tree: a horizontal `UIScrollView` (the ribbon, the canvas of `2 × 366 + 1` days, re-anchored at rest) holds
  the date strip and the lanes in canvas coordinates and a vertical `UIScrollView` (the grid) pinned at its offset each
  frame; the grid's content has `bounds.x` = the ribbon's offset, so cards sit in canvas coordinates. The gutter is
  outside both and follows the grid's `y`. It is at least `CalendarStyle.gutter` (48 since the hours lost AM / PM,
  owner 2026-11-30; was 56) or `GutterView.neededWidth`, the widest label with its padding at the text size, whichever is
  wider; the labels are TPCore `gutterHour` (bare figures on a 12-hour clock, the period only at noon, 11 pt at 60 %). Nested perpendicular scroll views route pans natively.
- Paging is `scrollViewWillEndDragging` setting the target from `restingScroll` (a flick turns exactly one page:
  Day a day, Week a week from its start, N days the N days from the last rest; a slow release settles on an edge).
- The long press is 0.4 s with 10 points of slop; on a hold the scroll views' pans are cancelled and scrolling is off
  until the drop. A lifted item's body or handle drags at once (`liftPan`, which the scroll pans wait on); a handle
  held past the long press is directed by its first movement past `directionSlop` (`DragSession.awaitDirection`:
  sideways on a card's handle moves it, as Kotlin's `directed`).
- A second finger during a drag is the 5-minute step (`FingerCounter`, a recognizer that never recognizes). The drag
  follows its own first touch (`GestureDriver.dragTouch`), never a recognizer's location (the centroid of all its
  touches); that finger lifting while another stays down drops the drag, as Kotlin's drag ends with its pointer id.
- A touch that goes down while the ribbon or the grid moves (a fling, a page turn: `scrollMoving`) only stops it: the
  tap fails and a lifted item comes down (as UIKit's cells), so stopping a fling never completes a task.
- The ribbon's own animations (a page turn, a settle, an animated `show`) go through `animateRibbon`, which holds the
  mounted window still until `scrollViewDidEndScrollingAnimation`. An offset set without animation ends the animation
  with no delegate call, so every such place clears the state (`stopRibbonAnimation`, a drag's begin, a finger on the
  ribbon) and a layout that cuts one short (a rotation) lands on its day and rests. A far jump rests after its layout
  (re-anchoring, the report).
- At rest the minutes mounted are the visible ones and half a viewport above and below (`minuteMargin`, Kotlin one),
  in 2-hour buckets: with the busy week at 1 point per minute that is 440 cards instead of 561 in the landscape week.
  `GridMemoryTests` prints the footprint (a sceneless test window renders nothing, so it is the views' own memory:
  ~15 MB a grid; labels are as wide as their text, and their bitmaps on a device add ~3 MB at a byte a pixel). The
  views' own memory dominates, so the title and time stay two labels: a one-colour UILabel's backing store is already
  a byte a pixel, one RGBA layer of both lines would be four, and an A8 mask would need `mask`, which
  `CALayer.render(in:)` (the screenshots) ignores.
- VoiceOver: a day is a group of its hours and cards in time order; an hour (`HourSlotElement`) drafts a task there;
  a card or bar offers Complete / Reopen, Open and the moves `accessibleMove` allows (15 minutes earlier / later, a
  day earlier / later, its end 15 minutes or a day earlier / later).
- A timed span's end is 1-1440 on the day it ends (an end at midnight is 1440 of the day before), matching
  `wallOf`. Drops are in wall terms; `CalendarDrops` makes instants in the device zone (`atWallTime`, "compatible": a
  time in a spring-forward gap moves forward), writes the device zone's id and keeps the unmoved end's instant; when
  the gap swallows the span the snap step's minimum (15 minutes, or 5 for a span the fine step made) moves the end
  that moved.
- The schedule a resize keeps one end of is the item's own: a virtual occurrence's is its series' rule on its day
  (`Series.occurrenceSchedule`), not the task's current one.
- `CalendarHost` runs commands through `CalendarCommandRunner` (the `Runner`, or the shell's host around it); the
  header drop hands only its day and `after` to `task.headerMove`, which computes the start group itself
  (TPCommands' `HeaderGroup`); `CalendarHeaderMove.group` is the renderer's.
- **Card fills and inks (Neon, 2026-11-28):** `CalendarStyle(theme:)` fills `CalendarHuePalette.surface` with the
  theme's card fill (`HuePalette.card`), and carries `cardText` / `cardTextMuted` (a card's, bar's and the ghost's title
  and time), `cardCheck(Foreground)` (the checked box `CalendarPaint` draws), `cardAccent` (a bar's time; nil: the
  list's ink) and `cover` (`CalendarCoverLook`: the scrim and white ink by default; Neon's clear photo, a radial
  `StillGradientLayer` vignette whose end point is set per height, a text shadow on the labels, a dark open box). The
  renderer's `standard` and every other theme resolve them to the old look (`CalendarNeonTests`).
- `CalendarStyle(theme:)` is one scheme's fixed colours (the window's interface style is the shell's to set); the
  cards, hour labels and date row draw in the theme's bundled family (`ThemeFonts.font`, ADR 0048; the system design
  stands in only should its files fail to read) and its `titleWeight` is the cards' title weight. `setStyle` (a theme
  picked) reconfigures every mounted card, bar and cell at once: they hold the paint they were configured with. Sizes, the
  checkbox's box and the opacities other than won't-do are the renderer's defaults.
- The header drop hands over the start group (`CalendarHeaderMove.group`); the header keys (`headerDropKeys`) are
  TPModel's.
- The now line's 8 point dot is centred on today's column's left edge, which the scroll views clip at the grid's edge:
  within a dot's radius of that edge the gutter draws it (`NowDots`, `GutterView.edgeDot`) and the line's own is hidden;
  the gutter's clip is a dot wider than the gutter for it and takes no touch (`isUserInteractionEnabled = false`).
- A cover photo that finishes loading changes no snapshot (the card's URL is the same): the host hands a count of
  finished loads (`CalendarGrid.coversRevision` → `setCoversRevision`), and a new count re-reads the mounted cards'
  covers (`reloadCovers`, configuring only a card whose photo is now another: `CardView.shownCover`).
- The ghost styles itself per look and paint, from its first `configure` on: a new task's draft has no look, and a
  fresh shape layer's fill is opaque black (owner 2026-11-28: a black draft).
- A bar's content starts past its colour edge (none on a clipped start) by `BarView.contentPad`, its parts `BarView.gap`
  apart (HeaderLanes.svelte's `.content`).
- `isTodayAway(today:visible:)` is the toolbar's Today highlight (the web's `todayAway`): today outside the reported
  visible days.
- Overlays (now line, lifted outline, ghost) are kept above cards by subview order (`raiseOverlays`), not zPosition:
  `CALayer.render(in:)` (the screenshot test) ignores zPosition. Cards use zPosition for the cascade's order.
- A narrow window (< 600 points) shows at most 3 days (ViewRules.kt): a stored Week shows as 3 days on a phone in
  portrait and as a week in landscape.
- The first frame mounts only the visible days; two days of margin each side follow on the next main-actor turn.
- 120 Hz: UIScrollView scrolls at ProMotion rates by itself; the edge loop's `CADisplayLink` asks for 120 Hz, which
  an iPhone grants only with `CADisableMinimumFrameDurationOnPhone = YES` in the app's Info.plist.
- `ScreenshotTests` writes PNGs only with `TEST_RUNNER_TP_CALENDAR_SNAPSHOT_DIR=<dir>`; images are never committed.

## A task carried from the Tasks panel (the wide layout)

Android landscape spec §4 (Kotlin `Press.Sidebar`, GestureLayer.kt's `enter` / `leave` / `dropIn`), the web's sidebar
drop (M3b §5). The panel's row drag is the native reorder's system drag session; `CarriedDrop` (a `UIDropInteraction` on
the grid) reads the task's id from it (TPComponents' `TaskDrag`) and asks the host once per entry (`actions.carried`):
a live open task that is not a note (a closed task, a note, a trashed or unknown one is refused: `.forbidden`, the
system preview stays). Taken, it runs the calendar's own `DragSession(carrying:)` (`Press.carried`): the ghost (the
task's look and the time or date it would get), the 15-minute steps and haptic ticks, the edge loop and paging, and on
the drop one call — `moveCarried` (in the grid: timed at the slot under the finger for the default duration, held
within the day: `task.setSchedule`) or `headerMoveCarried` (in the lanes: all-day that day at its place among the bars:
`task.headerMove`); a drop on the task's own place writes nothing. A repeating task moves its series' current schedule
(Android: the rule stays). Over the grid the session's system preview is hidden (`hiddenPreview`), once off the grid
again it is the task as a compact bar on the page's ground (`carriedChip`). A gesture of the grid's own refuses a
carried task while it runs. Tests: `CarriedDropTests` (the proposal, the session's ghost and drop, the host's refusals
and its one command, one undo step with the real runner); the smoke suite drags "Buy groceries" onto the calendar in
landscape.

## A card dragged onto the Tasks panel (the wide layout)

The calendar-to-sidebar spec (the web's, Android landscape spec §4 "Calendar → panel"). The calendar's own drag keeps
its touch beyond the grid's edge, so it hands over itself rather than through a system drag session (UIKit cannot turn
a running custom pan into one, and a `UIDragInteraction` on the cards would fight the hold, the handles and the edge
loop): with `dropZones` set (the shell's TPComponents `TaskDropZones`, only side by side with the panel) a card's or a
bar's **body** move (`DragSession.handsOver`: never a resize, a stretch, a create or a carried task) whose finger leaves
the grid's bounds drives a `CrossDrag` — the zone under the finger shows where the task would land, the grid's ghost
hides (`handedOver`; the source stays dimmed), the edge loop stops, and the task's chip (the carried preview's compact
bar, `chipView`) follows the finger in the window (`floatingChip`, faded where no place takes it). Back over the grid
the zone lets go and the grid's drag goes on. Released beyond the edge the calendar makes no call: the zone runs its one
command (`task.unscheduleTo`, a confirm haptic), or nothing changes and the card stays (a refused place: the error
haptic; no place). Tests: `HandOverTests` (a fake zone over a window wider than the grid).

## Hide the night (spec 2026-11-30, ADR 0056; the web's port)

The grid lays the day out on a `TimeAxis` (TPModel, the shared corpus `proto/testdata/time-axis`): `shownAxis` is what
is laid out and measured with, `requestedAxis` what the snapshot's `prefs.night` and the host's `nightOpen` ask for.
They differ only while a drag holds the grid (`session`): a change from elsewhere (a sync, a toggle) waits for the
release (`syncAxis` at the drag's end); `showAxis(_:anchor:)` is the one way to change it mid-drag (the hold to open,
the collapse after its end). An axis change keeps the content under the user's eyes (`axisAnchor`: the first changed
piece's top, else the minute at the viewport's top, or the given anchor), the zoom floor follows it (the visible day
fills the grid; strips do not scale) and the cards are remounted once.

- **Off is today's grid:** no night view exists, the columns keep their replicator of hour lines, every placement
  (`yOfMinute` / `minuteOfY`, `CalendarMetrics.cardTop` / `cardHeight` / `cardAt`, `CalendarFrame.minuteAt`,
  `composedMinutes`, the zoom) short-circuits on the identity axis with the old arithmetic.
- **Collapsed:** each piece is a `stripPoints` (24 pt) `NightBandView` above the columns and under the cards (hatch,
  edges, the per-day count chips `dayHidden`, the range text at the days' visible left edge on the piece holding the
  start); a card wholly inside a piece is not mounted, not hit (`CalendarMetrics.hidden`) and counted; one crossing an
  edge is drawn continuous into the strip. `NightLinesView` draws the hour lines (none inside a piece), the gutter hides
  the labels on a strip and shows a ☾ there (the open control). A tap on a strip (`TouchTarget.night`) or on the ☾ runs
  `actions.toggleNightOpen` (the host's `calendar.toggleNightOpen`; without a host the grid flips it itself).
- **Open:** the linear day, the night washed, its labels and lines at `nightHourOpacity`; two handles (pills of the
  highlight with their time, anchored at the gutter's left edge at their natural width, hung inside the content at its
  edges: `handleCenterY`) and the collapse ⌃ right of the wake handle. They overflow right over the wash, as the web's
  do, and **never widen the gutter** (48 pt, the owner's: a toggle reflows no card); the gutter's clip reaches their real
  extent (`gutterReach`), `nightTarget(at:)` hit-tests it, and there the night wins: the hold and a lifted drag do not
  begin, the scroll pans wait for `nightPan` to fail. Always shown (a touch device). `nightPan` drags a handle in
  quarter hours under `validNight` (`nightDrag`), keeping the grab's offset from its line (a hung handle does not jump),
  previews live (`nightPreview`, dropped when the snapshot carries the range, another range arrives, or the command wrote
  nothing) and makes one `actions.nightHours` on release. VoiceOver: four persistent elements (the strip's control on the
  piece holding the start, named in the user's clock; two adjustable handles whose value is set before a swipe returns;
  the collapse), updated by every `place`.
- **Gestures:** proposals are kept out of a collapsed piece (`keepOutOfNight` in `CalendarGesture`, from the side the
  finger came from, `DragSession.nightFrom`); a hold on a strip draws nothing until the finger leaves it (then from the
  edge it left by). Only the hold opens the night: a drag's finger resting on a strip over the days (`DragSession.restingPiece`, never over the gutter) for
  `nightHoldSeconds` (0.6 s) opens it under the drag (`GestureDriver.holdOpen`, anchored at the strip's top) while the
  strip's fill grows (`NightBandView.setHold`: one `transform.scale.x` animation; standing still under Reduce Motion);
  the drag's end collapses it again (`collapseAnchor`: a draft wholly inside keeps it open). The ghost of a slot crossing
  a collapsed piece is drawn compressed on the strip part.
- **Reveal:** `reveal(CalendarReveal)` (the shell's "Show in calendar") and VoiceOver's move into the night open it (it
  stays open) and bring the item into view; never while a drag holds the grid.
- **Motion:** opening, a mask per piece in the ground's colour folds away towards the piece's foot; collapsing, each strip
  settles in from its top (200 ms, Core Animation on those views only, no card layout animated; none under Reduce Motion
  or with `UIView.areAnimationsEnabled` off — the screenshot test turns it off).
- **Performance:** a zoom or a swipe with the night on sets frames only (texts, chip widths and images are made when
  their content changes); `NightGridTests` and `GridPerformanceTests.testZoomingAndScrollingABusyWeekWithTheNightHidden`
  hold the counts. Widgets keep the full day (spec non-goal).

## Completion

A card's or a bar's checkbox completing plays the theme's moment over the page from the box (`playMoment`: TPDesign's
`MomentWindow`, the theme from `CalendarGrid`'s environment, `dope`); the Defaults' rays are not drawn on a card. The
sound is the command's (TPComponents' `CommandHost` plays the voice of every completion step).

## Not yet (later rounds)

Localised `ItemLabels` and `CalendarStrings` (English defaults), the day-closed fanfare (`DayProgress.closed` on screen),
cover photos on bars (cards have them through `coverImage`), the Defaults' rays on a card's checkbox,
the "placing" mode (`DropZones.placing`), the pointed-out pulse (`CalendarHighlight`), ⌥-copy and multi-selection, the
dense one-line date row of a short landscape calendar, localised strings (`CalendarStrings` defaults are English).
- **A report at rest is the grid's own view state** (`report()` sets `viewState = s`): the host's way back to an earlier
  first day (Today, `ShellRouter.show(day:)`) then differs from it and jumps. Keeping only the scale made Today a no-op
  once the ribbon had moved (the owner's report; `GridBehaviourTests.theHostsWayBackToTheFirstDayJumpsAfterTheRibbonMovedAway`).
- **The card's and bar's checkbox mark is the web's** (`CheckGlyph`): Feather's 24-unit check inset a sixth of the box on
  each side, stroked 3 units; drawn over the whole box it looked big and crooked (the owner's look check).
- **A subtask ring (and the day's) is the web's `ProgressRing`**: the highlight (`brand`) on the border track; all done,
  it closes — filled with the highlight and the web's check in `brandForeground` (white and black on a photo).
