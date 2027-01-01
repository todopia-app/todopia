<script lang="ts" module>
  /** A range of epoch days, inclusive. */
  export interface DayRange {
    from: number;
    to: number;
  }

  /**
   * A client point in ribbon terms (`pointAt`): an epoch day and a fractional minute of the day. On a
   * collapsed night's strip `nightPiece` is the piece's index and `minute` the strip's proportional one.
   */
  export type RibbonPoint =
    /** Over the grid's visible area; `minute` clamped to 0–1440. */
    | { area: "grid"; day: number; minute: number; nightPiece?: number }
    /** Over the sticky rows (the date row and the header) right of the gutter. */
    | { area: "header"; day: number }
    /** Beyond the grid's visible area (over the gutter, the corner, or off the scroller): the nearest visible day and minute. */
    | { area: "outside"; day: number; minute: number; nightPiece?: number };
</script>

<script lang="ts">
  // The calendar's endless ribbon of days (spec M3a §6.2, approach A): ONE native scroller on both
  // axes, so the sticky date row, header and hour gutter move with the grid in the same compositor
  // scroll. The days sit on a finite canvas of 2R + 1 columns around `origin` (`model/ribbon`);
  // only the rendered window (the visible days ± one viewport) is in the DOM, each column at its
  // index in % of the canvas, whose width alone is px (so a width change restyles no card, ADR 0075).
  // A free scroll settles on a day edge (WebKit: CSS
  // snapping; Chromium, Firefox: a smooth scroll to the nearest edge at the rest, see `settle`); at
  // rest, a left day far from the origin moves the origin (re-anchoring) in one frame.
  // A calendar gesture holds it (`hold`: no settle, re-anchoring, `onrest` or zoom until the last
  // release) and asks it for geometry (`pointAt`, `geometry`) and edge scrolling (`autoScroll`).
  // It knows nothing about tasks: the snippets draw the content. The time axis' scale is the
  // registered, NON-inherited `--px-per-min`, written by the zoom (`zoom.svelte.ts`) on the grid
  // body alone: a zoom step restyles that one element (its height) and the rest is layout, since
  // everything inside the body places itself in % of the day (nothing re-renders).
  // With a collapsed night (`axis`, "Hide the night") the body is shorter by the hidden minutes plus
  // a fixed-height strip per piece (`model/time-axis`); every y of the ribbon's JS goes through it.
  import { flushSync, onMount, untrack, type Snippet } from "svelte";
  import {
    CANVAS_RADIUS,
    dayAtX,
    EDGE_PX,
    leftDayAt,
    renderWindow,
    reanchorShift,
    snapLeft,
    SLOT_END,
    SLOT_START,
    visibleRange,
    xOfDay,
    type Geometry,
  } from "../../model/ribbon";
  import {
    IDENTITY,
    isIdentity,
    minuteAt as axisMinuteAt,
    pieceOf,
    sameAxis,
    STRIP_PX,
    stripCount,
    visibleMin,
    yAt,
    type Piece,
    type TimeAxis,
  } from "../../model/time-axis";
  import { autoScrollSpeed, EDGE_REST_MS, edgeRest, type EdgeRest } from "../../widgets/drag";
  import { HAS_GESTURE_EVENT } from "./platform";
  import { anchoredScrollTop, attachZoom } from "./zoom.svelte";

  let {
    days,
    pxPerMin,
    headerPx,
    initialDay,
    initialMinute,
    dateCell,
    header,
    column,
    gutter,
    corner,
    underlay,
    bodyOverlay,
    headerOverlay,
    onwindow,
    onrest,
    onzoom,
    axis = IDENTITY,
    strongGrid = false,
    snap = true,
  }: {
    /** Days that fill the width (1, 7 or N). */
    days: number;
    /** The time axis' scale; a change zooms about the viewport's middle. */
    pxPerMin: number;
    /** The header's (all-day lane) height. */
    headerPx: number;
    /** The epoch day on the left edge at mount. */
    initialDay: number;
    /**
     * The minute put at a third of the grid's visible height when the ribbon is first shown
     * (mounted visible, or mounted hidden and then shown); the top of the day when absent.
     */
    initialMinute?: number;
    /** One day's cell in the sticky date row. */
    dateCell: Snippet<[number]>;
    /**
     * The sticky header's content for the rendered window, in a box starting at `range.from`'s
     * left edge and `--header-days` days wide: a bar of day `d` sits at
     * `left: calc((d - range.from) * 100% / var(--header-days))` (in % of the box, so a width change
     * restyles none of it, ADR 0075). The days on screen are `visibleDays()` (below).
     */
    header: Snippet<[DayRange]>;
    /**
     * One day's column of the grid, as tall as the day: place by minutes in % of it,
     * `top: calc(var(--start-min) / 1440 * 100%)`, `height: calc(var(--dur-min) / 1440 * 100%)`
     * (`--px-per-min` is not inherited, so it cannot be read here). The second argument is the axis
     * shown (`geometry().axis`, which lags the `axis` prop while held): with a collapsed night,
     * place by its `place()` (the `.night` contract on `axis`).
     */
    column: Snippet<[number, TimeAxis]>;
    /** The sticky hour gutter's content, as tall as the day: place labels in % of it (as columns), on the axis shown. */
    gutter: Snippet<[TimeAxis]>;
    /** The sticky corner's content beside the header (below the date row), as tall as the header. */
    corner?: Snippet;
    /**
     * One layer over the whole grid body, never windowed, above the columns (below the sticky rows
     * and gutter), as tall as the day; it takes no presses (`pointer-events: none`; content may opt
     * in). Place content like a card: in % of the day vertically, and by day as a column is,
     * `--day-index: calc(<day> - var(--first-day)); left: calc(var(--day-index) * 100% / var(--canvas-days))`
     * (`--first-day`, set on the layer, is the epoch day of canvas column 0; it follows a
     * re-anchoring; the layer spans the canvas' `--canvas-days` columns), or by `transform` in px from
     * `geometry()`. Its element is `[data-overlay="body"]`.
     */
    bodyOverlay?: Snippet<[TimeAxis]>;
    /**
     * Content under the columns, over the whole grid body (never windowed): painted before the
     * columns, so a day's cards are above it; it places itself (`position: absolute`, e.g. `inset: 0`)
     * and takes no presses. Given the axis shown (the hour lines of a collapsed night).
     */
    underlay?: Snippet<[TimeAxis]>;
    /**
     * One layer inside the header box of the rendered window (left edge = `range.from`, as
     * `header`), above its bars; it takes no presses (content may opt in). Its element is
     * `[data-overlay="header"]` (a gesture measures its group ghosts' boxes against the two layers).
     */
    headerOverlay?: Snippet<[DayRange]>;
    /** The rendered window changed (at most once per frame). */
    onwindow?: (range: DayRange) => void;
    /** The scroll came to rest (after any re-anchoring). */
    onrest?: () => void;
    /**
     * A zoom ended (300 ms after its last change, or at once when the ribbon unmounts within those
     * 300 ms): persist `pxPerMin`, and pass it back as the prop (a stale prop would undo the zoom).
     */
    onzoom?: (pxPerMin: number) => void;
    /**
     * The time axis (`model/time-axis`): the identity (the default) is the whole day; with a
     * collapsed night the body carries the class `night` and the inherited `--vis-min` / `--strips`
     * (set when the axis changes, never on zoom), and children place themselves by `place()` in %
     * of the body. A change re-anchors the vertical scroll (the first changed piece's top stays put
     * when it is at or below the grid's top, else what is at the grid's top); while held it waits
     * for the last release (a gesture keeps its axis: `geometry().axis`).
     */
    axis?: TimeAxis;
    /** The grid's hour lines and day separators drawn clearly (the synced `stronger_grid`); the quiet look when absent. */
    strongGrid?: boolean;
    /** A sideways scroll comes to rest on a whole day (the default); off, it stays where it stopped (`freeScroll`, per device). */
    snap?: boolean;
  } = $props();

  const R = CANVAS_RADIUS;
  // Snapping. WebKit: CSS `x mandatory` (Safari stops its momentum when a finger rests on the
  // trackpad). Chromium replaces the OS momentum with its own snap animation, which a touch does not
  // stop (owner's Chrome check): there (and in Firefox) the scroller has no CSS snap, the momentum
  // stays native, and `settle` glides to the nearest day edge once the scroll is at rest. With `snap` off neither.
  const CSS_SNAP = HAS_GESTURE_EVENT;
  // WebKit's snap areas: one static mark per canvas column, never the windowed columns. After a
  // layout Safari re-snaps to the snap area at its old index, so a window that adds or drops columns
  // on the left made it walk a column left every frame, down to the canvas edge. The marks never
  // change (re-anchoring moves `scrollLeft`, not them), so the index keeps its position.
  const MARKS = CSS_SNAP ? Array.from({ length: 2 * R + 1 }, (_, i) => i) : [];
  /** The gutter's width (room for "10 AM" or the "All day ⌄" toggle with padding on both sides; UX polish 2026-11-19, was 68 for "10:00 AM"; 84 for the 15 px type, owner 2026-11-20; 64 once the hours lost AM / PM and "All day" took the labels' 13 px, owner 2026-11-30). Fixed: the days share the rest (ADR 0075). */
  const GUTTER_PX = 64;
  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 4;
  /** A scroll is at rest this long after its last scroll event (and its `scrollend`, where there is one). */
  const IDLE_MS = 150;
  /** A caught fling (see `armIdle`) rests this long after its `scrollend`: longer than the gap between a swipe's scroll events. */
  const CATCH_MS = 50;
  /** A settle's glide: this long and 3 ms more a px, at most `GLIDE_MAX_MS`. */
  const GLIDE_MS = 380;
  const GLIDE_MAX_MS = 700;
  /** The longest a rest waits for a smooth jump that has not moved yet (see `jumpFrom`). */
  const JUMP_START_MS = 1000;

  let el = $state<HTMLDivElement>();
  /** The grid body (`.body`): the `--px-per-min` element; its `offsetTop` is minute 0's (the sticky rows above it). */
  let body = $state<HTMLDivElement>();
  /**
   * The axis shown and measured with (`geometry().axis`, `pointAt`, the floor, the zoom anchor): the
   * `axis` prop, except while held (`pendingAxis`, applied at the last release).
   */
  let shown = $state.raw<TimeAxis>(untrack(() => axis));
  const night = $derived(!isIdentity(shown));
  let origin = $state(untrack(() => initialDay));
  /**
   * The days area's width over `days`: a fraction of a px (ADR 0075; whole px put the remainder in the gutter, so a
   * width change slid every column a px at a time and back by up to a column's count of px). A day's edge is then a
   * fractional scroll position, which an engine stores on a device pixel, rounded or cut: `model/ribbon`'s `EDGE_PX`
   * takes it as on the edge.
   */
  let colW = $state(0);
  /**
   * The header's height while its border is dragged (M3b §5.6), px; the `headerPx` prop otherwise.
   * It is the only thing the drag changes: the variable moves the header and the grid in one frame.
   */
  let previewPx = $state<number>();
  const hdr = $derived(previewPx ?? headerPx);
  /** The sticky rows' height above the header (the date row and the bottom border), px, as of the last measure. */
  let rowsPx = 0;
  /**
   * The rendered window; extended by `pin` while a smooth jump runs to a day outside it, and held
   * to `grow` while it fills in after it was replaced rather than scrolled. At mount it is the
   * visible days alone: the buffers follow (see `grow`).
   */
  let win = $state.raw<DayRange>(untrack(() => ({ from: initialDay, to: initialDay + days - 1 })));
  let pin: DayRange | undefined;
  // The days on screen (partly visible ones included), as of the last rest or replaced window
  // (`visibleDays()`): the calendar's reading order (its one Tab stop, M4c) is over these days, so
  // nothing on a buffer day is in the Tab order (focusing it would scroll it into view, and the
  // snap or the settle would then land a period away). Not updated while scrolling (nor while
  // held): a column entering the window mid-scroll is updated at the rest.
  let visible = $state.raw<DayRange>(untrack(() => ({ from: initialDay, to: initialDay + days - 1 })));
  // A window replaced at once (mount, a re-measure, an instant jump) would render every one of its
  // days in one frame (~1500 cards at the spec's dense load: > 100 ms). Instead the visible days
  // render first and the window grows by a day on each side per frame until it is whole (`grow` is
  // the range it may cover so far; the visible days are always in it).
  let grow: DayRange | undefined = untrack(() => ({ from: initialDay, to: initialDay + days - 1 }));
  let growFrame = 0;
  // A hidden ribbon (`display: none`, the narrow shell's other pane) has no box: its scroll position
  // is lost and every width reads 0. The left day and the vertical scroll are therefore kept here
  // (every scroll frame, measure and jump) and put back when it is shown again; a ribbon mounted
  // hidden measures when it is first shown.
  let hidden = false;
  let lastLeft = untrack(() => initialDay);
  let lastTop = 0;
  /** The share of the left day scrolled past the edge, in free scroll (0 with `snap`): a new width keeps it. */
  let lastPart = 0;

  const geom = (): Geometry => ({ origin, colW, viewportW: colW * days, days });
  /** The days area of the canvas, px: its 2R + 1 columns. */
  const canvasW = $derived((2 * R + 1) * colW);
  const windowDays = $derived(Array.from({ length: win.to - win.from + 1 }, (_, i) => win.from + i));

  /** The live px/min; the variable is written directly on the grid body, never through a re-render. */
  let px = untrack(() => pxPerMin);
  const writePx = (v: number) => {
    px = v;
    body?.style.setProperty("--px-per-min", String(v));
  };

  /**
   * The smallest px/min now: the day fills the grid's visible height (no empty band below midnight;
   * a collapsed night's strips keep their px, so the visible minutes share the rest), and never
   * below `ZOOM_MIN`. Hidden or before mount: `ZOOM_MIN`.
   */
  const minPx = (): number =>
    untrack(() => {
      if (!el || !body || el.clientHeight === 0) return ZOOM_MIN;
      const box = el.clientHeight - body.offsetTop - stripCount(shown) * STRIP_PX;
      return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, box / visibleMin(shown)));
    });

  /**
   * Zooms in to `minPx()` when the box outgrew the day (a taller window, a smaller header, a stored
   * zoom from a smaller screen) and reports it through `onzoom`, so the prop and the stored value
   * follow (a stale prop would make the next zoom command a step from below the floor). Not while held.
   */
  function fitToHeight() {
    if (holds > 0) return;
    const min = minPx();
    if (px >= min) return;
    zoomTo(min);
    onzoom?.(min);
  }

  /** Recomputes the window for `scrollLeft` (the pinned target, the growth so far), notifying on a change. */
  function setWindow(scrollLeft: number) {
    let w = renderWindow(geom(), scrollLeft);
    if (grow) {
      const v = visibleRange(geom(), scrollLeft);
      w = { from: Math.max(w.from, Math.min(grow.from, v.from)), to: Math.min(w.to, Math.max(grow.to, v.to)) };
    }
    const next = pin ? { from: Math.min(w.from, pin.from), to: Math.max(w.to, pin.to) } : w;
    if (next.from === win.from && next.to === win.to) return;
    win = next;
    onwindow?.(next);
  }

  /**
   * Renders the visible days at `scrollLeft` now (with the rendered days next to them that stay in
   * the window), and the rest of the window over the next frames.
   */
  function replaceWindow(scrollLeft: number) {
    const v = visibleRange(geom(), scrollLeft);
    const whole = renderWindow(geom(), scrollLeft);
    const keep = { from: Math.max(win.from, whole.from), to: Math.min(win.to, whole.to) };
    const touches = keep.from <= keep.to && keep.from <= v.to + 1 && keep.to >= v.from - 1;
    grow = touches ? { from: Math.min(v.from, keep.from), to: Math.max(v.to, keep.to) } : v;
    markVisible(scrollLeft);
    setWindow(scrollLeft);
    if (!growFrame) growFrame = requestAnimationFrame(growStep);
  }

  function markVisible(scrollLeft: number) {
    const v = visibleRange(geom(), scrollLeft);
    if (v.from !== visible.from || v.to !== visible.to) visible = v;
  }

  function growStep() {
    growFrame = 0;
    if (!grow || !el || !colW) return;
    grow = { from: grow.from - 1, to: grow.to + 1 };
    const whole = renderWindow(geom(), el.scrollLeft);
    if (grow.from <= whole.from && grow.to >= whole.to) grow = undefined;
    setWindow(el.scrollLeft);
    if (grow) growFrame = requestAnimationFrame(growStep);
  }

  /** Moves the origin by `k` days and `scrollLeft` by −k columns in one frame: nothing moves. */
  function reanchor(k: number) {
    if (!el || k === 0) return;
    const left = el.scrollLeft - k * colW;
    origin += k;
    setWindow(left);
    flushSync();
    el.scrollLeft = left;
  }

  /**
   * No box: hidden (the ResizeObserver says so a frame late, after the scroll event that hiding
   * itself fires with `scrollLeft` reset to 0), so nothing may read the scroll position.
   */
  const boxless = () => hidden || !el || el.clientWidth === 0;

  // The window, at most once per frame.
  let frame = 0;
  const update = () => {
    frame = 0;
    if (!el || !colW || boxless()) return;
    setWindow(el.scrollLeft);
    lastLeft = leftDayAt(geom(), el.scrollLeft);
    lastPart = snap ? 0 : (el.scrollLeft - xOfDay(geom(), lastLeft)) / colW;
    lastTop = el.scrollTop;
  };

  // Rest: IDLE_MS without a scroll event, after a `scrollend` where there is one (it waits for
  // a held finger and for momentum). The delay also lets a scroll that follows at once (a smooth
  // jump retargeted mid-flight, which ends the first one) cancel the rest, so re-anchoring never
  // runs between two scrolls. Never while a finger is down (iOS can hold a scroll without events):
  // a rest that came then is deferred, and the last finger's lift re-arms the timer.
  const hasScrollEnd = typeof window !== "undefined" && "onscrollend" in window;
  let idle: ReturnType<typeof setTimeout> | undefined;
  // A smooth jump asked for and not moved yet: its `scrollLeft` then, and when. A loaded machine can start the
  // scroll late (WebKit under make check: 40 ms after a rest the last scroll armed fell due; a `scrollend` of that
  // last scroll can even come after the jump was asked). A rest before the jump moves belongs to the last scroll: it
  // would unpin the path and end the run of jumps, so the next `→` would start from the old left day. It waits for
  // the jump instead, at most JUMP_START_MS (a jump that never moves: hidden, or stopped before it began).
  let jumpFrom: number | undefined;
  let jumpAt = 0;
  let fingers = 0;
  /** A rest came while a finger was down: the lift runs it. */
  let deferred = false;
  /** `scrollLeft` and origin at the last rest: a rest that changed neither (a vertical scroll) is skipped. */
  let rested: string | undefined;
  // A fling caught by fingers resting on the trackpad (no CSS snap: Chromium, Firefox): its
  // `scrollend` comes at the touch, right after a momentum wheel that is still fast, and the lift
  // sends no event at all (owner's probe, Chrome on macOS, 2026-11-21: `scrollend` 2–16 ms after a
  // wheel of > 40 px; a momentum that runs out ends at 1–2 px; a slow scroll held still gets its
  // `scrollend` only at the lift). A rest armed within 50 ms of a wheel of ≥ 6 px (a momentum
  // still moving) is such a touch: it runs after CATCH_MS rather than IDLE_MS, and its settle goes
  // on to the next day edge in the fling's direction, so the fling glides on in one motion instead
  // of stopping and then moving under the fingers (owner, 2026-11-21: a 0.7 s wait for the lift
  // felt slow). The same touch starts every swipe of a long fast scroll (owner, 2026-11-21: the
  // ribbon jerked as if it lagged), so the settle never goes back (the nearest edge pulled the grid
  // back before each swipe); it waits CATCH_MS, so a swipe that goes on cancels it with its scroll
  // events (at 0 ms, the `scrollend` Chromium sends in the middle of a swipe that meets a settle
  // started another one); and a wheel stops a running settle (`glide`).
  /** When the last wheel was such a fast one (noted in `onMount`), else 0. */
  let fastAt = 0;
  /** That wheel's direction (±1, by `deltaX`). */
  let fastDir = 0;
  /** The armed rest is a caught fling's: its direction (±1), else 0 (the nearest edge). */
  let catchDir = 0;
  /** A settle's glide is running: its next frame, else 0. A wheel, a touch and a jump stop it. */
  let glide = 0;
  /** A rest came during the glide. */
  let missed = false;
  const stopGlide = () => {
    cancelAnimationFrame(glide);
    glide = 0;
  };
  /**
   * A wheel stopped a settle: until the next wheel or rest, scroll events arm the rest rather than
   * cancel it (the glide's last step may still send its scroll event).
   */
  let stopped = false;
  const armIdle = () => {
    clearTimeout(idle);
    catchDir = performance.now() - fastAt > 50 ? 0 : fastDir;
    idle = setTimeout(rest, catchDir ? CATCH_MS : IDLE_MS);
  };

  function onscroll() {
    if (el?.scrollLeft !== jumpFrom) jumpFrom = undefined;
    if (!frame) frame = requestAnimationFrame(update);
    if (hasScrollEnd && !stopped) clearTimeout(idle);
    else armIdle();
  }

  /**
   * Without CSS snapping (Chromium, Firefox): a rest off a day edge glides to the nearest one (a caught
   * fling's: the next one in its direction, see `armIdle`) and does nothing else; the rest armed at its
   * end, on the edge, does the rest's work. The glide is ours, not a smooth `scrollTo`: that one starts at
   * full speed, so the days jerked to the edge (owner 2026-12-22); it leaves and arrives slowly. Anything else that moves the ribbon meanwhile takes over. Within
   * `EDGE_PX` of the edge counts as on it (a fractional edge, as near as an engine that rounds scroll
   * offsets to device pixels or whole px can reach). With `snap` off nothing settles. `held` is WebKit's, whose
   * CSS snap is off meanwhile: there only a held ribbon settles here (`autoScroll`).
   */
  function settle(): boolean {
    if (CSS_SNAP !== held || !snap || !el) return false;
    const node = el;
    const from = node.scrollLeft;
    let to = snapLeft(geom(), from);
    if (Math.abs(to - from) <= EDGE_PX) return false;
    if ((to - from) * catchDir < 0) to += catchDir * colW;
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(GLIDE_MAX_MS, GLIDE_MS + 3 * Math.abs(to - from));
    const start = performance.now();
    let last = from;
    missed = false;
    const step = () => {
      glide = 0;
      // Moved by something else, whose own end arms the rest, or did while this frame was late.
      if (Math.abs(node.scrollLeft - last) > EDGE_PX) return void (missed && armIdle());
      const k = ms === 0 ? 1 : Math.min(1, (performance.now() - start) / ms);
      node.scrollLeft = from + (to - from) * k * k * k * (k * (6 * k - 15) + 10);
      last = node.scrollLeft;
      if (k < 1) glide = requestAnimationFrame(step);
      else armIdle();
    };
    glide = requestAnimationFrame(step);
    return true;
  }

  // Held by a calendar gesture (`hold`): a rest does nothing (no settle, re-anchoring or `onrest`;
  // the window still follows the scroll in `update`, so an auto-scroll renders what it reveals),
  // and the zoom is suspended. In WebKit the CSS snap is off meanwhile (`held`; or every
  // auto-scroll step would snap at once; restored at the release, where WebKit snaps on an edge as
  // after a gesture). The last release runs one rest.
  let holds = 0;
  let held = $state(false);
  /** A `pxPerMin` prop change that came while held: applied at the last release. */
  let pendingPx: number | undefined;
  /** An `axis` prop change that came while held: applied (and anchored) at the last release. */
  let pendingAxis: TimeAxis | undefined;

  function rest() {
    stopped = false;
    if (fingers === 0) upright = false;
    // Hidden, `scrollLeft` reads 0: a rest then would re-anchor by −R. The show re-measures and its
    // scroll re-arms the rest.
    if (!el || !colW || boxless() || holds > 0) return;
    if (glide) {
      missed = true;
      return;
    }
    if (fingers > 0) {
      deferred = true;
      return;
    }
    deferred = false;
    if (el.scrollLeft === jumpFrom && performance.now() - jumpAt < JUMP_START_MS) return armIdle();
    jumpFrom = undefined;
    if (frame) {
      cancelAnimationFrame(frame);
      update();
    }
    if (settle()) return;
    pin = undefined;
    reanchor(reanchorShift(geom(), el.scrollLeft));
    setWindow(el.scrollLeft);
    markVisible(el.scrollLeft);
    const key = `${origin}:${el.scrollLeft}:${colW}`;
    if (key === rested) return;
    rested = key;
    onrest?.();
  }

  /**
   * A finger that moves up or down (WebKit): its snap is off until the rest. On an iPhone every vertical flick ended a day
   * to the left (Safari, iOS 27.2, 2026-12-23): the sideways snap ran for it too, and took the day before.
   */
  let upright = $state(false);
  let touchAt: { x: number; y: number } | undefined;
  const ontouchmove = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!touchAt || !t || e.touches.length > 1) return;
    const dx = Math.abs(t.clientX - touchAt.x);
    const dy = Math.abs(t.clientY - touchAt.y);
    if (dx + dy < 3) return;
    touchAt = undefined;
    if (dy > dx) flushSync(() => (upright = true));
  };
  const ontouchstart = (e: TouchEvent) => {
    fingers = e.touches.length;
    if (CSS_SNAP && snap && fingers === 1) {
      touchAt = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
      upright = false;
    }
    clearTimeout(idle);
    // A finger stops the glide; its lift runs the rest, unless it scrolled.
    if (glide) deferred = true;
    stopGlide();
  };
  const ontouchend = (e: TouchEvent) => {
    fingers = e.touches.length;
    if (fingers === 0 && (deferred || !hasScrollEnd)) armIdle();
  };

  /**
   * The scroller's layout width, px: a fraction of a px where the layout gives one (`clientWidth` rounds), and not
   * scaled by a transform (a bounding rect is).
   */
  const widthOf = (node: HTMLElement): number => parseFloat(getComputedStyle(node).width) || node.clientWidth;
  /** The width the columns were last sized to. */
  let measuredW = 0;

  /**
   * Sizes the columns to the scroller's width, keeping `day` on the left edge: the gutter is fixed and the days share
   * the rest (ADR 0075), so a width change narrows or widens every column a little and moves no day sideways. The
   * column is a hair off the exact share (at most 1 / (2 · index · dpr) px: under a fiftieth of a px over a week) so
   * that `day`'s edge, `index` columns into the canvas, is on a device pixel: an engine stores `scrollLeft` on one, and
   * a fractional edge would put the left day up to a device pixel off the gutter, a different fraction at each width
   * (a shimmer while the width changes). A `day` farther than R/2 from the origin (a re-measure mid-scroll, before the
   * rest re-anchors) becomes the origin first, so the index is never under R/2. `part`: the share of `day` scrolled past
   * the edge (free scroll), kept.
   */
  function measure(day: number, part = 0) {
    if (!el) return;
    stopGlide();
    measuredW = widthOf(el);
    if (Math.abs(day - origin) > R / 2) origin = day;
    const index = day - origin + R;
    const dpr = devicePixelRatio || 1;
    colW = Math.max(1, Math.round(((measuredW - GUTTER_PX) / days) * index * dpr) / (index * dpr));
    measuredDays = days;
    rested = undefined;
    lastLeft = day;
    const x = xOfDay(geom(), day) + part * colW;
    replaceWindow(x);
    flushSync();
    el.scrollLeft = x;
    rowsPx = (body?.offsetTop ?? hdr) - hdr;
  }

  /**
   * The first vertical position: `initialMinute` at a third of the grid's visible height (inside a
   * collapsed night: the strip's top there).
   */
  function firstTop() {
    if (!el || !body || initialMinute === undefined) return;
    const piece = pieceOf(shown, initialMinute);
    const at = piece === null ? initialMinute : shown.pieces[piece]!.from;
    const top = Math.max(0, yAt(shown, at, px) - (el.clientHeight - body.offsetTop) / 3);
    el.scrollTop = top;
    lastTop = el.scrollTop;
  }

  /** The days on screen as of the last rest or replaced window (reactive; partly visible ones included). */
  export function visibleDays(): DayRange {
    return visible;
  }

  // Waiting for a box (`afterMeasure`): run after the re-measure that showing the ribbon brings.
  let measured: (() => void)[] = [];
  /**
   * Runs `fn` now when the ribbon has its box and is measured; while hidden or not yet measured
   * (shown in this same turn: the ResizeObserver says so a frame later), right after that
   * re-measure, its left day and vertical scroll already put back (M4c: the keyboard draft on a
   * narrow pane just shown focuses at once and scrolls only then).
   */
  export function afterMeasure(fn: () => void): void {
    if (el && colW && !hidden) fn();
    else measured.push(fn);
  }

  /** The left visible day. */
  export function leftDay(): number {
    if (!el || !colW || hidden) return lastLeft;
    return leftDayAt(geom(), el.scrollLeft);
  }

  /**
   * Puts `day` on the left edge. A smooth jump animates (the target's columns are rendered
   * first, so WebKit's snapping lands on it); a far one, or a jump with `smooth` false, is instant.
   */
  export function scrollToDay(day: number, smooth: boolean) {
    if (!el || !colW) return;
    if (hidden) {
      lastLeft = day; // shown there
      return;
    }
    stopGlide();
    const far = Math.abs(day - leftDay()) > 4 * days;
    if (!smooth || far) {
      if (Math.abs(day - origin) > R / 2) {
        origin = day;
        rested = undefined;
      }
      pin = undefined;
      const x = xOfDay(geom(), day);
      replaceWindow(x);
      flushSync();
      const before = el.scrollLeft;
      el.scrollTo({ left: x, behavior: "instant" });
      // Moving the origin onto the day can leave `scrollLeft` where it was (the canvas' middle):
      // no scroll event comes, so the day is remembered and the rest (and `onrest`) armed here. Without the day, the next
      // width (the panel hidden, the side menu unfolded) brought the calendar back to where it had been.
      if (el.scrollLeft === before) {
        lastLeft = day;
        lastPart = 0;
        armIdle();
      }
      return;
    }
    // Keep the whole path on the canvas: re-anchor on the current left day first (invisible).
    if (Math.abs(day - origin) > R - 2 * days) reanchor(leftDay() - origin);
    const x = xOfDay(geom(), day);
    pin = visibleRange(geom(), x);
    setWindow(el.scrollLeft);
    flushSync();
    jumpFrom = el.scrollLeft;
    jumpAt = performance.now();
    el.scrollTo({ left: x, behavior: "smooth" });
  }

  /** The scroller (for the vertical position and gestures of the calendar). */
  /** A gesture holds the ribbon (`hold`): an `axis` prop change waits for the last release. */
  export function isHeld(): boolean {
    return holds > 0;
  }

  export function scroller(): HTMLElement | undefined {
    return el;
  }

  /**
   * Holds the ribbon for a gesture until the returned release (holds nest; a release is
   * idempotent): see `holds`. Releasing the last one restores the snap, applies a `pxPerMin` prop
   * change that came while held, and runs one rest, which settles on the nearest day edge where
   * there is no CSS snap, re-anchors and calls `onrest`. Jumps and re-measures are not held off
   * (see `geometry`).
   */
  export function hold(): () => void {
    stopGlide(); // the release's rest settles
    if (holds++ === 0 && CSS_SNAP) {
      held = true;
      flushSync(); // the snap is off before the first auto-scroll step
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--holds > 0) return;
      if (CSS_SNAP) {
        held = false;
        flushSync();
      }
      side = undefined; // the release's rest settles
      if (pendingAxis !== undefined) {
        const next = pendingAxis;
        pendingAxis = undefined;
        setAxis(next);
      }
      if (pendingPx !== undefined) {
        zoomTo(pendingPx);
        pendingPx = undefined;
      }
      fitToHeight();
      armIdle();
    };
  }

  /**
   * Shows `axis` now, even while held (spec 2026-11-30 §5: a gesture's hold to open, so the gesture goes on on it; and
   * the collapse when that gesture has ended), the minute `anchor` keeping its place on screen (absent: the anchoring
   * of an `axis` prop change). The `axis` prop follows (the open state the caller sets): an equal prop change is no
   * change, and one waiting for the release still applies then.
   */
  export function showAxis(axis: TimeAxis, anchor?: number): void {
    setAxis(axis, anchor);
  }

  /**
   * The grid's geometry for a gesture's ghost. While held nothing zooms, no rest settles or
   * re-anchors and the axis stays the one the hold started with, but a programmatic jump
   * (`scrollToDay`) or a re-measure (a `days` change, a resize) may still change `origin` or `colW`:
   * re-read it (and use `pointAt`) every frame, never cache it across frames. `axis` is the axis
   * shown: a minute's y is `yAt(axis, minute, pxPerMin)`.
   */
  export function geometry(): { origin: number; colW: number; pxPerMin: number; gutterW: number; headerPx: number; axis: TimeAxis } {
    return { origin, colW, pxPerMin: px, gutterW: GUTTER_PX, headerPx: hdr, axis: shown };
  }

  /**
   * Shows the header at `px` (a drag of its border) until it is called again with `undefined`;
   * `pointAt`, `autoScroll` and `geometry` follow it. No re-render of anything but the variable.
   */
  export function previewHeader(px: number | undefined): void {
    previewPx = px;
  }

  /**
   * The client point in ribbon terms, from the ribbon's own state (never from the DOM's
   * `--px-per-min`), through the axis shown (on a collapsed strip: `nightPiece`). Hidden or never
   * measured: `outside` at the kept left day.
   */
  export function pointAt(clientX: number, clientY: number): RibbonPoint {
    if (!el || !colW || boxless()) return { area: "outside", day: lastLeft, minute: 0 };
    const box = el.getBoundingClientRect();
    const x = clientX - box.left - el.clientLeft;
    const y = clientY - box.top - el.clientTop;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const top = rowsPx + hdr; // the grid's top edge, below the sticky rows
    // A point's day, on screen: a scroll offset stored a hair short of a day's edge shows a sliver of the day before
    // (`EDGE_PX`), which is no day of the grid.
    const shownDays = visibleRange(geom(), el.scrollLeft);
    const dayAt = (vx: number) => Math.min(shownDays.to, Math.max(shownDays.from, dayAtX(geom(), el!.scrollLeft + vx - GUTTER_PX)));
    const at = (area: "grid" | "outside", vx: number, vy: number): RibbonPoint => {
      const by = el!.scrollTop + vy - top;
      if (isIdentity(shown)) return { area, day: dayAt(vx), minute: Math.min(1440, Math.max(0, by / px)) };
      const hit = axisMinuteAt(shown, by, px);
      if (hit.piece === undefined) return { area, day: dayAt(vx), minute: hit.minute };
      return { area, day: dayAt(vx), minute: hit.minute, nightPiece: hit.piece };
    };
    const inX = x >= GUTTER_PX && x < w;
    if (inX && y >= top && y < h) return at("grid", x, y);
    if (inX && y >= 0 && y < top) return { area: "header", day: dayAt(x) };
    const cx = Math.min(Math.max(x, GUTTER_PX), w - 1);
    const cy = Math.min(Math.max(y, top), h);
    return at("outside", cx, cy);
  }

  // `autoScroll`'s sub-pixel remainder per axis: the scroll lands on whole (device) px, so a slow
  // pull would otherwise never move.
  const carry = { scrollLeft: 0, scrollTop: 0 };
  /** The pointer in the left or right strip (`autoScroll`), while it is there. */
  let side: EdgeRest | undefined;

  /**
   * One frame's edge scroll for a pointer at the client point (call it once per frame while held):
   * within `AUTO_SCROLL_ZONE` of the grid's visible left (right of the gutter) or right edge it
   * scrolls horizontally, of its top (below the sticky rows) or bottom edge vertically, each axis
   * at `widgets/drag`'s `autoScrollSpeed` (the full speed beyond an edge). Horizontally only once the pointer has rested
   * in the strip (`edgeRest`): a task on its way in from the sidebar crosses it, and the days slid under it (owner
   * 2026-12-24). Above the grid's top (the
   * sticky rows, where the header is a destination, and beyond) no vertical scroll; beyond the ribbon's
   * left or right edge (the sidebar is there: calendar-to-sidebar spec) no horizontal scroll, the gutter
   * and the scrollbar counting as the ribbon. When the pointer leaves a side strip the days it scrolled glide onto the
   * nearest day edge, still held: they never stand between two columns for the rest of the drag. No point (the pointer is
   * over another drop zone): in no strip.
   */
  export function autoScroll(clientX = NaN, clientY = NaN): void {
    if (!el || !colW || boxless()) return;
    const box = el.getBoundingClientRect();
    const left = box.left + el.clientLeft;
    const top = box.top + el.clientTop;
    const gridTop = top + rowsPx + hdr;
    const overX = clientX >= box.left && clientX < box.right;
    let vx = overX ? autoScrollSpeed(clientX, left + GUTTER_PX, left + el.clientWidth) : 0;
    if (vx) {
      const now = performance.now();
      side = edgeRest(side, clientX, clientY, now);
      if (now - side.at < EDGE_REST_MS) vx = 0;
    } else if (side) {
      side = undefined;
      settle();
    }
    const vy = clientY >= gridTop ? autoScrollSpeed(clientY, gridTop, top + el.clientHeight) : 0;
    const node = el;
    const step = (v: number, key: keyof typeof carry) => {
      if (!v) return;
      const want = node[key] + v + carry[key];
      node[key] = want;
      // Less than a px: clamped at the canvas' edge, no remainder piles up.
      carry[key] = (want - node[key]) % 1;
    };
    step(vx, "scrollLeft");
    step(vy, "scrollTop");
  }

  onMount(() => {
    const node = el!;
    writePx(px);
    if (node.clientWidth > 0) {
      measure(origin);
      fitToHeight();
      firstTop();
    } else {
      hidden = true;
    }
    onwindow?.(win);
    const ro = new ResizeObserver(() => {
      if (node.clientWidth === 0) {
        hidden = true;
        clearTimeout(idle);
        return;
      }
      if (!colW) {
        hidden = false;
        measure(lastLeft);
        fitToHeight();
        firstTop();
      } else if (hidden) {
        hidden = false;
        measure(lastLeft, lastPart);
        node.scrollTop = lastTop;
        fitToHeight();
      } else {
        if (widthOf(node) !== measuredW) {
          // In the middle of a smooth jump the new columns end it: on its day, never on the one it was passing (`→` while
          // the side menu unfolds did nothing).
          const day = pin?.from;
          pin = undefined;
          measure(day ?? lastLeft, day === undefined ? lastPart : 0);
        }
        fitToHeight();
      }
      const waiting = measured;
      measured = [];
      for (const fn of waiting) fn();
    });
    ro.observe(node);
    const detach = attachZoom(node, {
      get: () => px,
      set: writePx,
      min: minPx,
      max: ZOOM_MAX,
      onEnd: (v) => onzoom?.(v),
      axisTop: () => body?.offsetTop ?? 0,
      enabled: () => holds === 0,
      axis: () => shown,
    });
    if (hasScrollEnd) node.addEventListener("scrollend", armIdle);
    // The caught fling's wheel (see `armIdle`), after a `scrollend` only (without one every scroll
    // event arms the rest); not in WebKit: its CSS snap needs none, and a wheel listener there may
    // send the trackpad's scrolls through the main thread (see the zoom). Not passive and never
    // removed, for the shell budget: the zoom's wheel listener on this node blocks scrolling anyway
    // in these engines, and the node goes with the component. A wheel during a settle stops it
    // where it is, so the wheel's own scroll applies, and arms the rest itself
    // (`stopped`): a wheel that scrolls nothing would leave the ribbon off the edge; a swipe's next
    // wheel ends `stopped`, so its scroll events cancel the rest and its `scrollend` arms it again.
    if (hasScrollEnd && !CSS_SNAP)
      node.addEventListener("wheel", (e) => {
        fastAt = Math.abs(e.deltaX) >= 6 ? performance.now() : 0;
        fastDir = Math.sign(e.deltaX);
        stopped = glide !== 0;
        if (!stopped) return;
        stopGlide();
        armIdle();
      });
    node.addEventListener("touchstart", ontouchstart, { passive: true });
    if (CSS_SNAP) node.addEventListener("touchmove", ontouchmove, { passive: true });
    node.addEventListener("touchend", ontouchend, { passive: true });
    node.addEventListener("touchcancel", ontouchend, { passive: true });
    return () => {
      measured = [];
      ro.disconnect();
      detach();
      node.removeEventListener("scrollend", armIdle);
      node.removeEventListener("touchstart", ontouchstart);
      node.removeEventListener("touchmove", ontouchmove);
      node.removeEventListener("touchend", ontouchend);
      node.removeEventListener("touchcancel", ontouchend);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(growFrame);
      stopGlide();
      clearTimeout(idle);
    };
  });

  // `snap` turned on: a ribbon left between two days goes to the edge (at the mount, one rest with its first scroll's).
  $effect(() => {
    if (snap) untrack(armIdle);
  });

  // A view change keeps the left day.
  let measuredDays = untrack(() => days);
  $effect(() => {
    const d = days;
    untrack(() => {
      // Hidden: measured when shown.
      if (d === measuredDays || !colW || hidden) return;
      measure(leftDay());
    });
  });

  /** Zooms to `want` about the viewport's middle (a zoom from outside: the `pxPerMin` prop). */
  function zoomTo(want: number) {
    if (!el || !body || want === px) return;
    const offsetY = (el.clientHeight + body.offsetTop) / 2;
    const top = anchoredScrollTop(el.scrollTop, offsetY, body.offsetTop, px, want, shown);
    writePx(want);
    el.scrollTop = top;
  }

  // A zoom from outside (a command, e.g. ⌘K's zoom in mid-gesture): while held it waits for the
  // last release (`pendingPx`), so nothing zooms during a gesture (ruling R6).
  // Below the floor (`minPx`: the day fills the grid) the floor is applied and reported back.
  $effect(() => {
    const asked = pxPerMin;
    untrack(() => {
      const want = Math.min(ZOOM_MAX, Math.max(minPx(), asked));
      if (holds > 0) pendingPx = want;
      else zoomTo(want);
      if (holds === 0 && want !== asked && el && el.clientHeight > 0) onzoom?.(want);
    });
  });

  /**
   * The minute where the layouts of two axes first differ (the earliest piece collapsed in one and
   * not, or not alike, in the other), or null when they lay the day out alike (an open night and the
   * identity, say).
   */
  function firstChange(a: TimeAxis, b: TimeAxis): number | null {
    const pa = isIdentity(a) ? [] : a.pieces;
    const pb = isIdentity(b) ? [] : b.pieces;
    let first: number | null = null;
    const note = (p: Piece, other: readonly Piece[]) => {
      if (other.some((q) => q.from === p.from && q.to === p.to)) return;
      if (first === null || p.from < first) first = p.from;
    };
    for (const p of pa) note(p, pb);
    for (const p of pb) note(p, pa);
    return first;
  }

  /**
   * Shows `next` (spec 2026-11-30 §2, anchoring): the first changed piece's top stays at the same
   * place on screen when it is at or below the grid's top; else the minute at the grid's top stays
   * (when it is hidden in either axis, on the old strip or in an open night about to collapse: the
   * piece's end, the first minute visible in both). The floor follows the axis (a collapsed night
   * raises it; reported through `onzoom`). Hidden, the kept vertical position is moved instead, and
   * shown again there. `anchor`: that minute keeps its place instead (`showAxis`).
   */
  function setAxis(next: TimeAxis, anchor?: number) {
    const anchorAfter = shownAxis(next, anchor);
    if (!anchorAfter) return;
    flushSync(); // the body's new height, so the scroll below is not clamped to the old one
    anchorAfter();
  }

  /**
   * `setAxis` in two steps: shows `next` now, measured on the layout still in the DOM (the old axis), and returns the
   * anchoring to run once the DOM has the new axis (`undefined`: nothing to anchor).
   */
  function shownAxis(next: TimeAxis, anchor?: number): (() => void) | undefined {
    const prev = shown;
    // An equal axis (the open state following a `showAxis`, a new object of the same pieces) is no change: the snippets
    // keep the object they have, so nothing is placed again.
    if (sameAxis(prev, next)) return undefined;
    shown = next;
    const change = firstChange(prev, next);
    if (change === null || !el || !body) return undefined;
    const live = !boxless() && colW > 0;
    const top = live ? el.scrollTop : lastTop;
    let m = anchor ?? change;
    if (anchor === undefined && yAt(prev, change, px) < top) {
      // A minute hidden in either axis (on the old strip, or in the open night about to collapse) is
      // not what the user looks at: the piece's end, the first minute visible in both, stays.
      const hit = axisMinuteAt(prev, top, px);
      const inNext = hit.piece === undefined ? pieceOf(next, hit.minute) : null;
      m = hit.piece !== undefined ? prev.pieces[hit.piece]!.to : inNext !== null ? next.pieces[inNext]!.to : hit.minute;
    }
    const offset = yAt(prev, m, px) - top;
    return () => {
      if (!el) return;
      if (live) {
        const min = minPx();
        if (px < min) {
          writePx(min);
          onzoom?.(min);
        }
      }
      const want = Math.max(0, yAt(next, m, px) - offset);
      if (!live) {
        lastTop = want;
        return;
      }
      el.scrollTop = want;
      lastTop = el.scrollTop;
    };
  }

  /** The anchoring of an `axis` prop change, run once the DOM shows it (the effect after the one that showed it). */
  let anchorShown: (() => void) | undefined;
  // The axis prop: shown now, or at the last release while held (a gesture keeps its axis). A pre effect, so the axis
  // is shown in the same flush as the change that asked for it, before the columns render: the cards are placed once,
  // on the new axis (the store's first fill with the night hidden mounts no card that the night then removes).
  $effect.pre(() => {
    const next = axis;
    untrack(() => {
      if (holds > 0) pendingAxis = next;
      else anchorShown = shownAxis(next);
    });
  });
  // Its anchoring, after the DOM update of that flush (the body's new height, so the scroll is not clamped to the old
  // one) and before the frame is painted.
  $effect(() => {
    void shown;
    untrack(() => {
      const run = anchorShown;
      anchorShown = undefined;
      run?.();
    });
  });

  // A header that shrinks (collapsed, fewer lanes) makes the grid taller: keep the day filling it.
  $effect(() => {
    void headerPx;
    untrack(fitToHeight);
  });
