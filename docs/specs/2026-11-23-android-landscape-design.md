# Android: the wide layout and dragging between the task list and the calendar — design

Status: the owner asked for it from the phone (2026-11-23, Xiaomi 1080 × 2400, 120 Hz); decisions the agent took are
marked **[agent]** with their reason. Builds on the Android spec
([2026-11-22-android-design.md](2026-11-22-android-design.md)), the web's M3b drop zones
([2026-11-15-m3b-calendar-gestures-design.md](2026-11-15-m3b-calendar-gestures-design.md) §6, ADR 0012) and the
calendar-to-sidebar drag ([2026-11-18-calendar-to-sidebar-drag-design.md](2026-11-18-calendar-to-sidebar-drag-design.md)).

## 1. The owner's words

1. "The week looks very bad because of the narrow screen. Maybe the week view isn't needed, or only in landscape."
2. "In landscape we can remove the bottom menu (3 icons) and just add a sidebar on the right as in the web version, so
   that you can easily drag tasks onto the calendar and back."
3. (The Tasks screen, portrait) "I want to be able to move a task onto the calendar."
4. (Landscape, 2026-11-23, second round) "I'd like to be able to increase / decrease the sidebar's width and hide it, to
   see the whole week."
5. (Portrait, the Tasks screen's left swipe) "This action now just opens the task's drawer, but I want to move the task
   into the calendar."
6. (Portrait, the editor) "I want to throw a task from the calendar back into the sidebar into its list, or if it is a
   subtask — into its parent task."

## 2. The wide layout

- **[agent] Wide = a window at least 600 dp wide**, not "landscape". Why: what matters is the room, not the rotation:
  the owner's phone in landscape is ~870 dp wide (wide), in portrait ~390 dp (narrow); a tablet or a foldable's inner
  screen in portrait has the room too, and a phone in split screen does not. 600 dp is Android's own "medium" width
  class. It is read from the configuration (`screenWidthDp`), so it changes once per rotation, not per frame.
- **Wide:** no bottom bar. The calendar fills the left; the Tasks screen is a panel on the right with a hairline
  between them, as the web's sidebar.
- **The panel's width** is the stored `SidebarView.width` (the web's 320 by default) in dp, kept between 240 dp and the
  web's maximum (560, and the calendar keeps the web's `CALENDAR_MIN_WIDTH`, 360): on the owner's phone (~870 dp) up to
  510. (Until the owner's item 4 it was fixed, at most 45 % of the window.)
- **The panel can be hidden** (the web's `SidebarView.hidden`, per device): the panel button in the calendar's top bar
  shows and hides it; its icon is the web's mirrored `sidebar` with the pane filled while the panel shows, empty while
  hidden (owner's item 4: the plain list icon did not say what it did).

### 2.1 Resizing and hiding by the edge (owner's item 4)

- **A grip on the hairline** (a capsule with a line, centred on the panel's edge, a 28 × 96 dp touch box): a horizontal
  drag moves the edge; the release sets the width (bounded as above). **[agent] Apply on release, with a preview**: while
  the finger moves, a 2 dp line in the theme's `ring` shows where the edge will be and the grip follows; the panes keep
  their widths. Why: the calendar's columns depend on its width, so a live resize re-measures and recomposes its days on
  every frame of a 120 Hz drag; the line and the grip are a layer translation and a draw, no layout. The drag is measured
  from where the finger went down (the touch slop included), so the line is under the finger.
- **Hide by dragging right** **[agent]**: a release 96 dp narrower than the minimum (below 144 dp) hides the panel; past
  that point the line goes, the panel is washed out with the ground and a haptic tick says so (and again when the finger
  comes back). The stored width stays for the next show.
- **Show from the edge** **[agent]**: while hidden, the same grip sits at the screen's right edge; a tap shows the panel
  at its stored width, a pull of at least 48 dp shows it at the width pulled out. The grip's box is excluded from the
  system's back gesture (`systemGestureExclusion`), so the pull is not Back. The top bar's button still does both.
- **[agent] Why a visible grip, not the whole hairline**: the panel's rows and the calendar's last column reach the
  hairline; a 96 dp grip in the middle takes the least from them and is findable (the owner had not found the hiding
  button). Not the screen-edge swipe the system owns.
- **Where the bottom bar's items go** **[agent]**: "+" (New task) and the panel button join the calendar's top bar
  (a slot the app fills: the calendar does not know about the panel); Search stays in the calendar's top bar and leaves
  the panel's (one Search on screen); Backlog, Trash, Settings, New list and the grouping stay in the panel's ⋯ (where
  they are on the phone already, and where the web keeps them). With the panel hidden they are one tap away (show it).
- The editor sheet, the overlays (Search, Settings, Backlog, Trash), the snackbar and the questions are above both
  panes, as in portrait.
- **Rotation keeps everything** **[agent]**: `MainActivity` handles orientation and size changes itself
  (`configChanges`), so a rotation recomposes once with the new configuration instead of recreating the activity;
  the calendar and the Tasks screen are `movableContentOf`, so moving them between the tab layout and the two-pane
  layout keeps their state (the calendar's view, day, scroll and zoom, the list's scroll, an open editor, the
  overlays). Why: recreating loses the open editor and the scroll, and rebuilds the world (store snapshot, fonts)
  for nothing. A rotation is one recomposition of the shell; no screen recomposes per frame of it.
- Insets: the shell also pads the display cutout (the punch-hole is at a side in landscape). **(owner 2026-11-23 on the
  phone: "this sticks out into the notification shade", "the camera is here")** The panes and the overlays pad the system
  bars and the cutout, each side by its own inset only (`shellInsetsPadding`; the overlays lacked the cutout), and the
  editor's sheet pads the cutout's sides. What the owner saw by the camera was the date row's previous day: the row did
  not clip, so a day scrolled behind the gutter drew left of the calendar, in the cutout's padding. The date row now has
  a corner over the gutter and its days in a clipped box of their own (as the time grid's gutter covers its columns).

## 3. A number of days, as many as there is room for

- ~~Day and 3 days on a narrow window, Week too on a wide one~~ (first round). **Owner 2026-11-23:** "give the option to
  pick a specific number of days: in landscape from 1 to 7, and in portrait 1–3". The switch is a chip naming the days
  shown and a menu with a row of figures: **1–3 on a narrow window, 1–7 on a wide one** (each figure named by its view
  for TalkBack: Day, 2 days … 6 days, Week; Russian plurals).
- **[agent] The counts map onto the model's views:** 1 = Day, 2–6 = N days (`days` = the count), **7 = Week, aligned
  on the week's start**. Why Week and not 7 rolling days: Week is the model's and the web's seven-day view, so a stored
  Week of before keeps its meaning (no migration of the stored state); seven columns from the week's start read as
  "this week" (Mon–Sun, the month label of that week, a fling pages a whole week), which is what a seven-day calendar
  view is elsewhere (the web, TickTick, Google Calendar); 2–6 days have no week to align on. The chip says "Week" for 7,
  so the alignment is not a surprise.
- **[agent] A stored count above the window's most is kept and shown as the most** (a stored Week or 5 days shows as
  3 days in portrait); widening the window shows it again (Week aligned to the week's start). Why: a rotation is not a
  choice; the user's choice is only overwritten when they pick another count. Picking the count already shown (3 days
  standing in for Week) changes nothing.
- The first-run view stays Day on a phone (the model's `parseCalendarView(narrow = true)`).

## 3a. A one-line date row on a short calendar

- **Owner 2026-11-23:** "in landscape, increase the calendar's height by shrinking the date area (Mon 23) or moving it".
- **[agent] A calendar under 480 dp tall shows the date row on one line** (the weekday, the number, the ring side by
  side; today's number on the brand mark; about half the height). It is the calendar's own height, not the rotation
  (Android's compact height class is a window under 480 dp): a phone in landscape and a short split screen get it.
  The cell keeps its heading, its name ("Monday 23 November, today") and the ring's place in it; in a narrow column the
  weekday gives way first.
- **[agent] Portrait keeps the two-line row.** Why: a phone in portrait has height to spare (the grid is most of the
  screen), and the big number under the weekday is the web's look and reads at a glance over 1–3 wide columns.

## 4. Dragging between the panel and the calendar (wide)

The web's drop zones (M3b §6), ported: features do not import each other, so the seam is a small contract in
`:components` (`drag/DropZones.kt`), which both features implement and the app creates and hands to both.

- `DropZones` (one per shell): the zones registered, the cross drag under way (`session`), `zoneAt(window point)`.
- `DropZone`: its place on screen (from layout), `accepts(item)`, `over(item, local point)` (returns whether the zone
  draws the item itself), `leave()`, `drop(item, local point)` (the zone runs its one call).
- `CrossDrag`: a source's side — on every move it hit-tests the foreign zones (never its own), calls `over` / `leave`,
  and on the release `drop` on the zone under the finger; the source keeps its own behaviour when no zone is there.
- `DragTask(taskId, occurrence, title, repeating, from)`: what crosses (a task; lists never cross).

**Panel → calendar.** A task row long-pressed in the panel (the existing lift and haptic) and moved over the calendar's
lanes and grid hands itself over: the row's ghost and drop line go, the calendar draws its own ghost (the task's look,
the time or the date it would get). It drops as the web's sidebar drop (`propose {kind: "sidebar"}`, M3b §5): in the
grid timed at the slot under the finger with the default duration, held within the day; in the all-day lanes all-day
that day, at the place among the bars there (`task.headerMove`). A task already scheduled is rescheduled the same way;
a drop that changes nothing does nothing (dimmed ghost). Notes and closed tasks are refused (they take no date). The
grid auto-scrolls near its top and bottom and the ribbon pages after a hover at its sides, as for a card. One command
per drop (`task.setSchedule` or `task.headerMove`, one undo step); haptics as the calendar's own drags (a tick per
step, a confirm on the drop).

- **[agent]** In Tag grouping a task row lifts too when a zone exists (it moves nowhere in the list: Tag mode has no
  in-list drop on the phone), so the calendar is reachable from every grouping.

**Calendar → panel.** A card's or bar's body moved (after the hold that lifts it) off the calendar over the panel
hands the task over: the calendar's ghost goes (the source stays dimmed), the panel draws a copy of the task's row
under the finger and the drop line or tinted row where it would land. The drop removes the date and moves the task
there in one command, `task.unscheduleTo` (ported now, the web's step: the schedule cleared, its reminders with it,
plus the target's move or priority), one undo step. A drop on the task's own row or own place still removes the date
(`samePlace`). **Repeating tasks are refused** (owner, web: unscheduling a series deletes its rule): the panel shows
"not allowed" and the drop does nothing (reject haptic). Done tasks are refused. Resizes, stretches and drafts never
hand over. The ribbon no longer pages while the finger is beyond its left or right edge (web rule).

- **[agent]** Tag grouping refuses calendar drops (the phone has no retag drop yet); List and Priority take them.

## 5. Portrait: from the Tasks screen onto the calendar

- **[agent] Drag the row onto the Calendar tab.** While a row is lifted, holding it over the bottom bar's Calendar
  tab for a moment (400 ms; the tab is tinted while it waits) switches to the calendar under the finger, and the same
  drag goes on to a slot or the all-day lanes, with every rule of §4. The Tasks screen stays composed under the
  calendar until the finger lifts (its gesture owns the pointer). Why this one: it is one continuous gesture to an
  exact time (the calendar's own ghost shows it), the fastest path the owner can have on a narrow screen; a time
  picker ("Schedule", the row's left swipe and its ⋯, which already exist) stays for exact dates far away.
- The same works the other way: a lifted card held over the Tasks tab shows the Tasks screen, where it drops as in §4.
- When the finger lifts, the tab the drag went to stays (the user sees where the task landed).

### 5.1 The left swipe places the task on the calendar (owner's item 5)

- An open row's left swipe (the calendar icon, "Schedule") no longer opens the editor: the calendar shows (the Calendar
  tab on a narrow window; on a wide one it is already beside the panel) with the task **waiting to be placed**, and a
  banner at the bottom of the calendar: "Tap a time for “Title”" and Cancel.
- **A tap** on the grid places it at the slot under the finger, timed for the default duration; on the all-day lanes,
  all-day that day (among the bars there); a tap on a card or a bar places it at that time or day (it does not open the
  card). **A hold** shows the task's ghost under the finger, the same touch moves it and the release places it there.
  A scroll or a pinch is the calendar's as ever (find the day first); the task keeps waiting.
- It is the drag's path, not a second one **[agent]**: `DropZones.placing` (in `:components`) holds the task; the
  calendar's own zone runs as for a row dropped on it (the sidebar press of M3b §5: `task.setSchedule` or
  `task.headerMove`, one command, one undo step, "Rescheduled · Undo"), so every rule of §4 holds: a note or a closed
  task is refused (reject haptic), a repeating task moves as a dragged one does (its schedule; the rule stays).
- Cancel, Back (with no editor or overlay open) and leaving the Calendar tab end the placement without a change.
- **[agent]** A closed row's left swipe keeps opening its editor (a closed task takes no date by a drop), and the row
  menu's "Schedule" stays the editor (its date panel: exact dates far away).

### 5.2 Remove from calendar in the editor (owner's item 6)

- The editor's ⋯ has **"Remove from calendar"** ("Убрать из календаря") for a task with a date: its date goes, the task
  stays in its list, a subtask under its parent (only the schedule changes), with "Date removed · Undo".
- It is the web's "Remove date" (`task.schedulePreset` clear, ⌘K's "Remove date"), not `task.unscheduleTo` (which also
  moves the task to a drop's place: here the place does not change).
- **[agent] Not for a repeating task, nor an occurrence**: clearing a series' date deletes its rule (owner, the drag onto
  the panel refuses it for this reason), and the web's preset refuses an occurrence. The date panel's Clear still
  clears a series' date for whoever means it.
## 6. Performance

- The ghosts move by `graphicsLayer` only and change per step (the calendar's step key, the list's target); a hand-over
  changes one state each side. Zone bounds are cached at layout; a move costs a matrix transform and a rectangle test.
- The tab layout composes one screen (two only while a portrait cross drag is under way); the wide layout composes
  both. A rotation is one recomposition.

## 7. Tests

- `:components`: `DropZones` (hit order, the source's own zone excluded, `leave` on exit, the session).
- `:commands`: `task.unscheduleTo` (move, priority, same place, a series / unscheduled / trashed / note refused, one
  undo step restores the date, the reminders and the place).
- `:feature:tasks`: `resolveDrop` for an item off the calendar (its place from the store, `samePlace`, a note in a
  priority group); the screen's zone (a calendar task over a row → `unscheduleTo` with its target; a repeating task
  refused); the screen as a source (a row dragged over a foreign zone hands over, no `move`). `TasksDragTest` stays.
- `:feature:calendar`: the view rules (counts per width, 1 / 2–6 / 7 onto Day / N days / Week, a larger stored count
  shown as the most and back); per window (`w411dp-h891dp-port` / `w870dp-h411dp-land`): the counts offered, the
  date row's one-line mode keeping its semantics, no date cell in the gutter corner mid-drag; the zone (a panel task over
  a slot → `reschedule` timed with the default duration, over the lanes → `headerMove`; a note refused); a card's body
  dragged off onto a foreign zone hands over (no `reschedule`); the gesture tests stay.
- `:app`: the shell's insets (a landscape cutout on the left: the content starts after it, the right side keeps its
  room); the layout per window (Robolectric `w411dp-h891dp` / `w891dp-h411dp-land` qualifiers: bottom bar or panel),
  state kept across a switch (movable content), the panel's toggle; a drag from a real Tasks screen onto a real
  calendar ending in one call; `panelDrop` (the bounds, the hide and reveal thresholds), the grip and the edge pull
  driven by touch; a placement's banner and its tap on a real calendar, Cancel; a row's swipe starting a placement
  (`CommandHostTest`, the real `TasksHost`); "Date removed · Undo" for Remove date.
- `:feature:calendar` (placement): a tap on a slot, a card, the lanes; a closed task refused; a hold moved and released;
  a scroll that leaves the task waiting. `:feature:editor`: when "Remove from calendar" shows, its one step and undo.

## 8. Not done (follow-ups)

- The web's multi-selection and ⌥-copy across the two; a tablet's own layout beyond this one.
- The Backlog screen's left swipe still opens the editor (an overlay over the calendar: placing from it would close it
  first); the owner asked for the Tasks screen's.
