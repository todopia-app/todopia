# ADR 0075 — Header lanes independent of the scroll; day columns that share the width exactly

- **Status:** Accepted (owner bug report 2026-12-15: "when I scroll, tasks appear and disappear in the calendar; when I
  resize the right sidebar everything shakes, and I think days jump").
- **Context:** [M3a spec](../specs/2026-11-14-m3a-calendar-grid-design.md) §6.2 (the ribbon) and §6.4 (header lanes
  while scrolling), [header order spec](../specs/2026-11-18-header-order-design.md) §5.2, [ADR 0021](0021-header-order.md).
  Changes the as-built ribbon geometry (whole-px columns) and the lane memory of §6.4.

## Context

Three defects, measured in the real calendar (the browser harness, Chromium and WebKit):

1. **Bars changed lanes at every rest.** `layoutHeader` packed the bars of the rendered window (the visible days plus
   one viewport on each side), greedily in `headerOrder`. A bar's lane depends on the bars that start before it and
   reach it, so it depended on the window's left edge, off screen. Bars kept their lanes while the window moved
   (`prev`), and every rest repacked them for the new window: a scroll of one day moved bars that stayed on screen by
   a lane or more, up and down, into the lanes the collapsed header hides ("+1") and out of them. Dense test data:
   lane changes at most rests of a day-by-day scroll.
2. **The grid slid back and forth while the width changed.** Columns were whole px (`floor((width − gutter) / days)`)
   and the gutter took the px left over (64–70 px for a week, 64–77 for 14 days). Each px of width moved every day a
   px; every `days` px the gutter dropped back and every day jumped back by `days − 1` px.
3. **A resize frame restyled the whole calendar.** `--col-w` and `--gutter-w` were set on the scroller, inherited by
   every descendant: each change (every frame of a resize) restyled every element of the ribbon (14.5k at 40 cards a
   day: 12–32 ms of style alone). A resize ran at ~25 fps at 40 cards a day, with 130–270 ms stalls at 10 a day.

## Decision

1. **A bar's lane depends on the bars alone.** `layoutHeader(range, items)` packs every bar from its own start day,
   never clipped at the range's left edge, and lays out only the bars in the range. The caller passes every bar from
   `headerPackStart(range.from, headerOn)`: the earliest start among the bars that cross into the range's first day,
   followed back until no bar crosses in. A bar that starts before that day ends before it, so it moves no lane from
   there on; greedy packing in start order never lets a later bar move an earlier one. A bar has the same lane in every
   window that shows it: no lane memory (`prev`) and no repack at rest. A change of the bars themselves (a drop, a
   delete, a new bar) still packs at once, leaving no gap (owner 2026-11-18). The calendar keeps the days it reads
   before the window (`evict` keeps `packFrom … window.to`). The chain is usually empty (no bar crosses the window's
   left edge); a long all-day bar (at most 366 days) takes it back to its start. It is read back at most
   `PACK_BACK_DAYS` (two such bars, 732 days): a chain that crosses every day boundary for longer is cut there, the
   one case where a lane may still depend on the window. Measured: merging and packing 390 days' bars is 0.26 ms p95
   (the budget for 21 days is 0.5 ms); a year-long bar over a year of 10 cards a day costs no frame.
2. **The days share the width exactly.** The gutter is a fixed 64 px and `colW = (width − gutter) / days`, a fraction
   of a px (as M3a §6.2 first specified). A day's edge is then a fractional scroll position, which engines store on a
   device pixel, rounded (Chromium) or cut (WebKit: a whole px at 1x): `model/ribbon`'s `EDGE_PX` (1 px) counts a
   scroll offset within it before an edge as on the edge (`leftDayAt`, `visibleRange`, `reanchorShift`, the settle). A
   pointer is no scroll offset: `dayAtX` floors it, and `pointAt` keeps its day on the days on screen (with the
   tolerance, the grid's last px read as the next day, off screen, at most widths: review of 2026-12-15). A re-measure puts the left
   day's edge on a device pixel: the column is a hair off the exact share (under a fiftieth of a px over a week), so the
   left day sits exactly at the gutter at every width (without it, a different sub-px fraction each frame).
3. **A width change restyles nothing below the canvas.** No variable that changes with the width is set on the
   scroller. The canvas and its two day areas take their widths inline in px; the day boxes (date cells, columns, the
   header box, WebKit's snap marks) are placed in % of them (`--canvas-days`, fixed), and what is placed inside the
   header box and the body overlay in % of those (`--header-days`, `--canvas-days`). Only the header border's zone, a
   leaf, still reads `--col-w`. A resize frame lays the cards out at their new width (their container queries
   included) and restyles nothing else.

## Consequences

- Scrolling, resting, resizing and switching windows never move a bar to another lane; the same day looks the same
  whatever the way there. Spec M3a §6.4's "the header repacks at rest" is replaced (amended there).
- A resize narrows or widens the columns in place: the left day stays at the gutter's edge, no day ever moves back.
- Resize frames, measured (Chromium, production runtime, `Calendar.budget.browser.test.ts`): 10 cards and 6 bars a
  day, every frame ≤ 16.8 ms (was up to 133–267 ms); 40 cards a day, the resize callback 34 → 8 ms; the stress load
  (72 a day) is printed, ~33 ms a frame, its cards' own relayout.
- The ribbon's snippet contract changes: header content is placed in % of its box (`--header-days`), body overlay
  content in % of the canvas (`--canvas-days`); `--col-w` is no longer readable there. Tests read the column width from
  a day box's width (`.date`) or `geometry().colW`, and compare scroll positions within `EDGE_PX`.
- The Android and iOS clients port `layoutHeader` with the same window packing and lane memory; they need the same
  change (their own follow-up, test for test).
