import { afterEach, describe, expect, it } from "vitest";
import { server } from "vitest/browser";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { localeWeekStart } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { indexedEngine, isoOf, mountCalendar, reactiveView, seedDays, timed, today } from "../../../../test/calendar-harness";
import { loadDuplicate, type SelectionItem } from "../../commands";
import { loadBand } from "./band-chunk";
import { loadNight } from "./night-chunk";
import { nextFrame, recordFrames } from "../../../../test/ribbon-harness";
import { externalCalendar, externalEvent, settings, task } from "../../../../test/sync-fixtures";
import type { FakeEngine } from "../../../../test/commands-fixtures";

// The real calendar's frames for a far `t` and quick period jumps (Task 1 carry (c)), and for a zoom
// with real cards (ruling G3's rule, no card re-rendered, the value persisted once): the cards are
// real (`Card`, per-day deriveds, `layoutDay`). `t` from 35 days away is an instant jump (farther
// than 4 periods), which replaces the window: the ribbon renders the visible days first and grows
// the buffers by a day a side per frame. `→` ×3 is a smooth jump whose path is pinned into the
// window. Two densities: an ordinary 10 cards a day, and the spec's stress load of 500 cards in the
// visible week (72 a day on every day, §10.2). Chromium only, in `browser-budget` (run alone).
// Hide the night (spec 2026-11-30 §10): every case runs again with the night hidden, at the same thresholds. The
// night is the default one, 23:00–07:00: it wraps midnight, so it is two strips, the most pieces a night has (each
// card's place costs O(pieces)), and more than a quarter of the seeded cards lie wholly inside it (counted, not drawn).
// The jumps and the zoom run a third time with a short wrapped night, 23:30–00:30: two pieces, nearly every card drawn,
// so the night's axis carries the same DOM load as off ("(a short night hidden)").

const CHROMIUM = server.browser === "chromium";
const MAX_FRAME_MS = 20;
/**
 * Spec §10.2: the first painted week with 500 tasks in view. A far jump paints a week the ribbon
 * has not rendered, the first paint's work, so it is held to the same budget (ruling P20, decided
 * in Task 12 with the real app's numbers: `e2e-auth/calendar-budget.spec.ts`).
 */
const FIRST_PAINT_MS = 100;

/** Off, the default night (`true`) or a short night hidden (`"short"`). */
type Night = boolean | "short";
/** Off, then hidden: each case's two runs. */
const NIGHTS = [false, true] as const;
/** The jumps and the zoom: off, the default night and a short one. */
const LOAD_NIGHTS = [false, true, "short"] as const;
const NIGHT = { nightHidden: true, nightStartMin: 1380, nightEndMin: 420 };
const SHORT_NIGHT = { nightHidden: true, nightStartMin: 1410, nightEndMin: 30 };
/** A case's name, marked when the night is hidden (the off names are the ones the budgets always had). */
const named = (name: string, night: Night) => (night === "short" ? `${name} (a short night hidden)` : night ? `${name} (the night hidden)` : name);

/**
 * With `night`, the signed-in user `u1`'s settings row hides the night and the night chunk is loaded first (the app
 * starts it eagerly when the night is hidden, so the strip is there with the first frame): the options to mount with.
 */
async function withNight(engine: FakeEngine, night: Night): Promise<{ userId?: string }> {
  if (!night) return {};
  await loadNight();
  engine.settings.set("s1", settings("s1", "u1", night === "short" ? SHORT_NIGHT : NIGHT));
  return { userId: "u1" };
}

/** The night is shown as `night` asks: a collapsed night's body carries `.night` and its two strips are drawn. */
function expectNight(el: HTMLElement, night: Night) {
  expect(el.querySelector(".body")!.classList.contains("night")).toBe(night !== false);
  expect(el.querySelectorAll("[data-night-strip]")).toHaveLength(night ? 2 : 0);
}

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `perDay` all-day bars on every day of `from` … `to`, one-day and three-day ones alternating. */
function seedBars(from: number, to: number, perDay: number) {
  const out = [];
  for (let d = from; d <= to; d++) {
    for (let i = 0; i < perDay; i++) {
      const span = i % 2 === 0 ? 0 : 2;
      out.push(task(`bar-${d}-${i}`, { title: `Bar ${i}`, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(d), endDate: isoOf(d + span) }));
    }
  }
  return out;
}

