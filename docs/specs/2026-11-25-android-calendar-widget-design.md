# Android Calendar widget — design

Date: 2026-11-25. Owner's request (chat): "a widget that is the calendar we see when the app opens, only in a widget, so
the app need not be opened; universal, scales with its size, the number of days changes; if possible complete, move a
task to another time, stretch it — one convenient widget for everything." The owner chose (chat, 2026-11-25): **a card's
tap opens a sheet over the home screen with a mini timeline where the task is dragged and stretched by hand, plus quick
shift buttons**; **the Day / Days / Week widgets stay**. Decisions not taken by the owner are marked **[agent]**.

## 1. Why and what

The calendar is the app's first screen; a home-screen glance at it, with the daily small edits (tick off, push by a
quarter hour, stretch, move to tomorrow) done in place, saves opening the app many times a day. The fourth widget,
**Calendar**, is the app's time grid as a widget: day columns side by side, an hour gutter, timed cards placed by start
and duration with the calendar's cascade, the all-day lanes above, the now line, in the widget's theme.

Goals: the grid as the app draws it; any size from 2×2 to the whole screen; 1–7 days, chosen or fitted to the width; tick
off in place; move and stretch without opening the app; create at a tapped hour; fast (spec §9: ≤ 50 ms warm update).

Non-goals: drag on the widget itself (Android widgets receive taps only, in every launcher); covers in the widget
(a bitmap per card would cross the 1 MB binder limit) **[agent]**; pinch-zoom (no gesture); editing titles,
descriptions, lists in the sheet (that is the app's editor: "Open in app").

Anti-goals: a widget that jumps while the user reads it; a sheet that waits on the disk or the network before its first
frame; a second scheduling logic beside the commands.

## 2. Android constraints that shape it

- RemoteViews has no absolute positioning below API 31 and no measuring. Cards are placed with **remotable** setters
  that exist on every API level the app supports (minSdk 26): `TextView.setHeight` (a strut gives a view an exact
  height in px) and `LinearLayout.setWeightSum` + `setGravity` (a single weight-1 child takes `1 / weightSum` of the row,
  at its gravity). No dp of the widget's width is ever needed: the launcher's reported sizes are approximate.
- A collection (`ListView`) scrolls by finger but RemoteViews can only `smoothScrollToPosition`, which brings an item
  into view at the nearest edge. So the widget never scrolls programmatically: **the list starts where it should**
  (§4.3).
- One pending-intent template per collection: the existing trampoline (`EXTRA_OP`) gets two more ops, `edit` and
  `create`.

## 3. The widget

### 3.1 Anatomy (top to bottom)

```
┌──────────────────────────────────────────────┐
│ Nov 24 – 27        ‹  Today  ›   3d   ＋      │  header (40 dp)
│      Mon 24  Tue 25  Wed 26  Thu 27          │  date row: weekday + number, today in the brand pill
│      ▬▬▬ Trip ▬▬▬▬▬▬▬▬▬▬     ▬ Rent ▬       │  all-day lanes (0-3 lanes, "+N" when more)
│ ⌃ Earlier · 2                                │  shown when the list does not start at midnight
│ 9  ┌──────┐                                  │  the time grid: a scrolling list of hour bands
│    │☐ Call│ ┌──────┐                         │  cards with the list's edge, the priority box,
│ 10 └──────┘ │☐ Gym │                         │  title and time when they fit
│ 11 ●━━━━━━━━│━━━━━━│━━━━━━━━━━━━━━           │  the now line in today's column
└──────────────────────────────────────────────┘
```

- **Header**: the month span (`formatMonthSpan`; tap: the app on the first shown day), ‹ and › (page by the shown day
  count), **Today** (only when paged away), the **days chip** ("3d"; tap cycles 1 → 2 → 3 → 5 → 7 → 1 and leaves Auto;
  Auto is restored in the configuration) **[agent]**, ＋ (the capture window). Below 200 dp of width the header is
  compact: the title is the first day's short date, the chip and Today go (› and ‹ stay) **[agent]**.
- **Date row**: per day the weekday and the number; today's number in the brand pill (the app's date row); a tap opens
  the app on that day. Weekends tinted when the synced "Highlight weekends" is on (the whole column, as the app).
- **All-day lanes**: `layoutHeader` over the shown range; bars span their days (§3.3), the list's surface and ink, the
  checkbox, the title. At most 1 / 2 / 3 lanes by the widget's height (< 220 / < 360 / more dp) **[agent]**; the bars
  that do not fit become a "+N" per day in the last lane, whose tap opens the app on that day.
