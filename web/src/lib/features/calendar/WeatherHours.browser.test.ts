import { render } from "vitest-browser-svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { WeatherMode } from "../../core/pb/todopia/sync/v1/entities_pb";
import { dateOfEpochDay, deviceZone } from "../../core/time";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { at, center, press, rect } from "../../../../test/gestures-harness";
import { settings } from "../../../../test/sync-fixtures";
import { axisOf } from "../../model/time-axis";
import WeatherHours, { MARK_MIN_PX, markStep } from "./WeatherHours.svelte";

// The hourly marks of the day columns (weather spec §5.2): at their hours in order, under the cards, out of the pointer's way, thinned when an
// hour is short, a day of 6-hourly data showing its four.

const OSLO = { weather: WeatherMode.DAY_AND_HOUR, weatherPlace: "Oslo", weatherLat: 59.91, weatherLon: 10.75 } as const;
const marks = (el: HTMLElement, day: number) => [...el.querySelectorAll<HTMLElement>(`.day[data-date="${isoOf(day)}"] [data-weather-hour]`)];
const hoursOf = (els: HTMLElement[]) => els.map((e) => e.dataset.weatherHour);

/** A fresh cached forecast: `at` the local hours of `day`, so the store paints it on the first frame and needs no network. */
function seed(day: number, hourList: number[]) {
  const nowMs = Date.now();
  const iso = dateOfEpochDay(day).toString();
  const hours = hourList.map((h) => ({ t: new Date(`${iso}T${String(h).padStart(2, "0")}:00:00`).getTime() / 1000, sky: "cloudy", temp: 5, day: h >= 6 && h < 20 }));
  const days = [{ date: iso, sky: "cloudy", max: 8, min: 3, precip: 0 }];
  localStorage.setItem("tp.weather.v1", JSON.stringify({ key: `59.91,10.75,${deviceZone()}`, at: nowMs, forecast: { days, hours, updated: nowMs / 1000 } }));
}
const range = (n: number, step = 1) => Array.from({ length: Math.ceil(n / step) }, (_, i) => i * step);

let unmount: (() => void) | undefined;
beforeEach(() => localStorage.clear());
afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
});

async function mount(tasks = [] as ReturnType<typeof timed>[], over: Parameters<typeof reactiveView>[0] = {}) {
  const engine = indexedEngine(tasks);
  engine.settings.set("s1", settings("s1", "u1", OSLO));
  const view = reactiveView({ view: "day", pxPerMin: 1, ...over });
  const m = await mountCalendar(engine, view, { userId: "u1" });
  unmount = m.unmount;
  m.el.scrollTop = 480 * (over.pxPerMin ?? 1);
  await m.untilQuiet();
  return m;
}

describe("markStep", () => {
  it("is the smallest of 1, 2, 3, 6 hours whose slot is at least MARK_MIN_PX", () => {
    expect(markStep(MARK_MIN_PX / 60)).toBe(1);
    expect(markStep(MARK_MIN_PX / 60 - 0.001)).toBe(2);
    expect(markStep(MARK_MIN_PX / 180 - 0.001)).toBe(6);
    expect(markStep(MARK_MIN_PX / 120 - 0.001)).toBe(3);
    expect(markStep(0.0001)).toBe(6);
  });
});