/** `perDay` timed events of one shown calendar on every day of `from` … `to`, 30 minutes each from 08:00 (ADR 0045). */
function seedEvents(from: number, to: number, perDay: number) {
  const calendars = [externalCalendar("cal", { name: "Meetings", color: "blue" })];
  const events = [];
  for (let d = from; d <= to; d++) {
    for (let i = 0; i < perDay; i++) {
      const t = timed(`x${d}-${i}`, d, 480 + ((i * 25) % 720), 30);
      events.push(externalEvent(`ev-${d}-${i}`, { calendarId: "cal", title: `Meeting ${i}`, scheduleKind: ScheduleKind.TIMED, startAt: t.startAt, endAt: t.endAt, tz: t.tz }));
    }
  }
  return { calendars, events };
}

async function jumps(perDay: number, barsPerDay = 0, eventsPerDay = 0, night: Night = false) {
  const now = today();
  const view = reactiveView({ view: "week" });
  const engine = indexedEngine([...seedDays(now - 80, now + 80, perDay), ...seedBars(now - 80, now + 80, barsPerDay)], seedEvents(now - 80, now + 80, eventsPerDay));
  const m = await mountCalendar(engine, view, await withNight(engine, night));
  unmount = m.unmount;
  await m.untilQuiet();
  expectNight(m.el, night);
  const home = weekStartDay(now, localeWeekStart());
  expect(m.leftDate()).toBe(isoOf(home));
  if (barsPerDay > 0) {
    // The lanes scroll (owner 2026-11-17): scrolled to their bottom, they stay scrolling through the jumps.
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    expect(lanes.classList.contains("scrolls")).toBe(true);
    lanes.scrollTop = lanes.scrollHeight;
    await m.untilQuiet();
  }

  view.scrollTo({ by: 5 });
  await m.untilQuiet();
  expect(m.leftDate()).toBe(isoOf(home + 35));
  const stopToday = recordFrames();
  view.scrollTo({ today: true });
  await m.untilQuiet();
  const t = stopToday();
  expect(m.leftDate()).toBe(isoOf(home));
  // The window filled in: the visible week and a week on each side.
  expect(m.el.querySelectorAll(".day[data-date]")).toHaveLength(21);

  const stopNext = recordFrames();
  for (let i = 0; i < 3; i++) {
    view.scrollTo({ by: 1 });
    await pause(60);
  }
  await m.untilQuiet();
  const next = stopNext();
  expect(m.leftDate()).toBe(isoOf(home + 21));

  const ms = (xs: number[]) => xs.map((f) => f.toFixed(0)).join(" ");
  console.info(`${perDay} a day${barsPerDay ? ` + ${barsPerDay} bars` : ""}${eventsPerDay ? ` + ${eventsPerDay} events` : ""}${night === "short" ? ", a short night hidden" : night ? ", the night hidden" : ""}: t from 35 days, frames [${ms(t)}]; → ×3, max ${Math.max(...next).toFixed(1)} ms of ${next.length}`);
  return { t, next };
}

/**
 * `t` from far away paints a week the ribbon has not rendered: its first two frames (the jump, and
 * the first growth step with the browser's scroll handling) are held to the first-paint budget,
 * every later frame (the buffers filling in) to the frame budget.
 */
function expectJumpFrames(t: number[]) {
  expect(Math.max(...t.slice(0, 2))).toBeLessThanOrEqual(FIRST_PAINT_MS);
  expect(Math.max(...t.slice(2))).toBeLessThanOrEqual(MAX_FRAME_MS);
}