- **Grid**: a `ListView` of **hour bands** (§4.2); a gutter of hour labels (`formatHour`, 12 / 24 h by the synced
  setting), hour hairlines, day separators, cards (§3.2), the now line (2 dp brand line with a dot, today's column only),
  and under them per day an empty **hour cell** per hour: its tap opens the sheet in create mode at that hour.

### 3.2 A card

The app's card (web `Card.svelte`): the list's surface tint, a 3 dp edge in the list's ink, the priority-toned
checkbox, the title, the time range under it in grey (the app's `mutedForeground`; owner, 2026-11-27); done / won't do / upcoming occurrences fade (`DONE_OPACITY`,
`wontDoOpacity`, `OCCURRENCE_OPACITY`), done cards keep their colour (owner, earlier), won't-do shows the cross. A card
shows what fits its height (RemoteViews cannot measure; `CardFit` counts dp from the text sizes and the font scale):
title and time, title only, or nothing (a coloured sliver) — the web's "short cards fit their line or show none".
Overlaps use the calendar's cascade (`layoutDay`: column c of k starts at c / k and runs to the right edge; later
columns on top). Title case follows the synced setting. API 31+: a real `CheckBox` with a check response (flips at
once); below, an image (the existing rows' code).

A tap on the card: the sheet (§5). A tap on the box: complete / reopen in place (the existing toggle path).

### 3.3 Placement without coordinates

A card's slot is `top`, `height` (minutes of its band) and `left` (fraction of the day column, `c / k`); its width runs
to the column's right edge. The card's layout is one RemoteViews:

```
LinearLayout (vertical, match_parent)
  TextView top strut          setHeight(top px)
  LinearLayout row            gravity END, weightSum = 1 / (1 − left)
    FrameLayout card          weight 1 (width (1 − left) of the column)
      TextView height strut   setHeight(height px)
      … the card's content (match_parent)
```

An all-day bar from column `s` spanning `n` of `N` days: an outer row with gravity END and
`weightSum = N / (N − s)` holding an inner row (weight 1) with gravity START and `weightSum = (N − s) / n` holding the
bar (weight 1). Both nest one level of weights horizontally (two measure passes of a small view); vertical placement
uses no weights at all.

## 4. Model (pure, JVM-tested)

### 4.1 Days

`days` is **Auto** (0, the default **[agent]**) or 1–7. Auto = `clamp(floor((width − gutter) / 72 dp), 1, 7)` of the
reported width; before the launcher reports one, 3. The first day is `today + pageOffset`; the page offset (per
widget, `WidgetState`) resets when the day it was set on is over (it is stored with that day) **[agent]**.

### 4.2 Hour bands

The day's 24 hours are cut at every whole hour that no shown card crosses (a card's packed end, `MIN_PACK_MIN`, counts),
so a card always lies inside one band and is never split — except at the list's start (§4.3), where a card that began
earlier is cut, as the calendar's own viewport cuts it. Each band is a list item whose id is its start hour (stable
ids: the launcher keeps the scroll on a data change). Band height = hours × the hour height (Compact 40 / Normal 52 /
Large 68 dp, configured; Normal by default **[agent]**).

### 4.3 Where the list starts

The list holds the bands from the **start hour** to 24:00, and above them one "⌃ Earlier · N" row (N = the open items
that end by the start on the shown days; "⌃ Earlier" when 0) whose tap shows the whole day (`WidgetState.earlier`, reset
with the page). The start hour is: when today is shown, the hour before now; otherwise the earliest shown card's hour,
capped at 8:00. It is never lowered to a band's start (owner's device check, 2026-11-27: on a busy day one band ran
from 7:00 to the evening and the widget opened at 7 AM at half past one): a card across the start is shown from it, its
time still its own. With "earlier" on, it is 0 and the row goes. The
widget therefore opens where it should, with no scroll action, and a data update never moves the list (stable ids). The
start moves at most once an hour (when today is shown).

### 4.4 Caps

At most 120 cards and bars (`WidgetModel.MAX_ROWS`, the binder limit); past it the latest cards are dropped. Hour cells
are 24 per day.

## 5. The sheet (`WidgetSheetActivity`)

A translucent Compose activity in `:feature:appwidget`, over the home screen, in the widget's theme; it slides up from
the bottom; back or a tap above it closes it. It never shows the app.

```
┌──────────────────────────────────────────┐
│ ☐  Call with the team            ⤢ Open │  checkbox, title, open in app
│ ‹   Tue 25 Nov   ›        10:00 – 11:00  │  move a day back / on; the time range
│ ┌ mini timeline (the day, scrolls) ────┐ │
│ │ 9  ─────────────────────────────     │ │  the day's other items faded, as context
│ │10  ┌═══════════════════┐ ← drag      │ │  the task: drag the body to move,
│ │    │ Call with the team│             │ │  the top / bottom grips to stretch;
│ │11  └═══════════════════┘             │ │  15-minute steps (GRID_MIN), the ghost
│ └──────────────────────────────────────┘ │  follows the finger, one write on the drop
│ [−1h] [−15m] [+15m] [+1h]  [All day]  🗑 │  quick shifts; all day ↔ timed; delete
└──────────────────────────────────────────┘
```

