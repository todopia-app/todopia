import { MOVE_THRESHOLD } from "../../model/gesture";
import { CANVAS_RADIUS } from "../../model/ribbon";
import { swallowNextClick } from "../../widgets";

// The rubber band (multi-selection spec §6.2), a lazy chunk (`band-chunk.ts`): the session a mouse or
// pen `Shift` press on empty grid or header space starts (`gestures.svelte.ts` recognises the press
// and hands it here). Past `MOVE_THRESHOLD` it draws a rectangle from the press to the pointer; the
// items whose boxes it crosses are its hits, shown live (`show`) and handed to `done` on the release;
// `Esc` (capture, stopped) cancels and the release after it clicks nothing; no move, nothing. It
// changes no data at all — only the selection, through the caller. While drawing it holds the
// ribbon and auto-scrolls it near the edges (`ribbon.autoScroll`, the drag's `autoScrollSpeed`).
//
// Coordinates: px from the scroller's padding box ("viewport") or its scrolled content ("content":
// viewport + scroll). The grid scrolls on both axes, the header lanes are sticky vertically: a card's
// box is content px, a bar's is content x and viewport y. The anchor is content x, and content y in
// the grid (it moves with a vertical scroll) or viewport y in the header (it does not). Boxes are
// measured from `[data-task-item]` rects when drawing starts and again after the DOM under the
// scroller changes (a window change during the auto-scroll, a remote change); an item whose element
// left the window keeps its box (its day may still be under the band).
//
// The group drag's drawing (multi-selection §6.1) lives here too, with the band's: `GroupGhost` and
// `groupBoxes`, the boxes it draws, measured against the ribbon's two overlays. The gesture controller
// asks for them when a group drag starts (loading the chunk then if `app`'s idle preload has not landed).

export { default as GroupGhost } from "./GroupGhost.svelte";