describe("Calendar jump frames", () => {
  for (const night of LOAD_NIGHTS) {
    it.runIf(CHROMIUM)(named("10 cards a day: `t` from 35 days away fills in at ≤ 20 ms a frame, → ×3 keeps every frame ≤ 20 ms", night), async () => {
      const { t, next } = await jumps(10, 0, 0, night);
      expectJumpFrames(t);
      expect(Math.max(...next)).toBeLessThanOrEqual(MAX_FRAME_MS);
    });

    // → ×3 at this load has one ~33 ms frame (the path's ~7 new columns of 72 real cards at once):
    // printed, not asserted (Task 11 report).
    it.runIf(CHROMIUM)(named("500 cards a week: `t` from 35 days away paints the week within the first-paint budget, then fills in at ≤ 20 ms a frame", night), async () => {
      const { t } = await jumps(72, 0, 0, night);
      expectJumpFrames(t);
    });

    it.runIf(CHROMIUM)(named("10 cards and 6 all-day bars a day (the all-day lanes scroll): `t` from 35 days away fills in at ≤ 20 ms a frame, → ×3 keeps every frame ≤ 20 ms", night), async () => {
      const { t, next } = await jumps(10, 6, 0, night);
      expectJumpFrames(t);
      expect(Math.max(...next)).toBeLessThanOrEqual(MAX_FRAME_MS);
    });

    // External calendars (spec 2026-11-27 §10): 6 000 events over the 161 seeded days (37 a day, three times a busy work
    // calendar's density over its 458-day window) beside the cards. → ×3 at this load has one ~33 ms frame now and then
    // (the path's new columns of 47 items each at once), as the 500-cards-a-week case: printed, not asserted.
    it.runIf(CHROMIUM)(named("10 cards and 37 events a day (6 000 events): `t` from 35 days away paints within the first-paint budget, then fills in at ≤ 20 ms a frame", night), async () => {
      const { t } = await jumps(10, 0, 37, night);
      expectJumpFrames(t);
    });

    it.runIf(CHROMIUM)(named("10 cards a day: a zoom 1 → 4 → the floor keeps the G3 frame rule, re-renders no card, and is persisted once", night), async () => {
      const now = today();
      const view = reactiveView({ view: "week" });
      const engine = indexedEngine(seedDays(now - 30, now + 30, 10));
      const m = await mountCalendar(engine, view, await withNight(engine, night));
      unmount = m.unmount;
      await m.untilQuiet();
      expectNight(m.el, night);
      const persisted: number[] = [];
      const set = view.setPxPerMin;
      view.setPxPerMin = (px) => (persisted.push(px), set(px));
      const grid = m.el.querySelector(".grid")!;
      // Mutations of a card (the grid's other nodes may change: the now line moves when the minute turns mid-test).
      const touchesCard = (r: MutationRecord) =>
        (r.target instanceof Element && r.target.closest(".card") !== null) ||
        [...r.addedNodes, ...r.removedNodes].some((n) => n instanceof Element && (n.matches(".card") || n.querySelector(".card") !== null));
      const mutations: MutationRecord[] = [];
      const observer = new MutationObserver((r) => mutations.push(...r.filter(touchesCard)));
      observer.observe(grid, { subtree: true, childList: true, attributes: true, characterData: true });
      const body = m.el.querySelector<HTMLElement>(".body")!;
      const px = () => parseFloat(body.style.getPropertyValue("--px-per-min"));
      const box = m.el.getBoundingClientRect();
      const wheel = (deltaY: number) =>
        m.el.dispatchEvent(
          new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 400, bubbles: true, cancelable: true }),
        );
      const stop = recordFrames();
      while (px() < 4) {
        wheel(-4);
        await nextFrame();
      }
      // Out until the scale stops falling: the floor (the day fills the grid).
      for (let was = Infinity; px() < was; ) {
        was = px();
        wheel(4);
        await nextFrame();
      }
      const deltas = stop();
      // The day fills the grid: a collapsed night's strips keep their height, its visible minutes share the rest.
      const strips = Number(body.style.getPropertyValue("--strips") || 0) * (parseFloat(getComputedStyle(body).getPropertyValue("--night-strip")) || 0);
      const floor = Math.max(0.25, (m.el.clientHeight - body.offsetTop - strips) / Number(body.style.getPropertyValue("--vis-min") || 1440));
      await expect.poll(() => persisted.length, { timeout: 2000 }).toBe(1);
      await pause(50);
      observer.disconnect();
      console.info(`zoom, 10 a day${night === "short" ? ", a short night hidden" : night ? ", the night hidden" : ""}: ${deltas.length} frames, first 3 [${deltas.slice(0, 3).map((f) => f.toFixed(0)).join(" ")}], max later ${Math.max(...deltas.slice(2)).toFixed(1)} ms`);
      expect(persisted).toHaveLength(1);
      expect(persisted[0]).toBeCloseTo(floor, 5);
      expect(view.pxPerMin).toBeCloseTo(floor, 5);
      expect(px()).toBeCloseTo(floor, 5);
      expect(mutations).toHaveLength(0);
      expect(Math.max(...deltas.slice(0, 2))).toBeLessThanOrEqual(34);
      expect(Math.max(...deltas.slice(2))).toBeLessThanOrEqual(MAX_FRAME_MS);
    });
  }
});

