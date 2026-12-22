# Web speed: zoom, opening, weight — design

- **Status:** built on `perf/web-app`, 2026-12-23. The owner asked for a much faster web app with nothing broken and left
  the decisions to the agent; what he may want to undo is marked **[agent]**.
- **Context:** [foundation design](2026-11-11-foundation-design.md) §12.1, [ADR 0091](../adr/0091-fast-tests.md)
  (`make perf`, counts of work), [calendar design](2026-11-14-m3a-calendar-view-design.md).

## 1. What was measured

The production build in Chromium on the GPU of a fanless M-series laptop, the main thread's processor time.

| | Before | Where the time went |
|---|---|---|
| zoom, 550 cards in the week, a frame | 39.5 ms | 23.5 ms restyling: every card's inside used `cqh`, so a new height restyled all of it |
| open, 300 tasks | 75 ms after the HTML | the HTML itself: 140–190 ms from the live site, on every open |
| open, 10 000 tasks | 385 ms | 240 ms waiting for IndexedDB to hand over 20 000 records one by one |
| open, the loaded week | 210 ms | the week laid out twice |
| the mascot's start | 55 ms in one block, soon after the first frame | 27 ms waiting for the graphics driver to compile shaders |
| the shell | 217 KB on the wire | compressed on the fly at a low level |

Typing, searching, scrolling and dropping a card are within a frame already (5, 10, 5 ms and one long frame of a drop) and
are left alone.

## 2. Decisions

1. **A card's inside is laid out in percent, not `cqh`.** The insets are the same function of the card's height; a percent is
   resolved by layout, `cqh` by style. The thresholds (`@container`) stay: they restyle only a card that crosses one.
2. **Records are read in packs.** `entities` stays the truth, with all its guards. Beside it the device keeps packs of the same
   records, written in the same transaction, and a start reads the packs. A pack that does not match the truth is ignored.
3. **The week is laid out once at the start.**
4. **The mascot compiles its shaders without blocking the page.**
5. **A release carries its files compressed once, at the highest level** (Brotli), beside the plain ones.
6. **The code touched is split by responsibility**; no behaviour changes with it.

## 3. What keeps it from breaking

- Every change has a test that fails without it; the look of a card at every height is compared with the old rules, in px.
- The counts of work (`web/perf/ceilings.json`) come down with the change, so the gain cannot leak away.
- `make perf` compares the branch with `main`; `make check-full` runs before the merge.