/** An item's box (`bandHits`' input); the frame (content px, header px) is the caller's. */
export interface Box {
  key: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type Rect = { left: number; top: number; right: number; bottom: number };

/** The keys of the boxes the rectangle intersects (an edge touching counts), in input order; a zero-size rectangle hits nothing. */
export function bandHits(r: Rect, boxes: readonly Box[]): string[] {
  if (r.right <= r.left || r.bottom <= r.top) return [];
  const out: string[] = [];
  for (const b of boxes) if (b.left <= r.right && b.right >= r.left && b.top <= r.bottom && b.bottom >= r.top) out.push(b.key);
  return out;
}

/** An item the band crossed: its key and a day it is on (a card's, a day under a bar), where `Calendar` finds the laid-out item. */
export interface BandHit {
  key: string;
  day: number;
}

/** The band as drawn: px from the scroller's box, clipped to the days area; `hits` the item keys under it (one `Set` while they do not change). */
export interface BandView {
  left: number;
  top: number;
  width: number;
  height: number;
  hits: ReadonlySet<string>;
}

/** What the band uses of the ribbon (`Ribbon.svelte`'s exports; the gesture controller's `RibbonApi`). */
interface BandRibbon {
  hold(): () => void;
  autoScroll(clientX: number, clientY: number): boolean;
  geometry(): Geo;
}

export interface BandEnv {
  ribbon: BandRibbon;
  scroller: HTMLElement;
  pointerId: number;
  /** The press, client px. */
  x: number;
  y: number;
  /** Pressed on the header (an empty cell), else on the grid (an empty slot). */
  header: boolean;
  /** The band to draw, or undefined: none. */
  show(band: BandView | undefined): void;
  /** Released while drawing: the items under the band. */
  done(hits: readonly BandHit[]): void;
  /** The session is over (after `show(undefined)`, before `done`). */
  end(): void;
}

export interface BandSession {
  /** Ends it without adding anything. */
  cancel(): void;
}

interface Measured extends Box {
  day: number;
}

type Geo = { origin: number; colW: number; gutterW: number };
/** Content x measured at geometry `a`, at geometry `b` (a jump moved the origin, a re-measure changed the column width). */
const rebase = (x: number, a: Geo, b: Geo) => ((x - a.gutterW) / a.colW + a.origin - b.origin) * b.colW + b.gutterW;

const NO_HITS: ReadonlySet<string> = new Set();

export function startBand(env: BandEnv): BandSession {
  const { ribbon: r, scroller: sc, pointerId } = env;
  const headBox = sc.querySelector("[data-header-box]");
  const pad = () => {
    const b = sc.getBoundingClientRect();
    return { x: b.left + sc.clientLeft, y: b.top + sc.clientTop };
  };
  const p0 = pad();
  const hb = headBox?.getBoundingClientRect();
  // The header lanes' visible box (viewport y): it cannot change during the band (its border is a gesture of its own).
  const headTop = hb ? hb.top - p0.y : 0;
  const headBottom = hb ? hb.bottom - p0.y : 0;

  let geo = r.geometry();
  let ax = sc.scrollLeft + env.x - p0.x;
  const ay = env.header ? env.y - p0.y : sc.scrollTop + env.y - p0.y;
  let x = env.x;
  let y = env.y;
  let state: "pending" | "drawing" | "cancelled" | "over" = "pending";
  let frame = 0;
  let release: (() => void) | undefined;
  let observer: MutationObserver | undefined;
  let dirty = true;
  /** Every box measured so far, by key; `heads` (bars) and `cells` (cards) in measuring order. */
  const boxes = new Map<string, Measured & { head: boolean }>();
  let heads: Measured[] = [];
  let cells: Measured[] = [];
  let keys = NO_HITS;
  let last: BandView | undefined;
  const cleanups: (() => void)[] = [];

  const measure = () => {
    dirty = false;
    const g = r.geometry();
    if (g.origin !== geo.origin || g.colW !== geo.colW || g.gutterW !== geo.gutterW) {
      ax = rebase(ax, geo, g);
      for (const b of boxes.values()) {
        b.left = rebase(b.left, geo, g);
        b.right = rebase(b.right, geo, g);
      }
      geo = g;
    }
    const o = pad();
    const sl = sc.scrollLeft;
    const st = sc.scrollTop;
    for (const el of sc.querySelectorAll<HTMLElement>("[data-task-item]")) {
      const key = el.dataset.key;
      if (key === undefined) continue;
      const b = el.getBoundingClientRect();
      const head = headBox?.contains(el) ?? false;
      const left = sl + b.left - o.x;
      const right = sl + b.right - o.x;
      const dy = head ? -o.y : st - o.y;
      const day = g.origin - CANVAS_RADIUS + Math.floor(((left + right) / 2 - g.gutterW) / g.colW);
      boxes.set(key, { key, left, right, top: b.top + dy, bottom: b.bottom + dy, day, head });
    }
    heads = [];
    cells = [];
    for (const b of boxes.values()) (b.head ? heads : cells).push(b);
  };

  /** The band at the pointer: its parts in the header and the grid, the hits, what is drawn. */
  const update = () => {
    if (dirty) measure();
    const o = pad();
    const sl = sc.scrollLeft;
    const st = sc.scrollTop;
    const w = sc.clientWidth;
    const h = sc.clientHeight;
    // The pointer, kept inside the days area (beyond an edge the auto-scroll moves the content under it).
    const px = Math.min(Math.max(x - o.x, geo.gutterW), w);
    const py = Math.min(Math.max(y - o.y, headTop), h);
    const inHead = py < headBottom;
    const left = Math.min(ax, sl + px);
    const right = Math.max(ax, sl + px);
    let hr: Rect | undefined; // viewport y
    let gr: Rect | undefined; // content y
    if (env.header) {
      hr = { left, right, top: Math.min(ay, py), bottom: inHead ? Math.max(ay, py) : headBottom };
      if (!inHead) gr = { left, right, top: st + headBottom, bottom: st + py };
    } else {
      const gy = st + Math.max(py, headBottom);
      gr = { left, right, top: Math.min(ay, gy), bottom: Math.max(ay, gy) };
      if (inHead) hr = { left, right, top: py, bottom: headBottom };
    }
    const found = [...(hr ? bandHits(hr, heads) : []), ...(gr ? bandHits(gr, cells) : [])];
    if (found.length !== keys.size || found.some((k) => !keys.has(k))) keys = new Set(found);
    const top = hr ? hr.top : Math.max(gr!.top - st, headBottom);
    const bottom = gr ? Math.min(gr.bottom - st, h) : hr!.bottom;
    const l = Math.max(left - sl, geo.gutterW);
    const rt = Math.min(right - sl, w);
    const view = { left: l + sc.clientLeft, top: top + sc.clientTop, width: Math.max(0, rt - l), height: Math.max(0, bottom - top), hits: keys };
    if (last && last.left === view.left && last.top === view.top && last.width === view.width && last.height === view.height && last.hits === keys) return;
    last = view;
    env.show(view);
  };

  const tick = () => {
    frame = requestAnimationFrame(tick);
    r.autoScroll(x, y);
    update();
  };

  const begin = () => {
    state = "drawing";
    try {
      sc.setPointerCapture(pointerId);
    } catch {
      // The pointer is already gone; its pointerup / pointercancel ends the band.
    }
    release = r.hold();
    getSelection()?.removeAllRanges();
    observer = new MutationObserver(() => (dirty = true));
    observer.observe(sc, { childList: true, subtree: true });
    update();
    frame = requestAnimationFrame(tick);
  };

  /** Stops drawing: the frame loop, the observer, the capture, the hold and the drawn band. */
  const stop = () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    if (sc.hasPointerCapture(pointerId)) sc.releasePointerCapture(pointerId);
    release?.();
    release = undefined;
    env.show(undefined);
  };