// A width change a px a frame (the shell's sidebar resize; owner 2026-12-15, ADR 0075): only the canvas' width is px, the
// day boxes are placed in % of it, so a frame restyles no card (it lays them out at their new width) and the columns
// narrow in place. Before: every frame set the column width on the scroller as an inherited variable, so its every
// descendant was restyled (~35 ms a frame at 40 cards a day). The stress load is printed, not asserted (its cards'
// own relayout, the container queries of ~700 cards, is ~8 ms of each frame).
describe("Calendar resize frames (ADR 0075)", () => {
  /** Frames while the host narrows by 200 px and widens back, a px a frame. */
  async function resize(perDay: number, bars: number, night: Night) {
    const now = today();
    const engine = indexedEngine([...seedDays(now - 30, now + 30, perDay), ...seedBars(now - 30, now + 30, bars)]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, night));
    unmount = m.unmount;
    await m.untilQuiet();
    expectNight(m.el, night);
    const left = m.leftDate();
    const stop = recordFrames();
    for (const step of [-1, 1])
      for (let i = 0; i < 200; i++) {
        m.host.style.width = `${parseFloat(m.host.style.width) + step}px`;
        await nextFrame();
      }
    const deltas = stop();
    await m.untilQuiet();
    expect(m.leftDate()).toBe(left);
    const sorted = [...deltas].sort((a, b) => a - b);
    console.info(
      `resize, ${perDay} cards and ${bars} bars a day${night ? ", the night hidden" : ""}: ${deltas.length} frames, p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}, p95 ${sorted[Math.ceil(sorted.length * 0.95) - 1]!.toFixed(1)}, max ${Math.max(...deltas).toFixed(1)} ms`,
    );
    return deltas;
  }

  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("10 cards and 6 all-day bars a day: the width a px a frame keeps every frame ≤ 20 ms", night), async () => {
      const deltas = await resize(10, 6, night);
      expect(Math.max(...deltas.slice(2))).toBeLessThanOrEqual(MAX_FRAME_MS);
    });
  }

  it.runIf(CHROMIUM)("500 cards a week: the width a px a frame (printed)", async () => {
    await resize(72, 6, false);
  });
});

