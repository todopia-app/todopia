# :feature:calendar

**What:** The calendar screen (spec §8.1, §8.2): the top bar (month label, the day count switch, Today, Search), the
date row with the day rings, the all-day lanes and the time grid on one horizontal ribbon of days, the cards and bars,
the now line, zoom, and the touch gestures (tap, hold and lift, move, resize, stretch, drafts).

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components and below (:ui, :commands, :model, :core, :proto through it).
**Must not import:** other features, :app.

## Public API

- `@Composable fun CalendarScreen(planner: State<PlannerSnapshot>, state: CalendarState, actions: CalendarActions,
  modifier: Modifier = Modifier, compact: Boolean = false, zones: DropZones? = null, topBarEnd: RowScope.() -> Unit = {})`:
  [compact] a narrow window (the switch offers 1–3 days, a wide one 1–7; a larger stored count shows as the most,
  `ViewRules.kt`), [zones] the
  shell's cross-drag seam (`:components` `drag/`), [topBarEnd] the app's buttons (the wide layout's New task and panel).
  [compact] a narrow window (the switch offers Day and N days; a stored Week shows as N days, `ViewRules.kt`), [zones] the
  shell's cross-drag seam (`:components` `drag/`; its `placing` task is placed by a tap), [topBarEnd] the app's buttons
  (the wide layout's New task and panel).
- `CalendarActions.setNightHours(start, end)` (hide the night: the handles' one call per release; a default no-op).
- `CalendarState(view: CalendarViewState, firstDay: LocalDate? = null, scrollMinute: Int? = null)`: `toMap()`,
  `CalendarState.fromMap(raw, narrow)`, `CalendarState.initial(narrow)`. Null `firstDay` = today (Week: its week's
  start), null `scrollMinute` = now at a third of the grid's height.
- `interface CalendarActions`: `openTask`, `toggleDone`, `reschedule`, `headerMove(…, place: HeaderPlace)`,
  `createDraft(DraftSchedule)`, `showSearch`, `persistState(CalendarState)`, `dayClosed()` (a day's ring closed on screen,
  a hidden ring's too, as the web's `DayProgress` cues `dayClosed`: the app decides whether the day-closed fanfare plays;
  a default no-op).
- `HeaderPlace(day, after, otherKeys)`, `DraftSchedule.Timed(start, end, zone)` / `DraftSchedule.AllDay(start, end)`.
- `CalendarPreviewData` (`reader(today, zone)`, `snapshot(today, zone, minute, locale)`): a realistic week for previews,
  screenshots and the app's demo mode. Test tags: `NOW_LINE_TAG`, `DATE_CELL_TAG`, `DATE_CORNER_TAG`, `GHOST_TAG`,
  `NIGHT_CHIP_TAG`.

## Invariants

- See apps/android/AGENTS.md. **The calendar writes nothing**: every change is one `CalendarActions` call, made on the
  drop (root invariant 12); the app maps it to a command. A drop that changes nothing calls nothing.
- **Editing paused** (billing spec §5.4): `CalendarActions.canEdit` false and a hold on a card, a bar, an empty slot or
  an all-day cell (and a lifted item's handle) lifts and draws nothing (`GestureLayer.paused`), a checkbox does not flip
  (no pending state), and `editingPaused()` asks the app for its notice. A tap still opens the editor; an all-day
  cell's tap is the app's to refuse (`createDraft`); the night's handles still drag (a preference).
- **Per-frame state is read in layout and draw only**: the ribbon's offset (`scrollLeft`, canvas px of the model's
  `Geometry`), the grid's offset and zoom (`scrollY`, `tpPerMin`), the header's dragged height and scroll, the gesture's
  source (`GestureState.source`, read in each card's `graphicsLayer`). A scroll, a zoom frame or a drag recomposes no
  card (`CalendarScreenTest.aDragRecomposesNoCard`, through `LocalRecompositionProbe`).
- **What is composed changes only at boundaries**, written from layout when it changes: the days (keyed by epoch day:
  at rest the visible ones and `REST_MARGIN_DAYS` (2, a page of a wider view) more each side, after the first frame
  (`warmUp`; the start composes visible ± 1); while the ribbon moves the window stays as long as it holds visible ± 1,
  so a swipe of a day recomposes nothing — owner 2026-11-24, the ribbon stuttered with ~5 000 tasks), the minutes (the viewport and one viewport above and below, in 120-minute buckets), the left
  day (the month label). **The first frame holds the cards**: the window of days is known in the first composition
  (`layOut` from the remembered geometry) and the grid is placed there too (`placeGridEarly`, from the screen's
  constraints less the top bar, the date row and the lanes), not at its first measure.
- **Derived views are memoised** on the reader's revision (`CalendarData`: the task's own items read a week per pass
  over the store (`dayItems` of the week, split by the model's `DayItems.on`), `RevisionCache` per day for those
  items, the virtual occurrences and the day model; `Memo` for the series and the window's header) and rebuilt when
  the zone, today, the clock style, Title case, celebrations or the locale change (`DataKey`). An unchanged day or
  header is the previous object.
- **The model computes, the feature places**: `dayItems`, `occurrenceItems`, `calendarSeries`, `layoutDay`,
  `layoutHeader`, `mergeHeader`, `dayProgress`, `headerDropKeys`, `measureColumns`, `Geometry`, `weekStartDay`,
  `clampPxPerMin`, `headerHeight`'s constants, and `:core`'s time formatting are used, never re-implemented.

## Non-obvious facts

- **Hide the night** ([spec](../../../../docs/specs/2026-11-30-hide-night-design.md), ADR 0056, the Android port
  [plan](../../../../docs/plans/2026-11-30-hide-night-android.md)): every grid y is `CalendarController.yOf(minute)` on the
  axis shown (the model's `yAt`, the strip `stripPx` = 24 dp) and every point read back is `minuteAtY` / `stripAtY`:
  cards (`Metrics.cardTop` / `cardHeight` take the axis; a card crossing a strip's edge is one box, its strip part
  proportional), hour lines and labels, the now line and dot, the ghost, the lifted card, hit testing, the zoom anchor
  (`zoomedScroll` with the axis: a finger on the strip keeps it), the floor (`(viewport − strips·24 dp) / visibleMin`), now
  at a third, the stored minute, the composed minutes. Off (the identity) every one of them is today's `minute × px`.
  **The axis requested and shown** (ADR 0056 §4): `requestNight(prefs.night)` runs in composition before anything reads
  the axis; `nightOpened` is the device's open state (not kept: collapsed whenever the screen is made); a change while a
  gesture holds the axis (`hold` … `release(anchor)`) waits; `showAxis(axis, anchor)` applies one now, keeping the
  anchor minute on screen (default, the web's `shownAxis`: the first changed piece's top when at or below the grid's
  top, else the minute at the grid's top, or, when that minute is hidden in either axis, the piece's end). The
  preference reaches the controller in a `SideEffect` (it is constructed on it, so the first frame has its axis). **Collapsed:** a
  card wholly inside a piece (`hiddenWhole` by its real minutes) is neither composed nor touchable and counts on its
  day's chip (`dayHidden`, `NightChip`, under the cards); the strip (hatch: one cached path, translated) is drawn in the
  grid's `drawBehind` above the lines; the gutter's label (`NightGutter`, a button naming the range and the cards hidden on
  the days on screen) and a tap on a strip (`Target.OnStrip`) open the night. **Open:** the wash and the dimmed hours
  (`NIGHT_HOUR_ALPHA`, the open pieces kept per range: `openNightPieces`), the handles (15-minute steps on the linear
  open axis from the down in root px, `validNight`, live `preview` kept through a remote range until the release, one
  `setNightHours` per release; adjustable for assistive tech: a progress range with `setProgress`, two step actions,
  48 dp tall) and the collapse button (a semantics click, a 48 dp target), always shown (no hover on a phone). Every touch on the night is the gesture layer's (the calendar's one delegated
  handler): the label and the strip (`Target.OnStrip`, in the gutter too), the handles' drag and the collapse button's
  tap (`Target.OnNight`, hit-tested by the rects and kinds the open controls write to the controller's `nightHits`,
  reaching over the first column). The controls have no pointer input of their own, only semantics (on the device the
  label's and the collapse button's own taps under the grid never arrived; device smoke, 2026-11-30). **Gestures:** proposals go through `keepOutOfNight` with `nightFrom` (the
  pointer's last minute off a strip); a drag resting on a strip for `NIGHT_HOLD_MS` opens the night under it (the strip's
  fill grows over the hold, `GestureState.nightHold` / `holdFill`, draw only; the timer is the layer's), passing over
  it never does; an auto-opened night collapses at the end of the gesture anchored on the committed card's start (a
  cancel or a refused drop: the strip's top), except a draw ending wholly inside it, which keeps it open (the new task is
  in view when the editor closes). **Motion:** the switch is instant and anchored; the unfold (a mask folding to each
  piece's foot, above the columns) and the settle (the strip growing from its top) are 200 ms of draw only
  (`controller.reveal`, set in the same step as the axis), none without motion; the unfold mask lies under the gutter's
  controls. The hatch keeps one path per band size (`NightInks.hatch`, `hatchBuilds` counts them): a scroll, a zoom
  or the settle builds none. Over another surface (a hand-over) the hold stops and counts afresh on the way back; a
  reveal asked for while a gesture holds the axis is dropped. **Reveal:** "Show in the calendar" (`CalendarHighlight`) on a task wholly
  inside the collapsed night opens it and scrolls to the minute the app asked for. A lifted card the night hides draws
  no outline and stays lifted. Not on Android: the keyboard paths of the web's reveal rule, the hold's press-drag draw from
  a strip (a hold on a strip does nothing), external events, group and copy drags.
- **Zoom floor** (owner 2026-11-23, the web's `minPx`): `CalendarController.floorDpPerMin()` is the zoom at which the day
  fills the grid's visible height (`viewportH / density / 1440`, at least the model's minimum); a pinch stops there,
  and a stored zoom below it (another screen, before the first measure) is raised at `placeGrid` and `restore`.
- A card's checkbox starts `EDGE_GAP` (4 dp) from the theme's colour edge (`cardEdge`), the text 6 dp after the box;
  a theme without an edge keeps the box 4 dp from the card's side.
- The gutter's now dot is not drawn while today's column starts at the gutter's edge: the now line's own dot is there.
- In Day view the date cell's content is shifted left by half the gutter, so the date sits at the screen's centre.

- Every spoken or shown word is a string resource (`values/` and `values-ru/`): the view chip is named from the localised
  choices by kind (`ViewChoice.kind`), never by comparing labels; "Untitled task" comes in through `ItemLabels`.

- **One delegated touch handler** (`GestureLayer`, `PointerEventPass.Initial`) covers the all-day lanes and the grid;
  cards and bars have no pointer input of their own, only semantics (a click opens, custom actions Complete / Reopen
  and Open). Hit testing is pure (`gesture/HitTest.kt`). A body tap is consumed by the layer, so the release never reaches
  a checkbox's own toggle; the checkbox's touch target is `CHECK_HIT` = the check zone (26 dp), not its default 44 dp, so a
  tap is one thing: open or complete. A pointer the system cancelled (an up that is already consumed) is no tap, no drop and
  no draft: the drag ends through `abandon()` (also when its coroutine is cancelled), the header resize returns to its start.
  The drop re-reads the screen's env (the ribbon may have paged). The checkbox's corner (and a bar's checkbox, at its start) is left
  to the `Checkbox`; the gutter is left to its children (the "All day" toggle). A touch that moves past the slop before
  the long-press timeout is left to the scrollables (horizontal ribbon on the date row + lanes + grid, vertical grid);
  after a hold every event is consumed, so the scrollables cancel. **The ribbon's horizontal scrollable is never an
  ancestor of the layer**: one sits on the date row, one on the lanes and grid box after the layer's `pointerInput`. A
  touch on a still-moving ribbon (a fling's tail) starts its drag at once and consumes in the Initial pass, which an
  ancestor sees first; the hold's consumption could not cancel it, so the ribbon followed the finger and the lifted card
  stayed on its day (owner 2026-11-24, `aHoldOnACardWhileTheRibbonStillMovesDragsTheCardNotTheRibbon`).
- **A fling turns one page** (`RibbonFling`, `restingScroll`, spec §8.2's snap to a span): Day a day, Week a week from
  its start, N days the N days shown from `CalendarController.restDay` (the left day while the ribbon last stood
  still), however fast the flick; a slow release settles on the nearest edge (N days: the nearest day). Owner
  2026-11-24: a flick in 3 days ran on uncontrolled.
- **Touch model (Android):** a hold lifts a card or a bar and the **same touch** drags it (the web needs a second touch:
  browsers decide scrolling at touchstart); the item stays lifted after the drop with its handles; a new touch on a
  lifted body or handle drags at once; a tap elsewhere or a scroll lowers it. A hold on an empty slot is a draft of the
  default duration that the same drag extends (`draftRange`, Android rule); a tap on an empty all-day cell drafts an
  all-day task; a tap on an empty grid slot creates nothing (web M3b). A second finger during a drag makes the step
  5 minutes (spec §8.2); two fingers otherwise zoom around their middle (0.25-4 dp/min).
- **Cross drags** (landscape spec §4): the lanes and grid box is a `DropZone` (`CalendarZone`) taking tasks of other
  surfaces: `GestureLayer.enter` makes a `Press.Sidebar` drag (the web's `propose {kind: "sidebar"}`: grid → timed at the
  slot with the default duration, lanes → all-day that day through `headerMove`), the same ghost, step key, edge loop
  (launched from the screen's scope, no pointer gesture of its own) and one call on `dropIn`; a note, a closed or gone
  task is not taken (`over` false: the source keeps its ghost). A card's or bar's **body** move whose pointer is over
  another surface's zone is handed to it (`handOver`): the ghost goes when the zone draws, the source stays dimmed, no
  edge loop; released there, the zone's `drop` runs and the calendar calls nothing. The item says whether the task
  repeats (the Tasks panel refuses a series). The ribbon pages only while the pointer is over it horizontally.
- **Day counts** (owner 2026-11-23, landscape spec §3): the view switch is a chip naming the days shown (Day, 2 days …
  6 days, Week; Russian plurals) and a menu with a row of figures, 1–3 on a narrow window, 1–7 on a wide one, each named
  by its view for TalkBack. A count maps onto the model's view (`ViewRules.kt`): 1 = Day, 2–6 = N days, **7 = Week,
  aligned on the week's start** (the model's and the web's Week, the stored Week of before, week paging). A stored
  count above the window's most shows as the most (`shownSpan` / `shownKind`, so a stored Week or 5 days shows as 3 days
  in portrait) and comes back on a wider window; `CalendarController.shownKind` / `span` are the shown view, `view`
  keeps the stored one (persisted). Choosing the count shown changes nothing (`chooseDays`).
- **The date row** has a corner over the gutter (`DATE_CORNER_TAG`) and the day cells in a box of their own, clipped:
  a day scrolled behind the gutter never shows in the corner, nor past the screen's sides (in landscape the shell's
  cutout padding is left of the calendar). **A short calendar** (its own height under `DENSE_BELOW`, 480 dp: a phone in
  landscape, a short split screen) shows the one-line row (`DENSE_DATE_ROW_HEIGHT`): the weekday, the number (today's
  on the brand mark) and the ring side by side, the weekday giving way first in a narrow column; the cell keeps its
  heading, name and tag. Portrait keeps the two-line row (room to spare; the web's look).
- **Placement by a tap** (landscape spec §5.1): while `zones.placing` holds a task of another surface, a touch on the lanes
  or the grid (a card, a bar or a checkbox's spot included; not the gutter, not the header's border) is `place`: a tap
  runs the zone's own path at the point (`enter` then `dropIn`: grid → timed at the slot with the default duration,
  lanes → all-day that day by `headerMove`, one call), a hold shows the ghost, which the same touch moves, and the release
  drops it; a scroll or a pinch stays the calendar's and the task keeps waiting. A task `enter` refuses (a note, a closed
  or gone one) is a reject haptic. A drop or a refusal ends the placement (`endPlacing`); a series is placed as a drag
  places it (its schedule moves, the rule stays). `CalendarCrossDragTest`.
- **A short calendar** (`dense`, a phone in landscape): the all-day lanes show one lane until expanded (the "All day"
  toggle, or the border dragged past one lane), whatever the stored portrait height (owner 2026-11-24).
- **The all-day lanes pack afresh** on a new revision and at each rest (`CalendarController.rests`); only a window moved
  mid-scroll keeps the bars' lanes (`CalendarData.header`, the web's `calendar-state` `prev`). Kept always, a reorder
  wrote its keys and showed nothing (owner 2026-11-24, the device scenario `PlacementSmokeTest` catches it).
- **A jump far from the canvas' origin** (`jumpTo`: a restored state, Show in the calendar) moves the origin onto the
  day; a scroll there would stop at the canvas' edge.
- **`CalendarHighlight`** (the app's Show in the calendar): the task's cards and bars rise a little and glow twice in the
  theme's `selectionRing`, then fade (`GestureState.pulse`, read in the layer and draw only; without motion the ring
  shows still).
- **Today off screen** fills the top bar's Today with the highlight (`HighlightChip`, the web's `.today-slot.away`).
- **A stored Week on a narrow window** (`compact`): `CalendarController.shownKind` / `span` are the shown view; `view`
  keeps the stored one (persisted). Choosing the view shown changes nothing.
- **Header drops** (a bar moved in the lanes, a card dropped there) call `headerMove` with the place among the bars of
  the new start day: `after` from the lanes under the pointer (`afterAt`) and the keys of `headerDropKeys` (the moved
  task's, or the copy sentinel `""` for an occurrence a move detaches, as the web's `task.headerMove`). A bar resize and
  anything dropped in the grid call `reschedule`. The web's make-room shifts of the other bars while dragging are not
  drawn; a bar's body over its own start day (no new schedule: a reorder) puts its ghost in the lane under the finger,
  allowed (owner 2026-11-24: a refused ghost read as "the order cannot change").
- **The ghost changes per step only** (`stepKeyOf`: area, day, lane, snapped minute, step): `propose` (the web's
  `calendar-gesture.ts`) allocates its `Schedule` only then. The edge loop (grid auto-scroll near its top / bottom,
  ribbon paging after a 450 ms hover at a side: a day, a week in Week) runs only while the pointer is near an edge.
- **Flings snap** (`RibbonFling`): N days to the day edge nearest the decay's end; Day one day and Week one week in the
  fling's direction (or the nearest page for a slow release; owner 2026-11-24: a flick in Day jumped two days). Animated jumps end with `settle` / a last `scrollBy`, because an
  animation's float steps stop a fraction short; `leftDay` forgives 0.5 px for the same reason.
- **The state is reported at rest** (`ReportAtRest`: when neither scroll is in progress; after a zoom, a header resize
  or toggle, a view switch) and only when it differs from the last report; a `state` the app hands in that differs
  from the last report moves the calendar (`CalendarController.restore`).
- **A tapped checkbox shows its new state at once** (`GestureState.pending`, until the next revision or 1.5 s): the
  completion moment plays on the tap. A repeating task's occurrence card is replaced by its closed copy in the next
  snapshot, which cuts its moment short (known).
- **Gutter at least 48 dp** (spec §8.2 **[agent]** had 56; 48 since the hours lost AM / PM, owner 2026-11-30: the
  web's 64 px is a desktop's); `TimeGrid` `gutterWidthPx` widens it to the widest hour label with its padding at the
  user's font size (a label is one line in a fixed width), and `measureColumns` gives the gutter the px whole columns
  leave over. The labels are core `gutterHour` (web `Calendar.svelte`): bare figures on a 12-hour clock, the period
  only at noon, 11 sp at 60 % (`hourLabel`). The corner's toggle wraps "All day" to two lines before it squeezes the
  chevron, and grows past the lane for them (a 28 dp row cut it to "All…").
- Robolectric tests run on a 360 x 760 dp xxhdpi phone (`src/test/resources/robolectric.properties`).
- **Covers (task cover spec §4, list covers spec §4.3):** a task's look carries the cover it shows (`TaskLook.cover`,
  the model's `shownCover` as a card rendition, memoised with the look per revision: a list's cover change makes new
  looks for that list's tasks only). A covered card paints the colour, the photo (the shared bitmap of its URL, read in
  draw), the px-stop scrim (none when the theme's covers are clear, `DopeShapes.coverLit`: Neon), the theme's vignette
  (`coverVignette`, Neon's shade from the top-left behind the text) and dim, keeps the list's edge, writes white with a
  soft shadow (the time at 86 %; a theme's `coverInks` replace them) and gives its checkbox and ring the on-photo colours
  (`DopeColors.onPhoto`, the ring on a dark disc); a covered bar the same with a uniform 0.56 scrim, clipped to its
  corners (a cut side square). Both carry `CoverRef`. An upcoming
  occurrence follows its series. `CalendarCoversTest` asserts it through the semantics.
- **Card fills and inks (Neon, 2026-11-28):** cards, header bars and the ghost fill with the hue's `card`
  (`--pop-<hue>-card`; a won't-do one with `wontDoTint`), their title in `cardText`, the time and the ghost's text in
  `cardTextMuted`, a bar's time in `cardAccent` (else the list's ink), the reveal pulse in `cardSelection` (a covered
  one keeps `selectionRing`), the checkbox in `DopeColors.onCard` (`CardInk`). Every theme but Neon resolves these to its
  surface and its own inks. `CalendarCardInksTest` reads the drawn fill (native graphics). Not ported: the web's
  external events (no native client shows them) and the draft (the phone opens the editor instead).
- Not built yet: the 2-line time range of tall narrow cards, the day-closed fanfare, the
  occurrence question ("Only this / All future"), the web's multi-selection and ⌥-copy, keyboard navigation.

## Ports

| Kotlin (`com.todopia.feature.calendar.…`) | Ports |
|---|---|
| `CalendarScreen.kt`, `CalendarController.kt` | `features/calendar/Calendar.svelte`, `Ribbon.svelte` (window, settle, re-anchor), `zoom.svelte.ts` (focal zoom), `calendar-state.svelte.ts` (header lanes) |
| `CalendarState.kt` | `model/calendar-view.ts` (`parseCalendarView` plus `firstDay` / `scrollMinute`) |
| `gesture/CalendarGesture.kt` | `model/calendar-gesture.ts` (`snapMinute`, `propose` with the sidebar press, `directed`, `keepOutOfNight`; no copy, group or draft move) |
| `ui/Night.kt` | `features/calendar/night/` (`NightStrip.svelte`, `NightChips.svelte`, `night-counts.ts`, `NightGutter.svelte`) |
| `gesture/HeaderDrop.kt` | `calendar-gesture.ts` `placed` (the `after`), `commands/defs/task.ts` `headerMoveStep` (the keys) |
| `gesture/GestureLayer.kt` | `features/calendar/gestures.svelte.ts` (touch: hold, lift, handles, auto-scroll) |
| `gesture/HitTest.kt`, `ui/CardView.kt` | `Card.svelte` (placement, the cascade, `.check`, `.handle`, the short-card rules, opacities) |
| `ui/HeaderLanes.kt` | `HeaderLanes.svelte` |
| `ui/CoverInk.kt` | the card inks (`.card` / `.bar` `--primary`), the white ink (or the theme's `--cover-*`), shadow, on-photo checkbox colours and ring disc of `Card.svelte` / `HeaderLanes.svelte` `.cover` |
| `ui/TimeGrid.kt` | `DayColumn.svelte`, `NowLine.svelte`, the gutter and grid of `Calendar.svelte` / `Ribbon.svelte` |
| `ui/DateRow.kt` | the date cells of `Calendar.svelte`, `DayProgress.svelte` |
| `ui/Overlays.kt` | `Ghost.svelte`, the lifted look of `Card.svelte` / `HeaderLanes.svelte` |
| `data/CalendarData.kt` | `calendar-state.svelte.ts` `CalendarDay`, `lookOf`; `model/tasks.ts` `subtaskProgress` |
| `data/TitleCase.kt` | CSS `text-transform: capitalize` of the synced `title_case` |
| `ribbon/RibbonMath.kt`, `ribbon/RibbonFling.kt` | `Ribbon.svelte` settle (`snapLeft`), spec §8.2's snap to a span |
- `CalendarData`'s builds are trace sections (`cal.day`, `cal.header`): Perfetto shows what a frame rebuilt. Its test
  runs under Robolectric for them.
- A card's and a bar's accessible words (Open, Complete / Reopen, Done / Won't do) are looked up when the semantics are
  read (`itemSemantics`), not on every composition of every card; a card without a repeat icon is its title's text alone
  (no row).