  const end = () => {
    if (state === "over") return;
    if (state === "drawing") stop();
    state = "over";
    for (const fn of cleanups) fn();
    env.end();
  };

  /**
   * The button went up (seen, or found up by a move): a drawn band adds its hits, each with the day
   * its box was last measured on (an item moved under the band keeps its key); its click is swallowed.
   */
  const released = () => {
    const was = state;
    end();
    if (was === "pending") return;
    swallowNextClick();
    if (was === "drawing" && keys.size > 0) env.done([...keys].map((k) => ({ key: k, day: boxes.get(k)!.day })));
  };

  /** Drawing stops and nothing will be added; the release to come is still waited for (its click is swallowed). */
  const abort = () => {
    stop();
    state = "cancelled";
  };

  const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, capture = true): void => {
    window.addEventListener(type, fn, capture);
    cleanups.push(() => window.removeEventListener(type, fn, capture));
  };
  const mine = (e: PointerEvent) => e.pointerId === pointerId;
  listen("pointermove", (e) => {
    if (!mine(e)) return;
    x = e.clientX;
    y = e.clientY;
    // A missed `pointerup` (Chrome may send none after a lost capture): the move has no button. Before
    // the threshold the press just ends (no band begins with the button up); after it, it is the release.
    if (e.buttons === 0) return state === "pending" ? end() : released();
    if (state === "pending" && Math.hypot(x - env.x, y - env.y) > MOVE_THRESHOLD) begin();
  });
  listen("pointerup", (e) => {
    if (!mine(e)) return;
    if (state === "drawing") {
      x = e.clientX;
      y = e.clientY;
      update();
    }
    released();
  });
  listen("pointercancel", (e) => {
    if (mine(e)) end();
  });
  // A ⌥ band: a lone Alt release would focus the browser's menu on Windows (as in a ⌥-drag).
  listen("keyup", (e) => {
    if (e.key === "Alt") e.preventDefault();
  });
  listen("keydown", (e) => {
    if (e.key === "Alt") return e.preventDefault();
    // In the capture phase and stopped: the Esc never reaches the editor, the keymap or the shell (Review Focus 5).
    if (e.key !== "Escape" || state !== "drawing") return;
    e.preventDefault();
    e.stopPropagation();
    abort();
  });
  // A menu press before the threshold ends the press; over a band it shows no menu and cancels it, as `Esc` does.
  listen("contextmenu", (e) => {
    if (state === "pending") return end();
    e.preventDefault();
    e.stopPropagation();
    if (state === "drawing") abort();
  });
  // Shift on a `mousedown` extends the page's text selection, and a drag would select text: neither.
  listen("mousedown", (e) => e.preventDefault());
  listen("selectstart", (e) => e.preventDefault());
  // The window loses focus: the release may happen elsewhere; nothing is added.
  listen(
    "blur",
    (e) => {
      if (e.target === window) end();
    },
    false,
  );
  return { cancel: end };
}

/**
 * A group drag's ghost boxes: the rects of the rendered items with these keys, cards in px of the body
 * overlay and bars of the header overlay (`Ribbon`'s `[data-overlay]` layers). The layers scroll with
 * their content, so the boxes hold while the ribbon scrolls; a re-anchoring or a window change moves
 * the layers' left edges (the caller's offsets carry that). A box is the item's at rest: the pressed one is still sunk in
 * (`press.ts`, a `scale` about its centre) when the drag starts, and its ghost would keep that size until the drop.
 */
export function groupBoxes(scroller: HTMLElement, keys: ReadonlySet<string>): { cards: Box[]; bars: Box[] } {
  const frame = (name: string) => scroller.querySelector(`[data-overlay="${name}"]`)?.getBoundingClientRect();
  const body = frame("body");
  const head = frame("header");
  const cards: Box[] = [];
  const bars: Box[] = [];
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-task-item]")) {
    const key = el.dataset.key;
    if (key === undefined || !keys.has(key)) continue;
    const bar = el.closest("[data-header-box]") !== null;
    const f = bar ? head : body;
    if (!f) continue;
    const b = el.getBoundingClientRect();
    const [sx = 1, sy = sx] = getComputedStyle(el).scale.split(" ").map((v) => Number.parseFloat(v) || 1); // "none": 1
    const dx = (b.width / sx - b.width) / 2;
    const dy = (b.height / sy - b.height) / 2;
    (bar ? bars : cards).push({ key, left: b.left - f.left - dx, top: b.top - f.top - dy, right: b.right - f.left + dx, bottom: b.bottom - f.top + dy });
  }
  return { cards, bars };
}
