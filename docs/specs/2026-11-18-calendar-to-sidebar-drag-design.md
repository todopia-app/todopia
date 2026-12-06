# Dragging a task from the calendar to the sidebar — design

Status: approved by the owner on 2026-11-18 (the two questions below were asked and answered; the rest is the
agent's, marked **[agent]**). Small change on top of the calendar gestures (M3b, ADR 0012) and the sidebar's
outside-drop zone (subtask-drag spec).

## 1. Problem

Owner report: a task on the calendar cannot be dragged into the sidebar (on the right). The pointer leaves the
ribbon on its right edge, the ribbon edge-scrolls at full speed "beyond the edge", and the drop lands on whatever
day the ghost last showed. Root cause: M3b listed "dragging from the calendar to the sidebar" as a non-goal, so the
calendar's gesture controller never consults the app's `DropZones` registry, and its horizontal edge scroll keeps
pulling while the pointer is outside the ribbon.

## 2. Behaviour

- A card's or bar's **body** move (not a resize, not a create, not the header's border) that leaves the ribbon
  over another feature's drop zone hands the task to that zone: the calendar stops edge-scrolling, hides its own
  ghost (the source stays dimmed) and, for a zone that wants the source's ghost (the sidebar), draws a floating copy
  of the task's row that follows the pointer. Back over the ribbon, its ghost is back.
- **Owner: a drop on the sidebar removes the date and moves the task** to where a sidebar row dropped there would
  land (`model/drop`): a list's top level, before / after / inside a task, a Priority group, a Tag group. One command,
  one undo step (`task.unscheduleTo`). A drop where the task already is (its row is shown when "hide scheduled" is
  off) still removes the date.
- **Owner: a repeating task is not taken** (a series, any of its occurrences, a completion-mode series): unscheduling
  a series deletes its rule, too destructive for a stray gesture; the sidebar shows "not allowed" and the drop does
  nothing. The repeat is removed in the date panel.
- Done tasks are no sidebar drop (as for every outside drag). The sidebar takes the drop only in the lists view.
- **[agent]** The ribbon edge-scrolls horizontally only while the pointer is over it horizontally (the gutter
  counts); beyond its left or right edge it no longer pulls at full speed. Why: beyond the right edge is the
  sidebar, and passing over its search field (no zone there) must not race the days. Vertically nothing changes.
  Cost if wrong: one condition in `Ribbon.autoScroll`.
- `Esc` cancels as before (the zone's indicator goes with it).

## 3. Approach

Reuse the drop-zone seam the other way round (as subtask drag did): `Calendar` hands its `DropZones` registry
to the gesture controller, which hit-tests foreign zones (never its own) while a body move is outside the ribbon,
and calls `over` / `leave` / `drop`. The dragged item is a `DragItem` with `offCalendar: true`; the sidebar's zone
then resolves with `DropRules.samePlace` (the task's own place is a target) and runs `task.unscheduleTo` with the
resolved target, refused (blocked indicator) when the command is unavailable. No new foundation piece.

## 4. Changes

- `model/drop`: `DragItem.offCalendar?`; `DropRules.samePlace?` — a drop on the task's own row or own place, its own
  group or a priority / tag it already has, is a target (the command also changes what the place does not show).
- `commands`: `task.unscheduleTo {id, to}` ("Remove date and move"), `to` a task target of `model/drop`
  (`task-move`, `task-priority`, `task-retag`); one step: the schedule cleared (`setSchedule` none: its reminders go
  too) plus the target's mutations (a no-op target leaves the clearing alone); unavailable for a trashed, unscheduled
  or repeating task and for a refused move. `task.retag`'s mutations become `retagMutations` (shared).
- `features/calendar`: the controller takes `zones`; a body move outside the ribbon over a foreign zone hands the task
  over; `floating` (the row copy) rendered with `widgets/drag` `DragGhost`; `Ribbon.autoScroll` horizontal rule.
- `widgets/drag` `DragGhost`: takes anything with a `ghost` (not only a `Drag`).
- `features/sidebar`: the outside zone runs `task.unscheduleTo` for an `offCalendar` item.

## 5. Tests

Unit: `model/drop` with `samePlace`; `task.unscheduleTo` (move, priority, retag, same place, series / unscheduled /
trashed unavailable, one undo step restores date, reminders and place). Browser: `Ribbon` autoScroll beyond the side
edges; calendar gestures: a body move over a fake foreign zone calls `over` / `drop` (and not `task.setSchedule`), no
edge scroll meanwhile, a resize never hands over, `Esc` leaves; `Sidebar`: an `offCalendar` item runs one
`task.unscheduleTo`, a series is blocked. E2E (`calendar-drop.spec.ts`, Chromium and WebKit): a timed card dragged
onto the Inbox row loses its date and shows in the sidebar; `⌘Z` puts it back.