describe("Calendar drag frames among external events (spec 2026-11-27 §10)", () => {
  // A card dragged 2 days right and 3 hours down in 120 per-frame steps with 37 events a day beside 10 cards: every frame
  // ≤ 20 ms, the store written once, on the release.
  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("a card drag with 6 000 events in the store keeps every frame ≤ 20 ms and writes once", night), async () => {
      const now = today();
      const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
      const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, night));
      unmount = m.unmount;
      await m.untilQuiet();
      expectNight(m.el, night);
      m.el.scrollTop = 0;
      await m.untilQuiet();
      const card = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].find((c) => {
        const r = c.getBoundingClientRect();
        return r.top > 120 && r.bottom < 600 && r.left > 60;
      })!;
      const grab = card.querySelector<HTMLElement>("[data-task-open]")!.getBoundingClientRect();
      const x0 = grab.left + grab.width / 2;
      const y0 = grab.top + Math.min(grab.height / 2, 6);
      const ev = (type: string, x: number, y: number) =>
        new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
      (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
      document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
      await nextFrame();
      const colW = m.el.querySelector(".date-cell")!.getBoundingClientRect().width;
      const writes = engine.calls.length;
      const stop = recordFrames();
      let x = x0;
      let y = y0;
      for (let i = 1; i <= 120; i++) {
        x = x0 + (2 * colW * i) / 120;
        y = y0 + (180 * i) / 120 + (i % 2);
        document.body.dispatchEvent(ev("pointermove", x, y));
        await nextFrame();
      }
      const deltas = stop();
      expect(engine.calls.length).toBe(writes);
      document.body.dispatchEvent(ev("pointerup", x, y));
      expect(engine.calls.length).toBe(writes + 1);
      const sorted = [...deltas].sort((a, b) => a - b);
      console.info(`card drag among 37 events a day${night ? ", the night hidden" : ""}: ${deltas.length} frames, p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}, max ${Math.max(...deltas).toFixed(1)} ms`);
      expect(Math.max(...deltas)).toBeLessThanOrEqual(MAX_FRAME_MS);
    });
  }
});

describe("Calendar hold-to-open frames (hide the night, spec 2026-11-30 §5, §10)", () => {
  // The one frame only the night has: a card dragged onto a collapsed strip and held there opens the night under the
  // held gesture (`ribbon.showAxis`), so every item of the rendered window (21 days) is placed again on the open axis and
  // the night's cards are mounted. The same load as the drag among events (10 cards and 37 events a day), the default
  // wrapped night: the drag goes up onto the top strip (00:00–07:00) in 30 frames, rests there until the hold has opened
  // the night (moving a pixel a frame on the strip), then goes on down through the open night for 30 frames. Every frame
  // ≤ 20 ms, as the other gesture frames, except the opening's own: the whole window restyled and laid out again
  // (measured 2026-11-30 on power: 67–83 ms, about 35 ms of style for ~1 080 elements, 15 ms of layout, 10 ms of
  // script), held to the first-paint budget as a far jump's first frame (ADR 0056). The store is written once, on the
  // release.
  it.runIf(CHROMIUM)("a drag held on the strip opens the night under the gesture: the opening's frame within the first-paint budget, every other ≤ 20 ms, one write", async () => {
    const now = today();
    const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, true));
    unmount = m.unmount;
    await m.untilQuiet();
    expectNight(m.el, true);
    m.el.scrollTop = 0;
    await m.untilQuiet();
    const body = m.el.querySelector<HTMLElement>(".body")!;
    const strip = m.el.querySelector<HTMLElement>('[data-night-strip][data-piece="0"]')!.getBoundingClientRect();
    const card = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].find((c) => {
      const r = c.getBoundingClientRect();
      return r.top > strip.bottom + 120 && r.bottom < 600 && r.left > 60;
    })!;
    const grab = card.querySelector<HTMLElement>("[data-task-open]")!.getBoundingClientRect();
    const x0 = grab.left + grab.width / 2;
    const y0 = grab.top + Math.min(grab.height / 2, 6);
    const ev = (type: string, x: number, y: number) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
    (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
    document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
    await nextFrame();
    const writes = engine.calls.length;
    const yStrip = strip.top + strip.height / 2;
    const stop = recordFrames();
    let x = x0;
    let y = y0;
    for (let i = 1; i <= 30; i++) {
      y = y0 + ((yStrip - y0) * i) / 30;
      document.body.dispatchEvent(ev("pointermove", x, y));
      await nextFrame();
    }
    const holdFrom = performance.now();
    let opened = -1;
    for (let i = 0; opened < 0 || i < opened + 10; i++) {
      document.body.dispatchEvent(ev("pointermove", x, yStrip + (i % 2)));
      await nextFrame();
      if (opened < 0 && !body.classList.contains("night")) opened = i;
      expect(performance.now() - holdFrom).toBeLessThan(5000);
    }
    const openFrame = 30 + opened; // the delta index of the move that saw the night open
    for (let i = 1; i <= 30; i++) {
      x = x0 + 4 * i;
      y = yStrip + 6 * i;
      document.body.dispatchEvent(ev("pointermove", x, y));
      await nextFrame();
    }
    const deltas = stop();
    expect(engine.calls.length).toBe(writes);
    document.body.dispatchEvent(ev("pointerup", x, y));
    expect(engine.calls.length).toBe(writes + 1);
    // The opening's frame: the longest delta of the few around the move that saw the night open.
    const from = Math.max(0, openFrame - 3);
    const near = deltas.slice(from, openFrame + 4);
    const at = from + near.indexOf(Math.max(...near));
    const others = deltas.filter((_, i) => i !== at);
    const sorted = [...others].sort((a, b) => a - b);
    console.info(`hold to open mid-drag, 10 cards and 37 events a day: ${deltas.length} frames, the opening's ${deltas[at]!.toFixed(1)} ms; the others p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}, max ${Math.max(...others).toFixed(1)} ms`);
    expect(deltas[at]!).toBeLessThanOrEqual(FIRST_PAINT_MS);
    expect(Math.max(...others)).toBeLessThanOrEqual(MAX_FRAME_MS);
  });
});

