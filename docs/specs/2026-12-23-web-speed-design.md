# Web speed: zoom, opening, weight — design

- **Status:** built on `perf/web-app`, 2026-12-23. The owner asked for a much faster web app with nothing broken and left
  the decisions to the agent; what he may want to undo is marked **[agent]**.
- **Context:** [foundation design](2026-11-11-foundation-design.md) §12.1, [ADR 0091](../adr/0091-fast-tests.md)
  (`make perf`, counts of work), [calendar design](2026-11-14-m3a-calendar-view-design.md).

## 1. What was measured

The production build in Chromium on the GPU of a fanless M-series laptop, the main thread's processor time.

| | Before | Where the time went | After |
|---|---|---|---|
| zoom, 550 cards in the week, a frame | 41 ms | 23 ms restyling: every card's inside used `cqh`, so a new height restyled all of it | 18 ms, less than 1 of it style |
| the sidebar's edge dragged, elements restyled a move | 12 280 | its width was a variable every element of the shell inherited | 12 |
| open, the loaded week | 210 ms after the HTML | the parts loaded ahead (the editor, the pickers) were parsed before the first frame | 170 ms |
| open, 10 000 tasks | 410 ms | 240 ms waiting for IndexedDB to hand over 20 000 records one by one | 375 ms |
| open, 300 tasks | 75–95 ms after the HTML | the HTML itself: 140–190 ms from the live site, on every open | 70 ms |
| the mascot's start | 58 ms in one block, soon after the first frame | waiting for the graphics driver to compile shaders | no block |
| the shell's script | 217 KB on the wire | compressed on the fly at a low level; the wire schema in base64 | 175 KB |

The openings are the time from the HTML to the first painted screen. `make perf` on the finished branch, processor time only:
zoom 38.8 → 17.8 ms a frame, the week's opening 274 → 246 ms, everything else the same (scroll, jump, drop, letter,
completion, search, 10 000 tasks).

Typing, searching, scrolling and dropping a card were within a frame already and are left alone. What is left of a zoom
frame is the browser's own layout and paint of 550 cards; the app's script is 0.3 ms of it.

## 2. Decisions

1. **A card's inside is laid out in percent, not `cqh`.** The insets are the same function of the card's height; a percent is
   resolved by layout, `cqh` by style. The thresholds (`@container`) stay: they restyle only a card that crosses one.
2. **The sidebar's width goes to the two panels that use it**, as a variable that is not inherited.
3. **What loads ahead waits for the first screen** (`App`'s `onscreen`): the idle time before it is the wait for the
   device's data, not a free moment.
4. **The mascot compiles its shaders beside the page** and draws, and is ready, when they are done (`mascot/compile.ts`).
5. **The build compresses the assets once, at the highest level** (Brotli, `web/scripts/precompress.mjs`), and writes the
   wire schema as text (`web/scripts/pack-descriptors.mjs`). Both Caddyfiles send the copies.
6. **Code touched is split by responsibility**: `Calendar.svelte` (1748 lines to 1090) gives up its toolbar, date cell, hour
   labels, corner and forecast; the gesture controller its types and pure functions. No behaviour changes with it.

### Considered and not done

- **Packs of IndexedDB records [agent].** The same 20 000 records in packs of 256 are read in 9 ms, not 240. It needs a new
  version of the device's database: a tab still open on the old release loses its offline copy, and a release rolled back
  could not open the new one. Only an account with thousands of tasks would feel it, so it waits for the owner's word.
- **The app from the service worker [agent].** It would take the wait for the HTML out of every open and open the app offline.
  ADR 0079 calls offline work a decision of its own; it is the largest gain left for an ordinary account.
- **`contain: strict` on cards**: 2.5 ms a frame, but the text of every card moved by parts of a pixel.
- **A smaller wire runtime or a lazy command registry**: the rest of the shell's weight. Either replaces a part every change
  goes through.

## 3. What keeps it from breaking

- Every change has a test that fails without it; the screen was compared with the old build pixel by pixel at ten zooms in
  both themes (the same but for up to one pixel of text on the shortest cards at two of them).
- The counts of work (`web/perf/ceilings.json`) come down with the change, so the gain cannot leak away. A zoom's restyling
  is invisible to them (the browser does it inside layout): `ui/container-units.test.ts` forbids the units instead.
- `make perf` compares the branch with `main`; `make check-full` runs before the merge.