describe("WeatherHours", () => {
  it("draws a mark at each hour of a day of hourly data, in order, at the hour's line", async () => {
    const now = today();
    seed(now, range(24));
    const m = await mount();
    await expect.poll(() => marks(m.el, now).length).toBe(24);
    expect(hoursOf(marks(m.el, now))).toEqual(range(24).map((h) => String(h).padStart(2, "0")));
    const col = rect(m.el.querySelector(`.day[data-date="${isoOf(now)}"]`)!);
    const ten = rect(marks(m.el, now)[10]!);
    expect(ten.top).toBeGreaterThanOrEqual(col.top + 600 - 1);
    expect(ten.top).toBeLessThan(col.top + 600 + 8);
    expect(ten.right).toBeLessThanOrEqual(col.right);
    expect(marks(m.el, now)[10]!.querySelector("svg")).toBeTruthy();
    expect(marks(m.el, now)[10]!.textContent).toContain("°");
  });

  it("is hidden behind the empty calendar's hint, never drawn through its text", async () => {
    const now = today();
    seed(now, range(24));
    const m = await mount(); // no task: the first-run hint shows over the grid
    await expect.poll(() => marks(m.el, now).length).toBe(24);
    const hint = document.querySelector<HTMLElement>(".first-run")!;
    expect(hint).toBeTruthy();
    expect(getComputedStyle(hint).pointerEvents).toBe("none");
    expect(getComputedStyle(hint).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    // Taking pointer events for the probe only: the element on top at the text's centre must be the hint.
    hint.style.pointerEvents = "auto";
    const text = rect(hint.querySelector(".first-run-mouse")!);
    const over = document.elementFromPoint(text.left + text.width / 2, text.top + text.height / 2);
    expect(over && hint.contains(over)).toBe(true);
    expect(over?.closest("[data-weather-hour]")).toBeNull();
  });

  it("shows nothing in By day mode", async () => {
    const now = today();
    seed(now, range(24));
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", { ...OSLO, weather: WeatherMode.DAY }));
    const m = await mountCalendar(engine, reactiveView({ view: "day" }), { userId: "u1" });
    unmount = m.unmount;
    await expect.poll(() => m.el.querySelector("[data-weather-day]")).toBeTruthy();
    expect(marks(m.el, now)).toHaveLength(0);
  });

  it("is under a card covering the hour, and takes no pointer", async () => {
    const now = today();
    seed(now, range(24));
    const m = await mount([timed("c", now, 600, 60)]);
    await expect.poll(() => marks(m.el, now).length).toBe(24);
    const mark = marks(m.el, now)[10]!;
    const p = center(mark);
    expect(at(p.x, p.y).closest("[data-task-id]")?.getAttribute("data-task-id")).toBe("c");
    expect(getComputedStyle(mark).pointerEvents).toBe("none");
    // An hour with no card: the element under the pointer is the day itself.
    const free = center(marks(m.el, now)[14]!);
    expect(at(free.x, free.y).closest("[data-weather-hour]")).toBeNull();
  });

  it("a drag-create over a mark still draws a draft", async () => {
    const now = today();
    seed(now, range(24));
    const m = await mount();
    await expect.poll(() => marks(m.el, now).length).toBe(24);
    const from = center(marks(m.el, now)[14]!);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, from.y + 50);
    p.up();
    await expect.poll(() => document.querySelector(".ribbon .draft")).not.toBeNull();
  });

  it("thins out when an hour is too short: no two visible marks overlap", async () => {
    // The ribbon never zooms out this far on a tall window (it fills the viewport), so the component is mounted on its own, in a 0.25 px/min day.
    const px = 0.25;
    const host = document.createElement("div");
    host.style.cssText = `position:fixed;left:0;top:0;width:200px;height:${1440 * px}px`;
    document.body.append(host);
    const iso = isoOf(today());
    const hours = range(24).map((h) => ({ t: new Date(`${iso}T${String(h).padStart(2, "0")}:00:00`).getTime() / 1000, sky: "cloudy" as const, temp: 5, day: true }));
    const view = await render(WeatherHours, { target: host, props: { hours, zone: deviceZone(), unit: "c", pxPerMin: px } });
    try {
      const step = markStep(px);
      expect(60 * px).toBeLessThan(MARK_MIN_PX);
      expect(step).toBeGreaterThan(1);
      const els = [...host.querySelectorAll<HTMLElement>("[data-weather-hour]")];
      expect(els.length).toBe(Math.ceil(24 / step));
      for (const e of els) expect(Number(e.dataset.weatherHour) % step).toBe(0);
      const rs = els.map(rect);
      for (let i = 1; i < rs.length; i++) expect(rs[i]!.top).toBeGreaterThanOrEqual(rs[i - 1]!.bottom);
    } finally {
      view.unmount();
      host.remove();
    }
  });

  it("a day of 6-hourly data shows its four marks", async () => {
    const now = today();
    seed(now, [0, 6, 12, 18]);
    const m = await mount();
    await expect.poll(() => marks(m.el, now).length).toBe(4);
    expect(hoursOf(marks(m.el, now))).toEqual(["00", "06", "12", "18"]);
  });

  it("thins by spacing, not by the clock: 6-hourly marks at 01 / 07 / 13 / 19 all show at step 2, hourly marks at step 3 show every third", async () => {
    const px = 0.16;
    expect(markStep(px)).toBe(2);
    const host = document.createElement("div");
    host.style.cssText = `position:fixed;left:0;top:0;width:200px;height:${1440 * px}px`;
    document.body.append(host);
    const iso = isoOf(today());
    const at6 = (h: number) => ({ t: new Date(`${iso}T${String(h).padStart(2, "0")}:00:00`).getTime() / 1000, sky: "cloudy" as const, temp: 5, day: true });
    const view = await render(WeatherHours, { target: host, props: { hours: [1, 7, 13, 19].map(at6), zone: deviceZone(), unit: "c", pxPerMin: px } });
    try {
      expect(hoursOf([...host.querySelectorAll<HTMLElement>("[data-weather-hour]")])).toEqual(["01", "07", "13", "19"]);
      await view.rerender({ hours: range(24).map(at6), zone: deviceZone(), unit: "c", pxPerMin: 0.1 });
      expect(markStep(0.1)).toBe(3);
      expect(hoursOf([...host.querySelectorAll<HTMLElement>("[data-weather-hour]")])).toEqual(["00", "03", "06", "09", "12", "15", "18", "21"]);
    } finally {
      view.unmount();
      host.remove();
    }
  });

  it("on a collapsed night drops the marks inside a strip and places the rest by the axis", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const iso = isoOf(today());
    const at6 = (h: number) => ({ t: new Date(`${iso}T${String(h).padStart(2, "0")}:00:00`).getTime() / 1000, sky: "cloudy" as const, temp: 5, day: true });
    const axis = axisOf({ hidden: true, start: 23 * 60, end: 7 * 60 }, false);
    const view = await render(WeatherHours, { target: host, props: { hours: range(24).map(at6), zone: deviceZone(), unit: "c", pxPerMin: 1, axis } });
    try {
      const shown = hoursOf([...host.querySelectorAll<HTMLElement>("[data-weather-hour]")]);
      expect(shown[0]).toBe("07");
      expect(shown.at(-1)).toBe("22");
      expect(shown).toHaveLength(16);
      const first = host.querySelector<HTMLElement>("[data-weather-hour]")!;
      expect(first.style.getPropertyValue("--y-vis")).toBe("0");
    } finally {
      view.unmount();
      host.remove();
    }
  });
});
