import { afterEach, describe, expect, it, vi } from "vitest";
import { localeWeekStart } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { indexedEngine, isoOf, mountCalendar, reactiveView, seedDays, today } from "../../../../test/calendar-harness";
import { CHROMIUM, expectNight, filled, LOAD_NIGHTS, named, type Night, seedBars, seedEvents, watch, withNight } from "../../../../test/calendar-load";
import { nextFrame } from "../../../../test/ribbon-harness";

// The real calendar under load (real `Card`s, per-day deriveds, `layoutDay`; up to 72 cards, or 10 cards and 37 events,
// on every day): what a jump, a zoom, a change of width, a drag and the night's opening may do to the page. Counted, never
// timed (ADR 0089): the days mounted, the cards touched, the writes. What the browser restyles for the same actions in the
// app is `e2e-auth/work.spec.ts`'s; frame times are `make perf`'s. Chromium only.
// Every case runs again with the night hidden (spec 2026-11-30 §10): the default 23:00–07:00 wraps midnight, so it is two
// strips, the most pieces a night has, and more than a quarter of the seeded cards lie wholly inside it. The jumps and the
// zoom run a third time with 23:30–00:30: two pieces, nearly every card drawn.

let unmount: (() => void) | undefined;
afterEach(() => {
  vi.useRealTimers();
  unmount?.();
  unmount = undefined;
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function jumps(perDay: number, barsPerDay = 0, eventsPerDay = 0, night: Night = false) {
  const now = today();
  const view = reactiveView({ view: "week" });
  const engine = indexedEngine([...seedDays(now - 80, now + 80, perDay), ...seedBars(now - 80, now + 80, barsPerDay)], seedEvents(now - 80, now + 80, eventsPerDay));
  const m = await mountCalendar(engine, view, await withNight(engine, night));
  unmount = m.unmount;
  await filled(m);
  expectNight(m.el, night);
  const home = weekStartDay(now, localeWeekStart());
  expect(m.leftDate()).toBe(isoOf(home));
  if (barsPerDay > 0) {
    // The lanes scroll (owner 2026-11-17): scrolled to their bottom, they stay scrolling through the jumps.
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    expect(lanes.classList.contains("scrolls")).toBe(true);
    lanes.scrollTop = lanes.scrollHeight;
    await filled(m);
  }

  view.scrollTo({ by: 5 });
  await filled(m);
  expect(m.leftDate()).toBe(isoOf(home + 35));
  const stopToday = watch(m.el);
  view.scrollTo({ today: true });
  await filled(m);
  const t = stopToday();
  expect(m.leftDate()).toBe(isoOf(home));

  const stopNext = watch(m.el);
  for (let i = 0; i < 3; i++) {
    view.scrollTo({ by: 1 });
    await pause(60);
  }
  await filled(m);
  const next = stopNext();
  expect(m.leftDate()).toBe(isoOf(home + 21));

  return { t, next };
}

/** The window is replaced once by the far jump and grows by the days it passes: no day is mounted twice, no card on screen is touched. */
function expectJumps({ t, next }: Awaited<ReturnType<typeof jumps>>, barsPerDay: number) {
  const cards = (touched: string[]) => touched.filter((x) => !x.includes(" in bar-"));
  expect(t.days).toBe(21);
  expect(cards(t.touched)).toEqual([]);
  expect(next.days).toBe(21);
  expect(cards(next.touched)).toEqual([]);
  // A bar's place is counted from the window's first day, so each day that joins the window moves every bar kept.
  expect(t.touched.length + next.touched.length).toBeLessThanOrEqual(barsPerDay * 700);
}

describe("jumps and zoom", () => {
  for (const night of LOAD_NIGHTS) {
    it.runIf(CHROMIUM).each([
      ["10 cards a day", 10, 0, 0],
      ["500 cards a week", 72, 0, 0],
      ["10 cards and 6 all-day bars a day, the lanes scrolled", 10, 6, 0],
      ["10 cards and 37 events a day (6 000 events)", 10, 0, 37],
    ] as const)(named("%s: `t` from 35 days away and → ×3 mount each day once", night), async (_, cards, bars, events) => {
      expectJumps(await jumps(cards, bars, events, night), bars);
    });

    it.runIf(CHROMIUM)(named("10 cards a day: a zoom 1 → 4 → the floor touches no card and is persisted once", night), async () => {
      const now = today();
      const view = reactiveView({ view: "week" });
      const engine = indexedEngine(seedDays(now - 30, now + 30, 10));
      const m = await mountCalendar(engine, view, await withNight(engine, night));
      unmount = m.unmount;
      await filled(m);
      expectNight(m.el, night);
      const persisted: number[] = [];
      const set = view.setPxPerMin;
      view.setPxPerMin = (px) => (persisted.push(px), set(px));
      const body = m.el.querySelector<HTMLElement>(".body")!;
      const px = () => parseFloat(body.style.getPropertyValue("--px-per-min"));
      const box = m.el.getBoundingClientRect();
      const wheel = (deltaY: number) =>
        m.el.dispatchEvent(
          new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 400, bubbles: true, cancelable: true }),
        );
      const stop = watch(m.el);
      // The end of a zoom is a pause: on a stopped clock a slow frame is not one.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      while (px() < 4) {
        wheel(-16);
        await nextFrame();
      }
      // Out until the scale stops falling: the floor (the day fills the grid).
      for (let same = 0; same < 5; ) {
        const was = px();
        wheel(16);
        await nextFrame();
        same = px() < was ? 0 : same + 1;
      }
      // The day fills the grid: a collapsed night's strips keep their height, its visible minutes share the rest.
      const strips = Number(body.style.getPropertyValue("--strips") || 0) * (parseFloat(getComputedStyle(body).getPropertyValue("--night-strip")) || 0);
      const floor = Math.max(0.25, (m.el.clientHeight - body.offsetTop - strips) / Number(body.style.getPropertyValue("--vis-min") || 1440));
      expect(persisted).toEqual([]);
      vi.advanceTimersByTime(2000);
      expect(persisted).toHaveLength(1);
      expect(persisted[0]).toBeCloseTo(floor, 5);
      expect(view.pxPerMin).toBeCloseTo(floor, 5);
      expect(px()).toBeCloseTo(floor, 5);
      expect(stop().touched).toEqual([]);
    });
  }
});

// A width change (the shell's sidebar resize; ADR 0075): only the canvas' width is px, the day boxes are placed in % of it,
// so the columns narrow in place and no card is touched.
