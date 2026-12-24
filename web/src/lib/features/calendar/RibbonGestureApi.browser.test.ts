import { describe, expect, it } from "vitest";
import { EDGE_REST_MS } from "../../widgets/drag/autoscroll";
import { CANVAS_RADIUS, EDGE_PX } from "../../model/ribbon";
import { axisOf, STRIP_PX, yAt } from "../../model/time-axis";
import { HAS_GESTURE_EVENT } from "./platform";
import {
  alignment,
  DAYS,
  expectAt,
  frames,
  freeScroll,
  installRibbonHarness,
  mountRibbon,
  type Mounted,
  offEdge,
  restLefts,
  START,
  target,
  untilQuiet,
} from "../../../../test/ribbon-harness";

// Ribbon gesture API (M3b §5.5) in Chromium and WebKit (split from `Ribbon.browser.test.ts`).

installRibbonHarness();

/** Ctrl down or up (WebKit attaches the zoom's wheel listener only while Ctrl or ⌘ is held). */
const ctrl = (down: boolean) =>
  window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Control", ctrlKey: down, bubbles: true }));

/** Client coordinates of a point `x` px right of the grid's left edge and `y` px below its top (the sticky rows). */
function gridPoint(m: Mounted, x: number, y: number) {
  const box = m.el.getBoundingClientRect();
  const gutterW = m.el.clientWidth - DAYS * m.colW;
  return { x: box.left + gutterW + x, y: box.top + m.axisTop() + y };
}

/** Waits for an `onrest` after the `before`th, then for quiet (a second one would come within it). */
async function untilRest(before: number) {
  await expect.poll(() => restLefts.length, { timeout: 3000 }).toBeGreaterThan(before);
  await untilQuiet();
}

const columnDays = (m: Mounted) => [...m.el.querySelectorAll<HTMLElement>(".column")].map((c) => Number(c.dataset.day));

