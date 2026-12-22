import { createRawSnippet } from "svelte";
import { afterEach, beforeAll, expect } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Ribbon from "../src/lib/features/calendar/Ribbon.svelte";
import { HAS_GESTURE_EVENT } from "../src/lib/features/calendar/platform";
import { EDGE_PX } from "../src/lib/model/ribbon";
import type { TimeAxis } from "../src/lib/model/time-axis";
// The design tokens (custom properties only): the body's height with a night reads `--night-strip`.
import "../src/lib/ui/tokens.css";

// Shared by the ribbon gate's two files (`Ribbon.browser.test.ts`: correctness, both browsers;
// `Ribbon.budget.browser.test.ts`: Chromium frame budgets, run alone by `pnpm test:budget`): the
// scroller of spec M3a §6.2 at 1400 × 900 showing a week. Load (ruling G2): 500 static cards in the
// visible week and the buffers as dense (72 cards on every rendered day, ~1500 in the DOM; a
// scroll always brings cards in); the frame budgets also run with the buffers empty. Cards are
// placed like real ones, by `--start-min` / `--dur-min` in % of their column (the ribbon's
// positioning contract).

export const WIDTH = 1400;
export const HEIGHT = 900;
export const DAYS = 7;
/** Monday 2026-11-16 as an epoch day. */
export const START = 20773;
/** 500 cards in a week. */
export const CARDS_PER_DAY = Math.ceil(500 / DAYS);

/** Cards per day: every day as dense as the visible week, or only the visible week. */
export type Load = "dense" | "visibleWeek";
const cardsOn = (load: Load, day: number) =>
  load === "dense" || (day >= START && day < START + DAYS) ? CARDS_PER_DAY : 0;

/** A day's static cards: deterministic times, four side-by-side columns. */
function cardsHtml(count: number, day: number): string {
  let html = "";
  for (let i = 0; i < count; i++) {
    const start = (i * 97 + day * 13) % (24 * 60 - 60);
    const dur = 15 + ((i * 7) % 4) * 15;
    html +=
      `<div class="card" style="--start-min:${start};--dur-min:${dur};left:${(i % 4) * 25}%">` +
      `<b>Task ${day}-${i}</b><span>${start}–${start + dur}</span></div>`;
  }
  return `<div class="cards">${html}</div>`;
}

const CARD_CSS = `
  .cards { position: absolute; inset: 0; }
  .card {
    position: absolute; width: 25%; overflow: hidden; font: 11px sans-serif;
    top: calc(var(--start-min) / 1440 * 100%);
    height: calc(var(--dur-min) / 1440 * 100%);
    background: #e8f0ff; border-left: 3px solid #36c; box-sizing: border-box;
  }
  .card b, .card span { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
`;

export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
export const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await nextFrame();
};

