import { describe, expect, it, vi } from "vitest";
import { CANVAS_RADIUS, EDGE_PX } from "../../model/ribbon";
import { axisOf, IDENTITY, STRIP_PX, yAt, type TimeAxis } from "../../model/time-axis";
import { HAS_GESTURE_EVENT } from "./platform";
import {
  alignment,
  DAYS,
  frames,
  freeScroll,
  installRibbonHarness,
  mountRibbon,
  type Mounted,
  offEdge,
  rests,
  START,
  target,
  untilQuiet,
  zooms,
} from "../../../../test/ribbon-harness";

// Ribbon lifecycle and edge-case behaviour in Chromium and WebKit (split from `Ribbon.browser.test.ts`).

installRibbonHarness();

/** Ctrl down or up (WebKit attaches the zoom's wheel listener only while Ctrl or ⌘ is held). */
const ctrl = (down: boolean) =>
  window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Control", ctrlKey: down, bubbles: true }));

/** A touch on the scroller with `n` fingers left down, all at the scroller's corner. */
function touch(el: HTMLElement, type: "touchstart" | "touchend", n: number) {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, "touches", { value: Array.from({ length: n }, () => ({ clientX: 0, clientY: 0 })) });
  el.dispatchEvent(e);
}

describe("Ribbon", () => {
  it("a far instant jump from rest moves the origin and still rests", async () => {
    const m = await mountRibbon();
    const before = rests;
    const left = m.el.scrollLeft;
    m.ribbon.scrollToDay(START + 200, false);
    expect(m.el.scrollLeft).toBe(left); // the origin moved onto the day: the scroll stays put
    // No scroll event comes, so wait for the rest itself.
    await expect.poll(() => rests, { timeout: 3000 }).toBeGreaterThan(before);
    expect(m.ribbon.leftDay()).toBe(START + 200);
    expect(m.col(START + 200)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS));
    expect(alignment(m)).toBe(0);
  });

  it("a rest while a finger is down waits for the lift", async () => {
    const m = await mountRibbon();
    touch(m.el, "touchstart", 1);
    const before = rests;
    await freeScroll(m.el, 250 * m.colW, 50);
    await untilQuiet();
    await new Promise((r) => setTimeout(r, 400));
    expect(rests).toBe(before);
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS + 250));
    touch(m.el, "touchend", 0);
    await expect.poll(() => rests, { timeout: 3000 }).toBeGreaterThan(before);
    expect(m.ribbon.leftDay()).toBe(START + 250);
    expect(m.col(START + 250)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS));
  });

  it.runIf(HAS_GESTURE_EVENT)("WebKit snaps to a fixed set of marks, one per canvas column, that windowing and jumps never change", async () => {
    // Safari re-snaps after a layout to the snap area at its old index: windowed columns as snap
    // areas made it walk a column left every frame, down to the canvas edge (owner's Safari check).
    const m = await mountRibbon();
    const areas = () =>
      [...m.el.querySelectorAll<HTMLElement>("*")].filter((e) => !getComputedStyle(e).scrollSnapAlign.startsWith("none"));
    const before = areas();
    expect(before).toHaveLength(2 * CANVAS_RADIUS + 1);
    expect(before.every((e) => !e.classList.contains("column"))).toBe(true);
    const lefts = before.map((e) => e.offsetLeft);
    await freeScroll(m.el, 10 * m.colW, 20);
    await untilQuiet();
    m.ribbon.scrollToDay(START + 100, false);
    await frames(DAYS + 2);
    const after = areas();
    expect(after).toHaveLength(before.length);
    expect(after.every((e, i) => e === before[i] && e.offsetLeft === lefts[i])).toBe(true);
    expect(alignment(m)).toBe(0);
  });

  it("an instant jump renders the visible days first, then grows the window by a day a side per frame", async () => {
    const m = await mountRibbon();
    const columns = () => [...m.el.querySelectorAll<HTMLElement>(".column")].map((c) => Number(c.dataset.day));
    m.ribbon.scrollToDay(START + 100, false);
    expect(columns()).toEqual(Array.from({ length: DAYS }, (_, i) => START + 100 + i));
    expect(m.ribbon.leftDay()).toBe(START + 100);
    await frames(1);
    expect(columns().length).toBeGreaterThan(DAYS);
    expect(columns().length).toBeLessThanOrEqual(DAYS + 4);
    await frames(DAYS + 2);
    expect(columns()).toHaveLength(3 * DAYS);
    expect(Math.min(...columns())).toBe(START + 100 - DAYS);
    expect(alignment(m)).toBe(0);
  });

  it("mounted hidden, it measures when first shown: the start day on the left and the first vertical position", async () => {
    const m = await mountRibbon("dense", { hidden: true, initialMinute: 600 });
    expect(m.colWNow()).toBe(0);
    target!.style.display = "";
    await frames(3);
    const colW = m.colWNow();
    expect(colW).toBeGreaterThan(150);
    expect(m.ribbon.leftDay()).toBe(START);
    expect(m.el.scrollLeft).toBe(CANVAS_RADIUS * colW);
    // Minute 600 at a third of the grid's visible height (below the sticky date row and header).
    const third = (m.el.clientHeight - m.axisTop()) / 3;
    expect(Math.abs(m.el.scrollTop - (600 - third))).toBeLessThanOrEqual(1);
    expect(alignment(m)).toBe(0);
  });

  it("hidden and shown again, it keeps the left day and the vertical scroll", async () => {
    const m = await mountRibbon();
    m.ribbon.scrollToDay(START + 3, false);
    await untilQuiet();
    m.el.scrollTop = 500;
    await frames(2);
    target!.style.display = "none";
    await frames(3);
    target!.style.display = "";
    await frames(3);
    expect(m.ribbon.leftDay()).toBe(START + 3);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);
    expect(m.el.scrollTop).toBe(500);
    expect(alignment(m)).toBe(0);
  });

  it("afterMeasure runs at once while shown; just shown, right after the re-measure (the vertical scroll put back)", async () => {
    const m = await mountRibbon();
    m.el.scrollTop = 500;
    await frames(2);
    const now = vi.fn();
    m.ribbon.afterMeasure(now);
    expect(now).toHaveBeenCalledTimes(1);
    target!.style.display = "none";
    await frames(3);
    target!.style.display = "";
    let seen: number | undefined;
    m.ribbon.afterMeasure(() => (seen = m.el.scrollTop));
    expect(seen).toBeUndefined();
    await frames(2);
    expect(seen).toBe(500);
  });

  it("hidden before a pending rest runs, it keeps the left day when shown again", async () => {
    // A rest that ran hidden read `scrollLeft` 0 and re-anchored by −R (the whole-branch review).
    const m = await mountRibbon();
    m.el.scrollLeft += 2 * m.colW;
    await frames(2); // the scroll is seen (a swipe lasts many frames); its rest is still pending
    target!.style.display = "none";
    await new Promise((r) => setTimeout(r, 600));
    target!.style.display = "";
    await frames(3);
    await untilQuiet();
    expect(m.ribbon.leftDay()).toBe(START + 2);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);
    expect(alignment(m)).toBe(0);
  });

  it("the day always fills the grid: a zoom below the floor is raised to it and reported", async () => {
    const m = await mountRibbon();
    const floor = () => (m.el.clientHeight - m.axisTop()) / 1440;
    await m.setPxPerMin(0.25); // a zoom command, or a stored zoom from a smaller screen
    await frames(2);
    expect(m.px()).toBeCloseTo(floor(), 5);
    expect(zooms.at(-1)).toBeCloseTo(floor(), 5);
    expect(m.el.scrollHeight).toBe(m.el.clientHeight); // no empty band below midnight

    // A Ctrl+wheel zoom-out stops at the floor too.
    await m.setPxPerMin(1);
    const box = m.el.getBoundingClientRect();
    ctrl(true);
    for (let i = 0; i < 20; i++) {
      m.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 400, bubbles: true, cancelable: true }));
      await frames(1);
    }
    ctrl(false);
    expect(m.px()).toBeCloseTo(floor(), 5);
  });

  it("a taller box raises the zoom to the new floor and reports it", async () => {
    const m = await mountRibbon();
    expect(m.px()).toBe(1);
    target!.style.height = "2000px"; // the day at 1 px/min (1440 px) is now shorter than the grid
    await expect.poll(() => m.px()).toBeCloseTo((m.el.clientHeight - m.axisTop()) / 1440, 5);
    expect(m.px()).toBeGreaterThan(1);
    expect(zooms.at(-1)).toBeCloseTo(m.px(), 5);
    expect(m.el.scrollHeight).toBe(m.el.clientHeight);
  });

  it("the scroller never bounces vertically (the sticky rows would slide with a rubber band) and never chains to the page", async () => {
    const m = await mountRibbon("visibleWeek");
    const cs = getComputedStyle(m.el);
    expect(cs.overscrollBehaviorY).toBe("none");
    expect(cs.overscrollBehaviorX).toBe("contain");
  });

  it("a zoom that ends less than 300 ms before unmount is still reported", async () => {
    const m = await mountRibbon();
    const box = m.el.getBoundingClientRect();
    ctrl(true);
    m.el.dispatchEvent(new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 400, bubbles: true, cancelable: true }));
    await frames(2);
    const px = m.px();
    expect(px).toBeCloseTo(Math.exp(0.2), 5);
    expect(zooms).toEqual([]);
    await m.unmount();
    expect(zooms).toEqual([px]);
  });

  describe("the time axis (a hidden night)", () => {
    const night = (start: number, end: number, open = false) => axisOf({ hidden: true, start, end }, open);
    const body = (m: Mounted) => m.el.querySelector<HTMLElement>(".body")!;
    /** The client y of minute `min` on `axis` (the body's top plus the axis' y). */
    const clientY = (m: Mounted, axis: TimeAxis, min: number) => body(m).getBoundingClientRect().top + yAt(axis, min, m.px());

    it("off keeps today's body: no night class, no axis variables, the day 1440 minutes tall", async () => {
      for (const axis of [undefined, night(60, 420, true)]) {
        const m = await mountRibbon("dense", axis ? { axis } : {});
        expect(body(m).classList.contains("night")).toBe(false);
        expect(body(m).style.getPropertyValue("--vis-min")).toBe("");
        expect(body(m).style.getPropertyValue("--strips")).toBe("");
        expect(body(m).getBoundingClientRect().height).toBeCloseTo(1440 * m.px(), 3);
        await m.unmount();
        target?.remove();
      }
      // Collapsed and back to off: the class and the variables go again.
      const m = await mountRibbon("dense", { axis: night(60, 420) });
      expect(body(m).classList.contains("night")).toBe(true);
      expect(body(m).getBoundingClientRect().height).toBeCloseTo((1440 - 360) * m.px() + STRIP_PX, 3);
      await m.setAxis(IDENTITY);
      expect(body(m).classList.contains("night")).toBe(false);
      expect(body(m).style.getPropertyValue("--vis-min")).toBe("");
      expect(body(m).style.getPropertyValue("--strips")).toBe("");
      expect(body(m).getBoundingClientRect().height).toBeCloseTo(1440 * m.px(), 3);
    });

    it("the floor follows the axis: at the floor the day fills the grid, the night collapsed, open or off", async () => {
      for (const axis of [night(60, 420), night(1380, 420), night(60, 420, true), IDENTITY]) {
        const m = await mountRibbon("dense", { axis });
        await m.setPxPerMin(0.25);
        await frames(2);
        const grid = m.el.clientHeight - m.axisTop();
        expect(Math.abs(body(m).getBoundingClientRect().height - grid)).toBeLessThanOrEqual(1);
        expect(zooms.at(-1)).toBeCloseTo(m.px(), 5);
        await m.unmount();
        target?.remove();
      }
    });

    it("collapsing at the floor raises the zoom to the new floor", async () => {
      const m = await mountRibbon("dense", { axis: night(60, 420, true) });
      await m.setPxPerMin(0.25);
      await frames(2);
      const open = m.px();
      await m.setAxis(night(60, 420));
      await frames(2);
      expect(m.px()).toBeGreaterThan(open);
      expect(zooms.at(-1)).toBeCloseTo(m.px(), 5);
      expect(Math.abs(body(m).getBoundingClientRect().height - (m.el.clientHeight - m.axisTop()))).toBeLessThanOrEqual(1);
    });

    it("the first position: a minute inside a collapsed night puts the strip's top at a third of the grid", async () => {
      const axis = night(360, 540); // 06:00–09:00
      const m = await mountRibbon("dense", { axis, initialMinute: 450 });
      const third = (m.el.clientHeight - m.axisTop()) / 3;
      expect(Math.abs(m.el.scrollTop - (yAt(axis, 360, m.px()) - third))).toBeLessThanOrEqual(1);
      await m.unmount();
      target?.remove();
      // Outside the night, the minute itself, through the axis (one the day's end leaves room for).
      const m2 = await mountRibbon("dense", { axis, initialMinute: 840 });
      expect(Math.abs(m2.el.scrollTop - (yAt(axis, 840, m2.px()) - third))).toBeLessThanOrEqual(1);
    });

    it("an axis change keeps the strip's top in place when it is on screen", async () => {
      const open = night(600, 900, true); // 10:00–15:00
      const shut = night(600, 900);
      const m = await mountRibbon("dense", { axis: open });
      m.el.scrollTop = 200; // the night's top 400 px below the grid's top (collapsed, the day can still scroll there)
      await frames(2);
      const before = clientY(m, open, 600);
      await m.setAxis(shut);
      await frames(2);
      expect(Math.abs(clientY(m, shut, 600) - before)).toBeLessThanOrEqual(1);
      await m.setAxis(open);
      await frames(2);
      expect(Math.abs(clientY(m, open, 600) - before)).toBeLessThanOrEqual(1);
    });

    it("an axis change with the strip above the viewport keeps the first visible minute in place", async () => {
      const open = night(60, 420, true);
      const shut = night(60, 420);
      const m = await mountRibbon("dense", { axis: open });
      m.el.scrollTop = 600; // 10:00 at the grid's top
      await frames(2);
      const top = () => m.el.getBoundingClientRect().top + m.axisTop();
      await m.setAxis(shut);
      await frames(2);
      expect(Math.abs(clientY(m, shut, 600) - top())).toBeLessThanOrEqual(1);
      await m.setAxis(open);
      await frames(2);
      expect(Math.abs(clientY(m, open, 600) - top())).toBeLessThanOrEqual(1);
      // The grid's top on the strip itself: the strip's bottom edge (07:00) stays.
      await m.setAxis(shut);
      m.el.scrollTop = yAt(shut, 60, m.px()) + STRIP_PX / 2;
      await frames(2);
      const wake = clientY(m, shut, 420);
      await m.setAxis(open);
      await frames(2);
      expect(Math.abs(clientY(m, open, 420) - wake)).toBeLessThanOrEqual(1);
    });

    it("collapsing with the grid's top inside the open night keeps the first minute after it in place", async () => {
      const open = night(360, 540, true); // 06:00–09:00
      const shut = night(360, 540);
      const m = await mountRibbon("dense", { axis: open });
      m.el.scrollTop = 400; // 06:40 at the grid's top: the night's top above it, 09:00 140 px below it
      await frames(2);
      const wake = clientY(m, open, 540);
      await m.setAxis(shut);
      await frames(2);
      expect(Math.abs(clientY(m, shut, 540) - wake)).toBeLessThanOrEqual(1);
    });

    it("the range changed by sync keeps the first changed piece's top in place", async () => {
      const before = night(600, 900);
      const after = night(660, 900);
      const m = await mountRibbon("dense", { axis: before });
      m.el.scrollTop = 300;
      await frames(2);
      const y = clientY(m, before, 600);
      await m.setAxis(after);
      await frames(2);
      expect(Math.abs(clientY(m, after, 600) - y)).toBeLessThanOrEqual(1);
    });

    it("hidden, an axis change keeps the vertical position it shows again", async () => {
      const open = night(60, 420, true);
      const shut = night(60, 420);
      const m = await mountRibbon("dense", { axis: open });
      m.el.scrollTop = 600;
      await frames(2);
      target!.style.display = "none";
      await frames(3);
      await m.setAxis(shut);
      target!.style.display = "";
      await frames(3);
      expect(Math.abs(clientY(m, shut, 600) - (m.el.getBoundingClientRect().top + m.axisTop()))).toBeLessThanOrEqual(1);
    });
  });
});