</script>

<div
  bind:this={el}
  class="ribbon"
  data-grid={strongGrid ? "strong" : undefined}
  tabindex="-1"
  class:snapping={CSS_SNAP && snap}
  class:held={held || upright}
  style:--gutter-w="{GUTTER_PX}px"
  style:--days={days}
  style:--header-h="{hdr}px"
  style:--slot-start="{SLOT_START}px"
  style:--slot-end="{SLOT_END}px"
  {onscroll}
>
  <div class="canvas" style:--canvas-days={2 * R + 1} style:width="{GUTTER_PX + canvasW}px">
    <div class="top">
      <div class="border-zone" class:resizing={previewPx !== undefined} data-header-border style:--col-w="{colW}px"></div>
      <div class="corner">
        <div class="border-grip" data-header-border></div>
        {#if corner}<div class="corner-header">{@render corner()}</div>{/if}
      </div>
      <div class="days" style:width="{canvasW}px">
        {#each windowDays as day (day)}
          <div class="date" data-day={day} style:--day-index={day - origin + R}>
            {@render dateCell(day)}
          </div>
        {/each}
        <div class="header" style:--day-index={win.from - origin + R} style:--header-days={win.to - win.from + 1}>
          {@render header(win)}
          {#if headerOverlay}<div class="overlay" data-overlay="header">{@render headerOverlay(win)}</div>{/if}
        </div>
      </div>
    </div>
    <div
      class="body"
      class:night
      bind:this={body}
      style:--vis-min={night ? visibleMin(shown) : undefined}
      style:--strips={night ? stripCount(shown) : undefined}
    >
      <div class="gutter">{@render gutter(shown)}</div>
      <div class="days grid" style:width="{canvasW}px">
        {#if underlay}{@render underlay(shown)}{/if}
        {#each MARKS as i (i)}
          <div class="snap" style:--day-index={i}></div>
        {/each}
        {#each windowDays as day (day)}
          <div class="column" data-day={day} style:--day-index={day - origin + R}>
            {@render column(day, shown)}
          </div>
        {/each}
        {#if bodyOverlay}<div class="overlay" data-overlay="body" style:--first-day={origin - R}>{@render bodyOverlay(shown)}</div>{/if}
      </div>
    </div>
  </div>
</div>

<style>
  .ribbon {
    /* The grid's lines (hours and days alike) at under half the border's strength (UX polish 3 had 70%; quiet UI
       2026-12-13), so the cards lead and the grid reads as a guide, not a lattice; the header's bottom keeps a stronger
       line (`--header-line`). `DayColumn` reads it for its hour lines. */
    --grid-line: var(
      --theme-grid-line,
      light-dark(color-mix(in oklch, var(--border) 26%, transparent), color-mix(in oklch, var(--border) 15%, transparent))
    );
    --header-line: var(
      --theme-header-line,
      light-dark(color-mix(in oklch, var(--border) 36%, transparent), color-mix(in oklch, var(--border) 24%, transparent))
    );
    --date-row-h: 2.375rem;
    position: relative;
    height: 100%;
    overflow: auto;
    /* No scrollbars (owner, settings polish 2026-11-21): sideways the ribbon is endless, so a thumb tells nothing;
       down, the hour labels say where you are. A trackpad, a wheel, a touch or the keys scroll it. */
    scrollbar-width: none;
    /* No chaining to the page either way; vertically no elastic bounce either (UX polish 2026-11-19):
       macOS's rubber band at the top or bottom pulled the sticky date row and header along with the
       grid, so the "stuck" header slid away. Horizontally `contain` keeps a trackpad swipe from
       becoming the browser's back gesture. */
    overscroll-behavior: contain;
    overscroll-behavior-y: none;
    /* The ribbon places the scroll itself (zoom anchor, re-anchoring); the browser's own scroll
       anchoring would fight it. */
    overflow-anchor: none;
    touch-action: pan-x pan-y;
    background: var(--background);
  }
  .ribbon::-webkit-scrollbar {
    display: none;
  }
  /* Stronger grid lines (the synced `stronger_grid`, the same two variables in one place, a theme's own
     `--theme-grid-line` included): the ink of the theme, `--foreground`, at a clear share, so it reads on every theme and
     background; cards stay above the lines, and the header's bottom keeps its step over the grid. In dark the share gives
     Apple Calendar's contrast of a line to its ground, 1.66:1 (owner 2026-12-20); in light it reads as strong. */
  .ribbon[data-grid="strong"] {
    --grid-line: color-mix(in oklch, var(--foreground) 19%, transparent);
    --header-line: color-mix(in oklch, var(--foreground) 27%, transparent);
  }
  /* Focusable for the focus port (`g c`) but not a tab stop: no ring, programmatic focus included. */
  .ribbon:focus-visible {
    outline: none;
  }
  /* WebKit only (see `CSS_SNAP`): Chromium settles in JS, so a touch can stop its momentum. */
  .ribbon.snapping {
    scroll-snap-type: x mandatory;
  }
  /* Held by a gesture: its auto-scroll steps must not snap; the release snaps again. */
  .ribbon.snapping.held {
    scroll-snap-type: none;
  }
  /* A width change restyles nothing below the canvas (ADR 0075): no variable that changes with the width is set on the
     scroller, whose every descendant would inherit it (a resize restyled the ~14k elements of a dense week each frame,
     25 fps). The canvas and its two day areas take their widths inline in px; the day boxes in them are placed in % of
     those (`--canvas-days`, fixed), and what is in a day box in % of it (the header's bars: `--header-days`). Only the
     border zone, a leaf, reads the column width (`--col-w`). */
  .canvas {
    position: relative;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    /* The border below the height, not inside it: inside, the header (absolute, `--header-h` tall) covered it
       by 1 px, and its "more lanes below" fade hid the line (header lines polish 2026-11-21). */
    box-sizing: content-box;
    height: calc(var(--date-row-h) + var(--header-h));
    background: var(--background);
    /* Past the scroller's edge, as the corner and the gutter go at its left: drawn at a fractional scale (a browser zoom,
       the landing's camera) the edge falls inside a pixel, and the cards under it showed there as a thin line. */
    box-shadow: 0 -2px 0 var(--background);
    border-bottom: 1px solid var(--header-line);
  }
  /* The header's bottom border as a drag source (M3b §5.6): 6 px across its edge, in every pointer; the
     day columns keep their touch scrolling and taps. */
  .border-zone {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -3px;
    height: 6px;
    z-index: 3;
    cursor: row-resize;
  }
  /* The touch's way in (any-pointer: hybrid devices too): a grip in the gutter column only, a 10 px
     handle at the border with a 44 × 44 hit area around it. It comes before the corner's content in
     the DOM, so the corner's toggle wins where they overlap; the touch scrolls from anywhere else. */
  .border-grip {
    display: none;
  }
  @media (any-pointer: coarse) {
    /* Above the border's plain zone (z-index 3), so the grip takes the touch where the two meet. */
    .top .corner {
      z-index: 4;
    }
    /* The corner's content lets the touch through to the grip, except its buttons (the toggle wins). */
    .corner-header {
      pointer-events: none;
    }
    .corner-header :global(button) {
      pointer-events: auto;
    }
    .border-grip {
      display: block;
      position: absolute;
      left: calc(50% - 22px);
      bottom: -22px;
      width: 44px;
      height: 44px;
      cursor: row-resize;
      touch-action: none;
    }
    .border-grip::after {
      content: "";
      position: absolute;
      left: 17px;
      top: 17px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--muted-foreground);
    }
  }
  /* Antigravity-style resize highlight matching `SidebarResizer`: sticky to the visible ribbon width so
     `clip-path: inset(0 50%)` reveals smoothly from the visible calendar's centre to both edges. */
  .border-zone::after {
    --line: color-mix(in oklch, var(--ring) 55%, transparent);
    content: "";
    display: block;
    position: sticky;
    left: 0;
    width: calc(var(--gutter-w) + var(--days) * var(--col-w));
    margin-top: 3px;
    height: 1.5px;
    background: var(--line);
    opacity: 0;
    clip-path: inset(0 50%);
    pointer-events: none;
    transition:
      clip-path 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 160ms var(--ease-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .border-zone:hover::after {
      opacity: 1;
      clip-path: inset(0 0);
      transition-delay: 150ms;
    }
  }
  .border-zone.resizing::after {
    --line: color-mix(in oklch, var(--ring) 78%, transparent);
    opacity: 1;
    clip-path: inset(0 0);
    transition-delay: 0ms;
  }
  @media (prefers-reduced-motion: reduce) {
    .border-zone::after {
      transition: none;
    }
  }
  .corner {
    position: sticky;
    left: 0;
    z-index: 1;
    flex: none;
    width: var(--gutter-w);
    background: var(--background);
    box-shadow: -2px 0 0 var(--background);
  }
  .corner-header {
    position: absolute;
    top: var(--date-row-h);
    left: 0;
    width: 100%;
    height: var(--header-h);
  }
  .days {
    position: relative;
    flex: none;
  }
  .date,
  .column {
    position: absolute;
    top: 0;
    left: calc(var(--day-index) * 100% / var(--canvas-days));
    width: calc(100% / var(--canvas-days));
  }
  .date {
    height: var(--date-row-h);
  }
  .header {
    position: absolute;
    top: var(--date-row-h);
    left: calc(var(--day-index) * 100% / var(--canvas-days));
    width: calc(var(--header-days) * 100% / var(--canvas-days));
    height: var(--header-h);
    /* Clips without being a scroll container. */
    overflow: clip;
    /* Its overlay stays above whatever the bars stack. */
    isolation: isolate;
  }
  /* Set on the grid body only (inline, by the zoom); not inherited, so a zoom step restyles this
     one element and its descendants only re-lay out. */
  @property --px-per-min {
    syntax: "<number>";
    inherits: false;
    initial-value: 1;
  }
  .body {
    position: relative;
    display: flex;
    height: calc(1440px * var(--px-per-min));
  }
  /* A collapsed night (`axis`): the visible minutes at the zoom plus a fixed-height strip per piece.
     `--vis-min` and `--strips` are inherited, set here when the axis changes (never on zoom), so the
     children's piecewise `top` / `height` can read them; off, none of this applies. */
  .body.night {
    height: calc(var(--vis-min) * 1px * var(--px-per-min) + var(--strips) * var(--night-strip));
  }
  .gutter {
    position: sticky;
    left: 0;
    z-index: 1;
    flex: none;
    width: var(--gutter-w);
    height: 100%;
    background: var(--background);
    box-shadow: -2px 0 0 var(--background);
  }
  .grid {
    height: 100%;
    /* Its overlay (and the now line) stack within the grid, under the sticky gutter and rows. */
    isolation: isolate;
  }
  .overlay {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
  }
  .column {
    box-sizing: border-box;
    height: 100%;
    border-left: 1px solid var(--grid-line);
    /* Isolate each day's layout and style work; no `paint` on visible/adjacent days so NowLine's
       left dot and touch-lifted resize handles stay unclipped. */
    contain: layout style;
  }
  .snap {
    position: absolute;
    top: 0;
    left: calc(var(--day-index) * 100% / var(--canvas-days));
    width: calc(100% / var(--canvas-days));
    /* As tall as the day: an engine may snap only to areas that are visible in the other axis. */
    height: 100%;
    scroll-snap-align: start;
    /* A day snaps to the gutter's edge. On the marks, not as the scroller's `scroll-padding-left`: that put the sticky
       gutter and corner inside the padding, so a focus (or any scroll into view) of the corner's "All day" toggle
       scrolled the ribbon days to the left to "reveal" it; a sticky box never moves, so it only lost the day. */
    scroll-margin-left: var(--gutter-w);
    pointer-events: none;
  }
</style>