/** rAF deltas from the first frame after the call on; `sample` runs inside each frame. */
export function recordFrames(sample?: () => void) {
  const deltas: number[] = [];
  let last: number | undefined;
  let on = true;
  const tick = (t: number) => {
    if (!on) return;
    if (last !== undefined) deltas.push(t - last);
    last = t;
    sample?.();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => {
    on = false;
    return deltas;
  };
}

export let rests = 0;
/** The scroller's `scrollLeft` at each `onrest` of the current mount. */
export let restLefts: number[] = [];
/** `onzoom` calls of the current mount. */
export let zooms: number[] = [];
/** `performance.now()` of the last scroll event or rest. */
let lastActivity = 0;
export let target: HTMLElement | undefined;

/**
 * `hidden`: mounted under `display: none` (the narrow shell's hidden pane); `initialMinute`: the
 * ribbon's first vertical position; `bodyOverlay` / `headerOverlay`: the overlays' html (one root
 * element), the header's for the rendered range; `axis`: the time axis (a hidden night), the identity when absent; `snap`: false is free scroll.
 */
export async function mountRibbon(
  load: Load = "dense",
  o: {
    hidden?: boolean;
    initialMinute?: number;
    bodyOverlay?: string;
    headerOverlay?: (range: { from: number; to: number }) => string;
    axis?: TimeAxis;
    snap?: boolean;
  } = {},
) {
  rests = 0;
  restLefts = [];
  zooms = [];
  lastActivity = performance.now();
  target = document.createElement("div");
  target.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;position:fixed;left:0;top:0`;
  if (o.hidden) target.style.display = "none";
  document.body.append(target);
  const screen = await render(Ribbon, {
    target,
    props: {
      days: DAYS,
      pxPerMin: 1,
      headerPx: 48,
      initialDay: START,
      initialMinute: o.initialMinute,
      ...(o.axis === undefined ? {} : { axis: o.axis }),
      snap: o.snap ?? true,
      dateCell: createRawSnippet((day: () => number) => ({ render: () => `<div class="date-cell">Day ${day()}</div>` })),
      header: createRawSnippet((range: () => { from: number; to: number }) => ({
        render: () => `<div class="bar" style="left:0;width:calc(2 * 100% / var(--header-days))">${range().from}</div>`,
      })),
      column: createRawSnippet((day: () => number) => ({ render: () => cardsHtml(cardsOn(load, day()), day()) })),
      gutter: createRawSnippet(() => ({
        render: () =>
          `<div>${Array.from({ length: 24 }, (_, h) => `<div style="position:absolute;top:${(h / 24) * 100}%">${h}:00</div>`).join("")}</div>`,
      })),
      bodyOverlay: o.bodyOverlay === undefined ? undefined : createRawSnippet(() => ({ render: () => o.bodyOverlay! })),
      headerOverlay:
        o.headerOverlay === undefined
          ? undefined
          : createRawSnippet((range: () => { from: number; to: number }) => ({ render: () => o.headerOverlay!(range()) })),
      onzoom: (px: number) => zooms.push(px),
      onrest: () => {
        rests++;
        restLefts.push(screen.component.scroller()!.scrollLeft); // a rest is a timer: after the mount
        lastActivity = performance.now();
      },
    },
  });
  const ribbon = screen.component;
  const el = ribbon.scroller()!;
  el.addEventListener("scroll", () => (lastActivity = performance.now()));
  await untilQuiet();
  /** The column width now (0 while the ribbon has never been shown). */
  const colWNow = () => ribbon.geometry().colW;
  const colW = colWNow();
  const q = (sel: string) => el.querySelector<HTMLElement>(sel);
  const date = (day: number) => q(`.date[data-day="${day}"]`);
  const col = (day: number) => q(`.column[data-day="${day}"]`);
  /** The zoom: set on the grid body only (not inherited). */
  const px = () => parseFloat(q(".body")!.style.getPropertyValue("--px-per-min"));
  /** Px from the scroller's top edge to minute 0 of the grid, scroll included. */
  const axisTop = () => q(".body")!.offsetTop;
  /** Sets the ribbon's `pxPerMin` prop (a zoom command). */
  const setPxPerMin = (pxPerMin: number) => screen.rerender({ pxPerMin });
  /** Sets the ribbon's `axis` prop (the night opened, collapsed, its range or the setting changed). */
  const setAxis = (axis: TimeAxis) => screen.rerender({ axis });
  /** Sets the ribbon's `snap` prop (the Calendar scroll setting). */
  const setSnap = (snap: boolean) => screen.rerender({ snap });
  return { ribbon, el, colW, colWNow, date, col, px, axisTop, setPxPerMin, setAxis, setSnap, unmount: () => screen.unmount() };
}

export type Mounted = Awaited<ReturnType<typeof mountRibbon>>;

/**
 * A scroll position (or an edge's screen x) is `want`: within `EDGE_PX`, since a day's edge is a fraction of a px,
 * which an engine stores on a device pixel, rounded or cut (ADR 0075).
 */
export function expectAt(actual: number, want: number): void {
  expect(Math.abs(actual - want), `${actual} at ${want}`).toBeLessThanOrEqual(EDGE_PX);
}

/** `scrollLeft`'s distance from the nearest day edge (on an edge: at most `EDGE_PX`). */
export function offEdge(m: Mounted): number {
  const c = m.colWNow();
  return Math.abs(m.el.scrollLeft - Math.round(m.el.scrollLeft / c) * c);
}

/** The left visible day's date cell and column: their left edges, and the misalignment. */
export function alignment(m: Mounted): number {
  const day = m.ribbon.leftDay();
  const a = m.date(day)!.getBoundingClientRect().left;
  const b = m.col(day)!.getBoundingClientRect().left;
  return Math.abs(a - b);
}

/**
 * A free scroll by `dx` in `steps` equal steps, one per frame, then its end. WebKit's CSS snapping
 * snaps a programmatic `scrollLeft` at once (a sub-column step would snap back), while a user's
 * scroll is snapped only when it ends; so there snapping is off during the steps and back on at the
 * end, where WebKit settles on a day edge as it does after a gesture. Chromium has no CSS snapping
 * on the ribbon: the ribbon itself settles on the nearest day edge at the rest.
 */
export async function freeScroll(el: HTMLElement, dx: number, steps: number) {
  if (HAS_GESTURE_EVENT) el.style.scrollSnapType = "none";
  let carry = 0; // scrollLeft lands on whole (device) px
  for (let i = 0; i < steps; i++) {
    await nextFrame();
    const want = el.scrollLeft + dx / steps + carry;
    el.scrollLeft = want;
    carry = want - el.scrollLeft;
  }
  await nextFrame();
  if (HAS_GESTURE_EVENT) el.style.scrollSnapType = "";
}

/**
 * Waits until nothing scrolled and nothing rested for 300 ms. A quiet spell is no proof of a rest: a loaded machine can
 * stretch the rest's timer (and the settle's start) past it, so a test that needs the rest waits for `rests` first.
 */
export async function untilQuiet() {
  await frames(2);
  await expect.poll(() => performance.now() - lastActivity >= 300, { timeout: 5000, interval: 50 }).toBe(true);
}

/** Registers the viewport, the card styles and the per-test teardown; call once at the top of a test file. */
export function installRibbonHarness() {
  beforeAll(async () => {
    await page.viewport(WIDTH, HEIGHT);
    const style = document.createElement("style");
    style.textContent = CARD_CSS;
    document.head.append(style);
  });

  afterEach(() => {
    target?.remove();
    target = undefined;
  });
}