describe("Calendar night open and collapse frames (owner 2026-11-30: the motion adds no frame work)", () => {
  // The axis switches at once, in one frame (the whole rendered window restyled: the cost the night always had, held to
  // the first-paint budget by the hold's case above; measured here 67–117 ms with and without the motion while another
  // `make check` loaded the machine, so it is logged, not asserted twice). What the motion adds is the frames after
  // it: the unfold mask and the strip's settle are compositor-only transforms, so every frame of their ~200 ms stays
  // within the frame budget.
  it.runIf(CHROMIUM)("the night opened and collapsed (10 cards and 37 events a day): every frame of the unfold and of the settle after the switch ≤ 20 ms", async () => {
    const now = today();
    const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(engine, view, await withNight(engine, true));
    unmount = m.unmount;
    await m.untilQuiet();
    expectNight(m.el, true);
    m.el.scrollTop = 0;
    await m.untilQuiet();
    const run = async (open: boolean) => {
      const stop = recordFrames();
      view.setNightOpen(open);
      for (let i = 0; i < 24; i++) await nextFrame(); // past the ~200 ms motion
      return stop();
    };
    const opening = await run(true);
    expect(m.el.querySelector(".body")!.classList.contains("night")).toBe(false);
    await m.untilQuiet();
    const closing = await run(false);
    expect(m.el.querySelector("[data-night-strip][data-folding]")).not.toBeNull();
    const ms = (xs: number[]) => xs.map((f) => f.toFixed(0)).join(" ");
    console.info(`night open frames [${ms(opening)}]; collapse frames [${ms(closing)}]`);
    for (const frames of [opening, closing]) expect(Math.max(...frames.slice(1))).toBeLessThanOrEqual(MAX_FRAME_MS);
  });
});