- **First frame**: the widget's intent carries the card's title, hue, day, minutes and mark, so the sheet draws at once;
  the store's data replaces it when `WidgetDataSource.load()` returns (it hydrates a cold process first). Root
  invariant 1.
- **Writes**: every drop, shift, day step and the all-day toggle is one call of `WidgetActions.reschedule(task,
  occurrence, schedule)`, which the app maps to `task.setSchedule` (the calendar's own drop command: one undo step, an
  occurrence's change detaches it as in the calendar). The schedule is computed by `:model`'s `shiftSchedule`,
  `offsetSchedule`, `setAllDay`, `slotSchedule`. The checkbox is `toggleDone`. After a write the sheet re-reads the store
  (the command ran synchronously on the main thread) and the widget updates (`WidgetUpdater.requestUpdate`).
- **Drag**: the task's card takes the pointer the moment it is touched (the timeline scrolls only from empty space);
  moving snaps the start to 15 minutes, a grip moves its edge (at least 15 minutes long); near the timeline's edge it
  scrolls. A ghost (`graphicsLayer`) follows; the store is written once, on the drop (apps/android invariant 7).
  Accessibility: custom actions "15 minutes earlier / later", "Longer / Shorter".
- **All-day tasks**: an all-day lane in the sheet shows the bar; ‹ › move it; "All day" off makes it timed at the
  `setAllDay` default; the timeline shows the day for context.
- **Create mode** (an empty hour cell): a draft card at that hour, `defaultDurationMin` long, the same drag and grips, a
  title field focused with the keyboard up; Done creates it (`WidgetActions.create(title, schedule)` → `task.create`
  into the Inbox); an empty title closes without creating.
- A task that is gone (deleted elsewhere) closes the sheet.
- **Another task of the day** (owner, 2026-11-27): a tap on its faded card moves the sheet to it, so several tasks are
  rearranged without leaving the widget; a draft being added is dropped.
- The handle (and the header) pull the sheet down; past 96 dp or on a fling it closes. **Up** (owner, 2026-11-27) they
  open it to the whole screen (the timeline grows to the status bar; past 72 dp or on a fling); pulled down 72 dp it goes
  back to half. TalkBack: Expand / Collapse on the handle.
- **Boxes on the cards** (owner, 2026-11-27): every card tall enough (21 dp) has its box; the task's completes or reopens
  it, another card's completes that task in place. A completion plays the theme's moment over the sheet and its voice
  (the theme's, else the user's sound; Off is silent); the app plays no second one while it is not on screen.
- **Delete** (owner, 2026-11-27): a trash button at the end of the shifts asks first — "Delete" for a plain task, Only
  this / All future / All unfinished recurrences for an occurrence of a series — then `WidgetActions.delete`
  (`task.delete` / `task.deleteRepeat`, one undo step in the app) and the sheet closes.

## 6. Seams (what changes outside the widget)

- `WidgetActions` becomes an interface of four: `toggleDone`, `reschedule`, `create`, `delete`. `:app` maps them to
  `TaskCloseCommands.toggleDone`, `TaskScheduleCommands.setSchedule`, `TaskEditCommands.create`,
  `TaskCloseCommands.delete` / `deleteRepeat` on the active session.
- `WidgetKind.CALENDAR`, `CalendarWidgetProvider`, `calendar_widget_info` (4×4 target, 2×2 – any, reconfigurable,
  `configuration_optional`, a preview layout).
- `WidgetIntents`: ops `edit` and `create` → the sheet; broadcasts `PAGE`, `TODAY`, `CYCLE_DAYS`, `EARLIER` → the
  action receiver, which updates `WidgetState` and re-renders that widget at once.
- `WidgetSchedule`: while a Calendar widget shows today, an inexact non-waking alarm every 15 minutes moves the now line
  (it fires only while the device is awake) **[agent]**.
- `WidgetConfig`: `days` takes 0 (Auto) for the Calendar kind; `hourHeight` (Compact / Normal / Large); the
  configuration screen shows Days (Auto, 1–7), Hour height, Show completed, Text size, Opacity, Theme, and a Compose
  preview of the grid.

## 7. Tests

- Pure: bands, the start hour and the Earlier row, the slot fractions, `CardFit`, auto days, lanes and "+N", paging and
  its reset, the cap, the sheet's drag math (snap, clamp, move / stretch, all-day toggle).
- Robolectric: the Calendar RemoteViews applied under an `AppWidgetHostView` (texts, the header's pending intents, card
  fill-ins, the reapply keeps one set of views), the receiver's header actions, the trampoline's new ops, the sheet
  (Compose: first frame from the intent, a drag that writes once, shifts, create), the updater end to end.
- Device smoke: the calendar widget drawn by a real launcher host on the R8 build, the sheet opened and a shift written.
