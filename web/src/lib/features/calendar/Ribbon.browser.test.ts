import { describe, expect, it, onTestFinished, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { CANVAS_RADIUS, EDGE_PX } from "../../model/ribbon";
import { axisOf, minuteAt, STRIP_PX, yAt } from "../../model/time-axis";
import { HAS_GESTURE_EVENT } from "./platform";
import {
  alignment,
  CARDS_PER_DAY,
  DAYS,
  expectAt,
  frames,
  freeScroll,
  installRibbonHarness,
  mountRibbon,
  offEdge,
  recordFrames,
  restLefts,
  rests,
  START,
  target,
  untilQuiet,
} from "../../../../test/ribbon-harness";

// The ribbon gate's correctness criteria (spec M3a §9.1: 3-5) in Chromium and WebKit; what a scroll and a zoom cost is
// counted in `e2e-auth/work.spec.ts`.
// Split with `RibbonBehavior.browser.test.ts` and `RibbonGestureApi.browser.test.ts` for parallel runs.

installRibbonHarness();

/** Ctrl down or up (WebKit attaches the zoom's wheel listener only while Ctrl or ⌘ is held). */
const ctrl = (down: boolean) =>
  window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Control", ctrlKey: down, bubbles: true }));

describe("Ribbon gate", () => {
  it("mounts a week of 1400 px with the start day on the left and 72 cards on every rendered day", async () => {
    const m = await mountRibbon();
    expect(m.colW).toBeGreaterThan(150);
    expect(m.ribbon.leftDay()).toBe(START);
    expectAt(m.el.scrollLeft, CANVAS_RADIUS * m.colW);
    // The visible week plus one week on each side is rendered. The window grows by a day on each side per frame after
    // the mount, which `untilQuiet` does not wait for: a loaded runner (Linux CI) reads it mid-growth.
    await expect.poll(() => m.el.querySelectorAll(".column").length, { timeout: 5000 }).toBe(3 * DAYS);
    expect(m.date(START - DAYS)).not.toBeNull();
    expect(m.col(START + 2 * DAYS - 1)).not.toBeNull();
    expect(m.el.querySelectorAll(".card")).toHaveLength(3 * DAYS * CARDS_PER_DAY);
    const scroller = m.el.getBoundingClientRect();
    const startLeft = m.date(START)!.getBoundingClientRect().left;
    expect(startLeft - scroller.left).toBeCloseTo(m.el.clientWidth - DAYS * m.colW, 1); // right of the gutter
  });

  it("(3) the date row never misaligns from the grid while scrolling", async () => {
    const m = await mountRibbon();
    const gaps: number[] = [];
    const stop = recordFrames(() => gaps.push(alignment(m)));
    await freeScroll(m.el, 10.4 * m.colW, 60);
    await untilQuiet();
    m.ribbon.scrollToDay(m.ribbon.leftDay() - DAYS, true);
    await untilQuiet();
    stop();
    expect(m.ribbon.leftDay()).not.toBe(START);
    expect(gaps.length).toBeGreaterThan(40);
    expect(Math.max(...gaps)).toBe(0);
  });

  it("(4) re-anchoring after a long scroll keeps the left day and its pixel offset", async () => {
    const m = await mountRibbon();
    // The state at each scroll end, taken in the capture phase: before the ribbon's own rest.
    const ends: { day: number; left: number; index: string }[] = [];
    target!.addEventListener(
      "scrollend",
      () => {
        const day = m.ribbon.leftDay();
        const left = m.date(day)!.getBoundingClientRect().left;
        ends.push({ day, left, index: m.col(day)!.style.getPropertyValue("--day-index") });
      },
      { capture: true },
    );
    const before = rests;
    await freeScroll(m.el, 250 * m.colW + m.colW / 4, 50);
    // The rest itself: between the scroll's end and the settle's first scroll event lie the rest's timer and a frame,
    // which a loaded machine can stretch past `untilQuiet`'s 300 ms; then the quiet after it.
    await expect.poll(() => rests, { timeout: 3000 }).toBeGreaterThan(before);
    await untilQuiet();
    // The last scroll end before a re-anchoring: the left day far from the origin.
    const far = ends.findLast((e) => e.index !== String(CANVAS_RADIUS));
    expect(far).toBeDefined();
    expect(far!.day).toBe(START + 250);
    expect(Number(far!.index) - CANVAS_RADIUS).toBeGreaterThan(CANVAS_RADIUS / 2);
    // After the rest: the same left day at the same pixel, the origin moved onto it, and the
    // scroll is back at the canvas' middle column.
    const day = m.ribbon.leftDay();
    expect(day).toBe(far!.day);
    expectAt(m.date(day)!.getBoundingClientRect().left, far!.left);
    expect(m.col(day)!.style.getPropertyValue("--day-index")).toBe(String(CANVAS_RADIUS));
    expectAt(m.el.scrollLeft, CANVAS_RADIUS * m.colW);
    expect(alignment(m)).toBe(0);
  });

  it("(5a) zoom keeps the minute under the pointer in place", async () => {
    const m = await mountRibbon();
    m.el.scrollTop = 700 - 500 + m.axisTop(); // minute 700 under the pointer, 500 px below the top
    await frames(2);
    const box = m.el.getBoundingClientRect();
    const y = box.top + 500;
    const minuteAt = () => (m.el.scrollTop + 500 - m.axisTop()) / m.px();
    const before = minuteAt();
    ctrl(true);
    // In and out again (1.8 → 0.67 px/min), staying where the day is taller than the scroller: at
    // a smaller scale the whole day fits and the scroll is clamped at the top.
    for (const deltaY of [-20, -20, -20, 30, 30, 30, 10]) {
      m.el.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + 600, clientY: y, bubbles: true, cancelable: true }));
      await frames(2);
      expect(Math.abs(minuteAt() - before)).toBeLessThanOrEqual(1);
    }
    expect(m.px()).toBeCloseTo(Math.exp(-0.4), 5);
  });

  describe("zoom anchors through the axis (a collapsed night, 01:00–07:00)", () => {
    const night = axisOf({ hidden: true, start: 60, end: 420 }, false);
    const wheelAt = (m: Awaited<ReturnType<typeof mountRibbon>>, clientY: number, deltaY: number) => {
      const box = m.el.getBoundingClientRect();
      m.el.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + 600, clientY, bubbles: true, cancelable: true }));
    };

    it("a pointer below the strip keeps its minute", async () => {
      const m = await mountRibbon("dense", { axis: night });
      const offset = 500; // the pointer, px below the scroller's top
      m.el.scrollTop = yAt(night, 900, m.px()) + m.axisTop() - offset; // 15:00 under the pointer
      await frames(2);
      const y = m.el.getBoundingClientRect().top + offset;
      const minute = () => minuteAt(night, m.el.scrollTop + offset - m.axisTop(), m.px()).minute;
      const before = minute();
      expect(Math.abs(before - 900)).toBeLessThanOrEqual(1);
      ctrl(true);
      // In and out again, staying above the floor (the day taller than the grid).
      for (const deltaY of [-20, -20, -20, 20, 20]) {
        wheelAt(m, y, deltaY);
        await frames(2);
        expect(Math.abs(minute() - before)).toBeLessThanOrEqual(1);
      }
      ctrl(false);
      expect(m.px()).toBeCloseTo(Math.exp(0.2), 5);
    });

    it("a pointer on the strip keeps the strip under it (the strip does not scale)", async () => {
      const m = await mountRibbon("dense", { axis: night });
      m.el.scrollTop = 0;
      await frames(2);
      const offset = m.axisTop() + yAt(night, 60, m.px()) + STRIP_PX / 2; // the strip's middle
      const box = m.el.getBoundingClientRect();
      const y = box.top + offset;
      /** Px from the strip's top down to the pointer. */
      const into = () => m.el.scrollTop + offset - m.axisTop() - yAt(night, 60, m.px());
      ctrl(true);
      for (const deltaY of [-20, -20, -20, 20]) {
        wheelAt(m, y, deltaY);
        await frames(2);
        expect(Math.abs(into() - STRIP_PX / 2)).toBeLessThanOrEqual(1);
        expect(m.ribbon.pointAt(box.left + 600, y)).toMatchObject({ area: "grid", nightPiece: 0 });
      }
      ctrl(false);
      expect(m.px()).toBeGreaterThan(1);
    });
  });

  it("a wheel listener blocks scrolling only while Ctrl is held where a pinch is a gesture event (WebKit)", async () => {
    // A non-passive wheel listener on the scroller sends every trackpad scroll through Safari's main
    // thread, where its snapping fights the momentum (jerky; the owner's Safari check). WebKit pinches
    // with `gesture*` events; Chromium with a Ctrl+wheel that no key press announces.
    const m = await mountRibbon();
    const box = m.el.getBoundingClientRect();
    const wheel = () => {
      const e = new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 500, bubbles: true, cancelable: true });
      m.el.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const webkit = "GestureEvent" in globalThis;
    // Ctrl held (a mouse's Ctrl+wheel): both zoom, and the page does not.
    ctrl(true);
    let before = m.px();
    expect(wheel()).toBe(true);
    await frames(2);
    expect(m.px()).toBeGreaterThan(before);
    // Ctrl released: WebKit has no wheel listener left; Chromium keeps it (its pinch).
    ctrl(false);
    before = m.px();
    expect(wheel()).toBe(!webkit);
    await frames(2);
    expect(m.px() > before).toBe(!webkit);
  });

  it("(5b) a free scroll settles on a day edge: WebKit by CSS snap, Chromium in JS at the rest, with one onrest at the edge", async () => {
    const m = await mountRibbon();
    // Chromium's snap animation replaces the momentum and a touch does not stop it (owner's Chrome
    // check): no CSS snap there, and no snap areas at all.
    expect(getComputedStyle(m.el).scrollSnapType).toBe(HAS_GESTURE_EVENT ? "x mandatory" : "none");
    if (!HAS_GESTURE_EVENT) expect(m.el.querySelectorAll(".snap")).toHaveLength(0);
    const start = m.el.scrollLeft;
    const before = restLefts.length;
    // A real wheel scroll of 2.4 days. WebKit settles on the next edge; Chromium too when the scroll
    // ends within 50 ms of its wheel (a caught fling to the settle, which goes on in its direction),
    // else on the nearest.
    await userEvent.wheel(m.el, { delta: { x: Math.round(2.4 * m.colW) } });
    await untilQuiet();
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);
    if (HAS_GESTURE_EVENT) {
      expect(m.el.scrollLeft).not.toBe(start);
    } else {
      expect([2, 3]).toContain(Math.round((m.el.scrollLeft - start) / m.colW));
      expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
    }
    expect(alignment(m)).toBe(0);
  });

  it.runIf(!HAS_GESTURE_EVENT)("(5b) a free scroll that ends mid-column settles on the nearest day edge, one onrest at the edge", async () => {
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const before = restLefts.length;
    await freeScroll(m.el, 2.4 * m.colW, 12);
    expect(offEdge(m)).toBeGreaterThan(EDGE_PX);
    await untilQuiet();
    expectAt(m.el.scrollLeft, start + 2 * m.colW);
    expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
    expect(m.ribbon.leftDay()).toBe(START + 2);
    expect(alignment(m)).toBe(0);
  });

  it.runIf(!HAS_GESTURE_EVENT)("a scroll during the settle takes over: it settles on the edge nearest to where that scroll rests", async () => {
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const before = restLefts.length;
    await freeScroll(m.el, 2.4 * m.colW, 12);
    const landed = m.el.scrollLeft;
    // The settle starts at the rest: the scroll moves back toward day 2's edge.
    for (let i = 0; i < 120 && m.el.scrollLeft === landed; i++) await frames(1);
    expect(m.el.scrollLeft).toBeLessThan(landed);
    expect(m.el.scrollLeft).toBeGreaterThan(start + 2 * m.colW);
    await freeScroll(m.el, 0.9 * m.colW, 6);
    const rested = m.el.scrollLeft; // between 2.9 and 3.3 days
    await untilQuiet();
    expectAt(m.el.scrollLeft, Math.round(rested / m.colW) * m.colW);
    expectAt(m.el.scrollLeft, start + 3 * m.colW);
    expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
    expect(alignment(m)).toBe(0);
  });

  /** Waits until the ribbon leaves `at` (a settle has begun: it starts slowly, a few frames before it shows). */
  const leaves = async (el: HTMLElement, at: number) => {
    for (let i = 0; i < 240 && Math.abs(el.scrollLeft - at) < 1; i++) await frames(1);
    expect(Math.abs(el.scrollLeft - at)).toBeGreaterThanOrEqual(1);
  };

  it.runIf(!HAS_GESTURE_EVENT)("a settle leaves slowly and arrives slowly, without a step back (owner 2026-12-22: it jerked)", async () => {
    const m = await mountRibbon();
    // The glide's clock goes 16 ms a frame: a loaded machine that draws few frames plays the same glide, only later.
    let clock = performance.now();
    let ticking = 0;
    const tick = () => {
      clock += 16;
      ticking = requestAnimationFrame(tick);
    };
    tick();
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    onTestFinished(() => {
      cancelAnimationFrame(ticking);
      now.mockRestore();
    });
    const from = m.el.scrollLeft + Math.round(0.4 * m.colW);
    m.el.scrollLeft = from;
    await leaves(m.el, from);
    const at: number[] = [from, m.el.scrollLeft];
    const edge = from - Math.round(0.4 * m.colW);
    while (Math.abs(m.el.scrollLeft - edge) > 1 && at.length < 240) {
      await frames(1);
      at.push(m.el.scrollLeft);
    }
    const steps = at.slice(1).map((x, i) => at[i]! - x);
    for (const s of steps) expect(s).toBeGreaterThanOrEqual(0); // only toward the edge
    // The middle is the fast part, both ends are slow.
    const third = Math.floor(steps.length / 3);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    expect(third).toBeGreaterThan(2);
    expect(sum(steps.slice(third, 2 * third))).toBeGreaterThan(sum(steps.slice(0, third)));
    expect(sum(steps.slice(third, 2 * third))).toBeGreaterThan(sum(steps.slice(-third)));
  });

  it("free scroll (`snap` off) stays where it stops, keeps its place at a new width, and rests once; turned back on it goes to the nearest day", async () => {
    const m = await mountRibbon("dense", { snap: false });
    const before = restLefts.length;
    const at = m.el.scrollLeft + Math.round(1.4 * m.colW);
    m.el.scrollLeft = at;
    await untilQuiet();
    expect(Math.abs(m.el.scrollLeft - at)).toBeLessThanOrEqual(1);
    expect(restLefts).toHaveLength(before + 1);
    const part = () => (m.el.scrollLeft / m.colWNow()) % 1;
    expect(part()).toBeCloseTo(0.4, 1);
    const day = m.ribbon.leftDay();
    target!.style.width = "1000px";
    await expect.poll(() => m.colWNow()).toBeLessThan(m.colW);
    await untilQuiet();
    expect(m.ribbon.leftDay()).toBe(day);
    expect(part()).toBeCloseTo(0.4, 1);
    await m.setSnap(true);
    await expect.poll(() => offEdge(m), { timeout: 3000 }).toBeLessThanOrEqual(EDGE_PX);
    await untilQuiet();
    expect(m.ribbon.leftDay()).toBe(day); // 0.4 past its edge: the nearest one
  });

  it.runIf(!HAS_GESTURE_EVENT)("a fling caught by fingers on the trackpad settles soon, on the next edge in its direction; a momentum that ran out, or a fast wheel long before, on the nearest edge after the idle delay", async () => {
    const m = await mountRibbon();
    /**
     * Scrolls `frac` of a day off the edge after a wheel of `dx` px (at the scroll's `scrollend`, in
     * its capture phase: the last momentum wheel right before a touch; `early`: 100 ms before the
     * scroll) and returns the delay of the timer the settle came from and where it ended, in px from that edge.
     */
    const settle = async (frac: number, dx: number, early = false) => {
      await untilQuiet();
      const edge = m.el.scrollLeft;
      const wheel = () => m.el.dispatchEvent(new WheelEvent("wheel", { deltaX: dx, bubbles: true }));
      let ends = 0;
      const onEnd = (e: Event) => {
        if (e.target !== m.el || ++ends > 1) return;
        if (!early) wheel();
      };
      window.addEventListener("scrollend", onEnd, { capture: true });
      if (early) {
        wheel();
        await new Promise((r) => setTimeout(r, 100));
      }
      // The first timer with a delay that runs out from here on is the rest's.
      const delays: number[] = [];
      const setTimer = window.setTimeout.bind(window);
      const timers = vi.spyOn(window, "setTimeout").mockImplementation(((run: () => void, ms = 0) => setTimer(() => (ms > 0 && delays.push(ms), run()), ms)) as typeof window.setTimeout);
      m.el.scrollLeft = edge + Math.round(frac * m.colW);
      await leaves(m.el, m.el.scrollLeft);
      timers.mockRestore();
      // The settle's own end: a loaded machine sends its `scrollend` late, and the next scroll would take it for its own.
      await expect.poll(() => ends, { timeout: 3000 }).toBeGreaterThan(1);
      window.removeEventListener("scrollend", onEnd, { capture: true });
      await untilQuiet();
      return { delay: delays[0]!, to: m.el.scrollLeft - edge };
    };
    // A caught fling past the nearest edge goes on to the next one in its direction (a long fast
    // scroll is a run of caught swipes: pulled back to the nearest edge, it jerks), either way.
    // (In px from the edge the scroll was on, a day's edge being within `EDGE_PX` of where it is stored, ADR 0075.)
    const on = await settle(0.4, 45);
    expectAt(on.to, m.colW);
    const back = await settle(0.6, -45);
    expectAt(back.to, 0);
    // Toward the nearest edge, that one.
    expectAt((await settle(0.4, -45)).to, 0);
    const out = await settle(0.4, 1);
    expectAt(out.to, 0);
    const old = await settle(0.4, 45, true);
    expect(old.delay).toBe(out.delay);
    expectAt(old.to, 0);
    // The caught ones do not wait for the idle delay.
    for (const caught of [on, back]) expect(caught.delay).toBeLessThan(out.delay);
  });

  it.runIf(!HAS_GESTURE_EVENT)("a wheel during a settle stops it where it is; the rest then settles on the nearest edge", async () => {
    // The next swipe of a long fast scroll must not wait for the settle, nor fight it.
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const before = restLefts.length;
    const off = start + Math.round(0.55 * m.colW);
    m.el.scrollLeft = off;
    await leaves(m.el, off);
    // Vertical: it scrolls nothing sideways, so where the ribbon holds is where the settle stopped.
    m.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 3, bubbles: true }));
    const held = m.el.scrollLeft;
    await frames(4); // well before the next rest, 150 ms after
    expect(m.el.scrollLeft).toBe(held);
    expect(held).toBeGreaterThan(off);
    expect(held).toBeLessThan(start + m.colW);
    await untilQuiet();
    expectAt(m.el.scrollLeft, start + m.colW);
    expect(restLefts.slice(before)).toEqual([m.el.scrollLeft]);
    expect(alignment(m)).toBe(0);
  });

  it.runIf(!HAS_GESTURE_EVENT)("a gesture that begins during a settle holds the ribbon where it is; its release settles", async () => {
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const off = start + Math.round(0.45 * m.colW);
    m.el.scrollLeft = off;
    await leaves(m.el, off);
    const release = m.ribbon.hold();
    const held = m.el.scrollLeft;
    await frames(4);
    expect(m.el.scrollLeft).toBe(held);
    release();
    await untilQuiet();
    expectAt(m.el.scrollLeft, start);
  });

  it.runIf(!HAS_GESTURE_EVENT)("a scroll that came to rest while the settle waited for a frame settles too (it stayed between two days)", async () => {
    const m = await mountRibbon();
    await untilQuiet();
    const start = m.el.scrollLeft;
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
    // A busy machine: no frame comes for a while, timers and scroll events do.
    const waiting: FrameRequestCallback[] = [];
    const held = vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => -waiting.push(run));
    m.el.scrollLeft = start + Math.round(0.45 * m.colW);
    await pause(400); // its rest has begun the settle
    m.el.scrollLeft = start + Math.round(0.3 * m.colW);
    await pause(400); // and this scroll's rest has met it
    held.mockRestore();
    for (const run of waiting) run(performance.now());
    await untilQuiet();
    expectAt(m.el.scrollLeft, start);
  });

  it.runIf(!HAS_GESTURE_EVENT)("a jump during a settle wins", async () => {
    const m = await mountRibbon();
    const start = m.el.scrollLeft;
    const off = start + Math.round(0.45 * m.colW);
    m.el.scrollLeft = off;
    await leaves(m.el, off);
    m.ribbon.scrollToDay(m.ribbon.leftDay() + 2, false);
    await untilQuiet();
    expectAt(m.el.scrollLeft, start + 2 * m.colW);
    expect(alignment(m)).toBe(0);
  });

  it("a vertical scroll neither settles nor rests", async () => {
    const m = await mountRibbon();
    const left = m.el.scrollLeft;
    const before = rests;
    const scrollTo = vi.spyOn(m.el, "scrollTo");
    m.el.scrollTop = 300;
    await frames(2);
    await untilQuiet();
    expect(m.el.scrollTop).toBe(300);
    expect(m.el.scrollLeft).toBe(left);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(rests).toBe(before);
  });
});