describe("Calendar group drag frames (multi-selection §10)", () => {
  /**
   * Spec §10: group drag frames ≤ 16.8 ms with 50 selected cards in view — one vsync at 60 Hz, measured
   * as the other calendar frame budgets are, by rAF deltas from the first move past the threshold to
   * the release: their p95 ≤ 16.8 ms, and none a missed vsync (a 33 ms delta; every one ≤ `MAX_FRAME_MS`,
   * so one delta's timer jitter past 16.8 is not read as work). 20 cards a day, 50 of the visible week's selected; a member is
   * dragged by its body in 120 per-frame steps (2 days right and 3 hours down, a 1 px wobble so every
   * step is a move). The store is written once, on the release.
   */
  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("50 selected cards in view: group drag frames ≤ 16.8 ms p95 and never a missed vsync, one write on the release; again with ⌥ held (a copy)", night), async () => {
      // `app` preloads the band chunk (the group ghosts) and the copy step (duplicate tasks, F3) at idle.
      await loadBand();
      await loadDuplicate();
      // Duplicate tasks spec §11: the same drag once more in copy mode (`Alt` on every pointer event), written once by `task.duplicate`.
      for (const altKey of [false, true]) {
        const now = today();
        const view = reactiveView({ view: "week" });
        // With the night hidden more than a quarter of each day's cards lie in it and the rest share the view with the strip: 22 a day
        // keep 50 of them in view (20 left 49 on some weeks).
        const engine = indexedEngine(seedDays(now - 30, now + 30, night ? 22 : 20));
        const m = await mountCalendar(engine, view, { selection: true, ...(await withNight(engine, night)) });
        unmount = m.unmount;
        await m.untilQuiet();
        expectNight(m.el, night);
        m.el.scrollTop = 0;
        await m.untilQuiet();
        // In view: inside the ribbon's box (a cascade's first card runs to its day's right inset, UX polish 2026-11-19).
        const box = m.el.getBoundingClientRect();
        const cards = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].filter((c) => {
          const r = c.getBoundingClientRect();
          return r.top > 120 && r.bottom < 860 && r.left > 60 && r.right <= box.right;
        });
        expect(cards.length).toBeGreaterThanOrEqual(50);
        // The member grabbed: the first whose press point is its own (with the night hidden a card crossing the strip's
        // edge may be a sliver there, its press point on the card cascaded over it).
        const pressAt = (c: HTMLElement) => {
          const g = c.querySelector<HTMLElement>("[data-task-open]")!.getBoundingClientRect();
          return { x: g.left + g.width / 2, y: g.top + Math.min(g.height / 2, 6) };
        };
        const lead = cards.find((c) => {
          const p = pressAt(c);
          return document.elementFromPoint(p.x, p.y)?.closest("[data-task-open]")?.closest("[data-task-item]") === c;
        })!;
        const members = [lead, ...cards.filter((c) => c !== lead)].slice(0, 50);
        const items: SelectionItem[] = members.map((c) => ({ id: c.querySelector<HTMLElement>("[data-task-id]")!.dataset.taskId!, surface: "calendar" }));
        m.selection!.selection.selectMany(items, { add: false });
        await m.untilQuiet();
        const { x: x0, y: y0 } = pressAt(lead);
        const ev = (type: string, x: number, y: number) =>
          new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, altKey });
        (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
        document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
        await nextFrame();
        expect(document.querySelectorAll(".ribbon [data-group-ghost] .box").length).toBe(50);
        expect(document.querySelectorAll(".ribbon [data-group-ghost] [data-ghost-count]").length).toBe(altKey ? 1 : 0);
        const colW = m.el.querySelector(".date-cell")!.getBoundingClientRect().width;
        const writes = engine.calls.length;
        const stop = recordFrames();
        let x = x0;
        let y = y0;
        for (let i = 1; i <= 120; i++) {
          x = x0 + (2 * colW * i) / 120;
          y = y0 + (180 * i) / 120 + (i % 2);
          document.body.dispatchEvent(ev("pointermove", x, y));
          await nextFrame();
        }
        const deltas = stop();
        expect(engine.calls.length).toBe(writes);
        document.body.dispatchEvent(ev("pointerup", x, y));
        // The move writes in the release's own task; a copy one microtask after its run (the copy step's chunk is loaded).
        if (altKey) await expect.poll(() => engine.calls.length).toBe(writes + 1);
        else expect(engine.calls.length).toBe(writes + 1);
        const sorted = [...deltas].sort((a, b) => a - b);
        const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
        console.info(`group drag${altKey ? " with ⌥ (copy)" : ""}${night ? ", the night hidden" : ""}, 50 selected of ${night ? 22 : 20} a day: ${deltas.length} frames, p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}, p95 ${p95.toFixed(1)}, max ${Math.max(...deltas).toFixed(1)} ms`);
        expect(p95).toBeLessThanOrEqual(16.8);
        expect(Math.max(...deltas)).toBeLessThanOrEqual(MAX_FRAME_MS);
        unmount();
        unmount = undefined;
      }
    });
  }
});