describe("Ribbon gesture API (M3b §5.5)", () => {
  it("pointAt converts a client point to a day and minute from the ribbon's own geometry", async () => {
    const m = await mountRibbon();
    m.el.scrollTop = 300;
    await frames(2);
    const p = gridPoint(m, 3 * m.colW + m.colW / 2, 600);
    expect(m.ribbon.pointAt(p.x, p.y)).toEqual({ area: "grid", day: START + 3, minute: 900 });
    // The sticky rows (the date row and the header): only the day.
    const box = m.el.getBoundingClientRect();
    expect(m.ribbon.pointAt(p.x, box.top + m.axisTop() - 10)).toEqual({ area: "header", day: START + 3 });
    expect(m.ribbon.pointAt(p.x, box.top + 5)).toEqual({ area: "header", day: START + 3 });
    // Over the gutter or left of it, above the scroller: outside, with the nearest visible day and minute.
    expect(m.ribbon.pointAt(box.left + 10, p.y)).toEqual({ area: "outside", day: START, minute: 900 });
    expect(m.ribbon.pointAt(box.left - 50, p.y)).toEqual({ area: "outside", day: START, minute: 900 });
    expect(m.ribbon.pointAt(p.x, box.top - 30)).toEqual({ area: "outside", day: START + 3, minute: 300 });
    expect(m.ribbon.pointAt(box.right + 50, box.bottom + 50)).toMatchObject({ area: "outside", day: START + DAYS - 1 });
    // The grid's top edge at no vertical scroll is minute 0.
    m.el.scrollTop = 0;
    const low = gridPoint(m, m.colW / 2, 0);
    expect(m.ribbon.pointAt(low.x, low.y)).toEqual({ area: "grid", day: START, minute: 0 });
  });

  it("pointAt at any width: the grid's first px is the left day, its last px and beyond it the last day on screen (ADR 0075)", async () => {
    // The column is a fraction of a px: the grid's last px is a hair before the next day's edge, which a scroll offset's
    // tolerance (`EDGE_PX`) would have taken for that day, off screen (a drop past the edge landed there).
    const m = await mountRibbon("visibleWeek");
    for (const w of [1400, 1399, 1398, 1397, 1396, 1395, 1394, 1351, 1203]) {
      target!.style.width = `${w}px`;
      await frames(2);
      await untilQuiet();
      const box = m.el.getBoundingClientRect();
      const y = box.top + m.axisTop() + 300;
      const left = m.ribbon.leftDay();
      expect(m.ribbon.pointAt(box.left + parseFloat(m.el.style.getPropertyValue("--gutter-w")), y).day, `${w} px, first`).toBe(left);
      expect(m.ribbon.pointAt(box.left + m.el.clientWidth - 1, y).day, `${w} px, last`).toBe(left + DAYS - 1);
      expect(m.ribbon.pointAt(box.right + 50, y).day, `${w} px, beyond`).toBe(left + DAYS - 1);
    }
  });

  it("pointAt gives the same day for the same pixel across a re-anchoring", async () => {
    const m = await mountRibbon();
    const release = m.ribbon.hold(); // no rest (and re-anchoring) between two slow frames of the scroll
    await freeScroll(m.el, 250 * m.colW, 50);
    const p = gridPoint(m, 3 * m.colW + 5, 200);
    const before = m.ribbon.pointAt(p.x, p.y);
    expect(before).toMatchObject({ area: "grid", day: START + 253 });
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS + 250));
    const rested = restLefts.length;
    release();
    await untilRest(rested);
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS)); // re-anchored
    expect(m.ribbon.pointAt(p.x, p.y)).toEqual(before);
    expect(m.ribbon.geometry()).toMatchObject({ origin: START + 250, colW: m.colW, pxPerMin: 1, headerPx: 48 });
  });

  it("while held a free scroll rests without settling, re-anchoring or onrest; the window still follows; release rests once", async () => {
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const before = restLefts.length;
    const release = m.ribbon.hold();
    if (HAS_GESTURE_EVENT) expect(getComputedStyle(m.el).scrollSnapType).toBe("none");
    await freeScroll(m.el, 2.4 * m.colW, 12);
    await untilQuiet();
    await new Promise((r) => setTimeout(r, 300));
    expect(offEdge(m)).toBeGreaterThan(EDGE_PX); // no settle, no CSS snap
    expect(restLefts.length).toBe(before);
    expect(columnDays(m)).toContain(START + 2 + 2 * DAYS); // the window followed the scroll
    if (HAS_GESTURE_EVENT) expect(getComputedStyle(m.el).scrollSnapType).toBe("none");
    release();
    release(); // idempotent
    if (HAS_GESTURE_EVENT) expect(getComputedStyle(m.el).scrollSnapType).toBe("x mandatory");
    await untilRest(before);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);
    if (!HAS_GESTURE_EVENT) expectAt(m.el.scrollLeft, start + 2 * m.colW); // the nearest edge
    expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
    expect(alignment(m)).toBe(0);
  });

  it("while held a long scroll does not re-anchor; the release does", async () => {
    const m = await mountRibbon();
    const release = m.ribbon.hold();
    await freeScroll(m.el, 250 * m.colW, 50);
    await untilQuiet();
    await new Promise((r) => setTimeout(r, 300));
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS + 250));
    const before = restLefts.length;
    release();
    await untilRest(before);
    expect(m.ribbon.leftDay()).toBe(START + 250);
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS));
    expect(alignment(m)).toBe(0);
  });

  it.each([
    ["first", "second"],
    ["second", "first"],
  ] as const)("two holds: releasing the %s, then the %s, rests once after the last", async (a, b) => {
    const m = await mountRibbon();
    const before = restLefts.length;
    const holds = { first: m.ribbon.hold(), second: m.ribbon.hold() };
    await freeScroll(m.el, 2.4 * m.colW, 12);
    await untilQuiet();
    holds[a]();
    holds[a]();
    await new Promise((r) => setTimeout(r, 400));
    expect(offEdge(m)).toBeGreaterThan(EDGE_PX);
    expect(restLefts.length).toBe(before);
    if (HAS_GESTURE_EVENT) expect(getComputedStyle(m.el).scrollSnapType).toBe("none");
    holds[b]();
    await untilRest(before);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);
    expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
  });

  it("while held a Ctrl+wheel does not zoom (nor the page); after the release it does", async () => {
    const m = await mountRibbon();
    const box = m.el.getBoundingClientRect();
    const wheel = () => {
      const e = new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 500, bubbles: true, cancelable: true });
      m.el.dispatchEvent(e);
      return e.defaultPrevented;
    };
    ctrl(true);
    const release = m.ribbon.hold();
    expect(wheel()).toBe(true);
    await frames(2);
    expect(m.px()).toBe(1);
    release();
    expect(wheel()).toBe(true);
    await frames(2);
    expect(m.px()).toBeGreaterThan(1);
    ctrl(false);
  });

  it("while held a pxPerMin prop change (a zoom command) waits for the release", async () => {
    const m = await mountRibbon();
    const release = m.ribbon.hold();
    await m.setPxPerMin(2);
    await frames(2);
    expect(m.px()).toBe(1);
    expect(m.ribbon.geometry().pxPerMin).toBe(1);
    release();
    expect(m.px()).toBe(2);
    expect(m.ribbon.geometry().pxPerMin).toBe(2);
  });

  it("autoScroll scrolls within 40 px of an edge of the grid, per axis, sideways once the pointer has rested there, and not in the middle", async () => {
    const m = await mountRibbon();
    m.el.scrollTop = 300;
    await frames(2);
    const box = m.el.getBoundingClientRect();
    const gutterW = parseFloat(m.el.style.getPropertyValue("--gutter-w"));
    const left = box.left + gutterW;
    const right = box.left + m.el.clientWidth;
    const top = box.top + m.axisTop();
    const bottom = box.top + m.el.clientHeight;
    const midX = (left + right) / 2;
    const midY = (top + bottom) / 2;
    const at = () => ({ x: m.el.scrollLeft, y: m.el.scrollTop });
    const release = m.ribbon.hold();

    let s = at();
    m.ribbon.autoScroll(midX, midY);
    expect(at()).toEqual(s);

    m.ribbon.autoScroll(midX, bottom - 10); // 3/4 into the zone: 15 px
    expect(at()).toEqual({ x: s.x, y: s.y + 15 });

    s = at();
    m.ribbon.autoScroll(midX, top + 10);
    expect(at()).toEqual({ x: s.x, y: s.y - 15 });

    // Sideways the days wait for the pointer to rest in the strip.
    const rested = () => new Promise((r) => setTimeout(r, EDGE_REST_MS + 20));
    s = at();
    m.ribbon.autoScroll(right - 10, midY);
    expect(at()).toEqual(s);
    await rested();
    m.ribbon.autoScroll(right - 10, midY);
    expect(at()).toEqual({ x: s.x + 15, y: s.y });

    s = at();
    m.ribbon.autoScroll(); // the pointer on its way to the other strip: there it counts afresh
    m.ribbon.hold()(); // (a hold stops the glide this began)
    m.ribbon.autoScroll(left + 10, midY); // near the gutter
    await rested();
    m.ribbon.autoScroll(left + 10, midY);
    expect(at()).toEqual({ x: s.x - 15, y: s.y });

    s = at();
    m.ribbon.autoScroll(box.left + 1, bottom + 100); // over the gutter, beyond the bottom: full speed
    expect(at()).toEqual({ x: s.x - 20, y: s.y + 20 });

    // Beyond a side edge (calendar-to-sidebar spec: the sidebar is there) no horizontal pull; vertical as before.
    s = at();
    m.ribbon.autoScroll(box.left + m.el.clientLeft + m.el.clientWidth + 50, midY);
    m.ribbon.autoScroll(box.left - 100, midY);
    expect(at()).toEqual(s);
    m.ribbon.autoScroll(box.left + m.el.clientLeft + m.el.clientWidth + 50, bottom + 100);
    expect(at()).toEqual({ x: s.x, y: s.y + 20 });

    // Over the sticky rows (the header is a destination): no vertical scroll.
    s = at();
    m.ribbon.autoScroll(midX, top - 10);
    expect(at()).toEqual(s);

    // A slow pull (0.25 px a frame) still moves: the fraction is carried.
    s = at();
    for (let i = 0; i < 8; i++) m.ribbon.autoScroll(midX, bottom - 39.5);
    expect(Math.abs(m.el.scrollTop - (s.y + 2))).toBeLessThan(1);
    release();
  });

  it("bodyOverlay content placed by --day-index and % of the day stays on its column across a re-anchoring", async () => {
    const day = START + 252;
    const m = await mountRibbon("dense", {
      bodyOverlay:
        `<div class="mark" style="position:absolute;--day-index:calc(${day} - var(--first-day));` +
        `left:calc(var(--day-index) * 100% / var(--canvas-days));width:calc(100% / var(--canvas-days));top:calc(600 / 1440 * 100%);height:10px"></div>`,
      headerOverlay: () => `<div class="hmark" style="position:absolute;left:0;top:0;width:10px;height:10px"></div>`,
    });
    const mark = m.el.querySelector<HTMLElement>(".mark")!;
    const layer = mark.parentElement!;
    expect(getComputedStyle(layer).pointerEvents).toBe("none");
    // Above the columns, in the grid body: x by the day, y in % of the day.
    expect(mark.getBoundingClientRect().left - m.date(START)!.getBoundingClientRect().left).toBeCloseTo(252 * m.colW, 1);
    expect(mark.getBoundingClientRect().top - m.el.querySelector(".body")!.getBoundingClientRect().top).toBe(600);
    const hmark = m.el.querySelector<HTMLElement>(".hmark")!;
    expect(getComputedStyle(hmark.parentElement!).pointerEvents).toBe("none");
    const from = Math.min(...[...m.el.querySelectorAll<HTMLElement>(".date")].map((d) => Number(d.dataset.day)));
    expect(hmark.getBoundingClientRect().left).toBe(m.date(from)!.getBoundingClientRect().left); // the box starts at range.from
    const release = m.ribbon.hold(); // one rest, at the end: not between two slow frames of the scroll
    await freeScroll(m.el, 250 * m.colW, 50);
    const rested = restLefts.length;
    release();
    await untilRest(rested);
    expect(m.col(day)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS + 2)); // re-anchored
    expect(mark.getBoundingClientRect().left).toBe(m.col(day)!.getBoundingClientRect().left);
    const hit = document.elementFromPoint(mark.getBoundingClientRect().left + 5, mark.getBoundingClientRect().top + 5);
    expect(hit === mark || mark.contains(hit)).toBe(false); // the layer lets presses through
  });

  describe("on a collapsed night (01:00–07:00)", () => {
    const shut = axisOf({ hidden: true, start: 60, end: 420 }, false);
    const open = axisOf({ hidden: true, start: 60, end: 420 }, true);

    it("pointAt maps through the axis; a point on the strip carries its piece", async () => {
      const m = await mountRibbon("dense", { axis: shut });
      m.el.scrollTop = 0;
      await frames(2);
      expect(m.px()).toBe(1);
      const x = m.colW / 2;
      const wake = gridPoint(m, x, 60 + STRIP_PX); // the strip's bottom edge: 07:00
      expect(m.ribbon.pointAt(wake.x, wake.y)).toEqual({ area: "grid", day: START, minute: 420 });
      const before = gridPoint(m, x, 30);
      expect(m.ribbon.pointAt(before.x, before.y)).toEqual({ area: "grid", day: START, minute: 30 });
      const on = gridPoint(m, x, 60 + STRIP_PX / 2); // the strip's middle: the proportional minute
      expect(m.ribbon.pointAt(on.x, on.y)).toEqual({ area: "grid", day: START, minute: 240, nightPiece: 0 });
      const later = gridPoint(m, x, 60 + STRIP_PX + 100);
      expect(m.ribbon.pointAt(later.x, later.y)).toEqual({ area: "grid", day: START, minute: 520 });
      // Over the gutter beside the strip: outside, the strip's piece too.
      const box = m.el.getBoundingClientRect();
      expect(m.ribbon.pointAt(box.left + 10, on.y)).toEqual({ area: "outside", day: START, minute: 240, nightPiece: 0 });
      expect(m.ribbon.geometry().axis).toEqual(shut);
    });

    it("an axis change while held waits for the release: the gesture keeps its axis, then the view is anchored", async () => {
      const m = await mountRibbon("dense", { axis: open });
      m.el.scrollTop = 600; // 10:00 at the grid's top
      await frames(2);
      const body = m.el.querySelector<HTMLElement>(".body")!;
      const release = m.ribbon.hold();
      await m.setAxis(shut);
      await frames(2);
      expect(m.ribbon.geometry().axis).toEqual(open);
      expect(body.classList.contains("night")).toBe(false);
      expect(m.el.scrollTop).toBe(600);
      const p = gridPoint(m, m.colW / 2, 0);
      expect(m.ribbon.pointAt(p.x, p.y)).toEqual({ area: "grid", day: START, minute: 600 });
      release();
      await frames(2);
      expect(m.ribbon.geometry().axis).toEqual(shut);
      expect(body.classList.contains("night")).toBe(true);
      expect(Math.abs(m.el.scrollTop - yAt(shut, 600, m.px()))).toBeLessThanOrEqual(1); // 10:00 still at the top
      expect(Math.abs((m.ribbon.pointAt(p.x, p.y) as { minute: number }).minute - 600)).toBeLessThanOrEqual(1);
    });

    it("showAxis applies an axis at once while held (a gesture's hold-to-open), the anchor minute keeping its place", async () => {
      const m = await mountRibbon("dense", { axis: shut });
      m.el.scrollTop = 30; // 00:30 at the grid's top, the strip 30 px below it
      await frames(2);
      const body = m.el.querySelector<HTMLElement>(".body")!;
      const release = m.ribbon.hold();
      const stripTop = yAt(shut, 60, m.px()) - m.el.scrollTop;
      m.ribbon.showAxis(open, 60);
      expect(m.ribbon.geometry().axis).toEqual(open);
      await frames(2);
      expect(body.classList.contains("night")).toBe(false);
      // 01:00, the strip's top, stays where it was on screen; the gesture's next point reads the open axis.
      expect(Math.abs(yAt(open, 60, m.px()) - m.el.scrollTop - stripTop)).toBeLessThanOrEqual(1);
      const p = gridPoint(m, m.colW / 2, stripTop + 120);
      expect(m.ribbon.pointAt(p.x, p.y)).toMatchObject({ area: "grid", minute: 180 });
      // The prop following it (the open state) waits for the release, where it changes nothing: no jump.
      await m.setAxis(open);
      const top = m.el.scrollTop;
      release();
      await frames(2);
      expect(m.ribbon.geometry().axis).toEqual(open);
      expect(m.el.scrollTop).toBe(top);
      // Not held, it applies at once too, anchored at the given minute (03:00 stays where it was, on the strip).
      m.el.scrollTop = 150;
      await frames(2);
      const at3 = yAt(open, 180, m.px()) - m.el.scrollTop;
      m.ribbon.showAxis(shut, 180);
      expect(body.classList.contains("night")).toBe(true);
      expect(Math.abs(yAt(shut, 180, m.px()) - m.el.scrollTop - at3)).toBeLessThanOrEqual(1);
    });
  });
});
