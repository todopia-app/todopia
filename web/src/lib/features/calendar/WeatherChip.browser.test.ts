import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { TemperatureUnit, WeatherMode } from "../../core/pb/todopia/sync/v1/entities_pb";
import { deviceZone } from "../../core/time";
import { indexedEngine, isoOf, mountCalendar, reactiveView, today } from "../../../../test/calendar-harness";
import { settings } from "../../../../test/sync-fixtures";

// The weather chip in the date cells (weather spec §5.1): the icon and the high, the day's story in the tooltip; absent for
// a day the forecast does not cover; the number hidden when the cell is too narrow for it; nothing, and no chunk, while off.

// The chunk's loader seam: Calendar reaches `startWeather` only through its dynamic import, so a spy on it says whether the chunk was used.
const { startWeather } = vi.hoisted(() => ({ startWeather: vi.fn() }));
vi.mock("./weather-chunk", async (original) => {
  const m = await original<typeof import("./weather-chunk")>();
  startWeather.mockImplementation(m.startWeather);
  return { ...m, startWeather };
});

const OSLO = { weather: WeatherMode.DAY, weatherPlace: "Oslo", weatherLat: 59.91, weatherLon: 10.75 } as const;
const chip = (el: HTMLElement, day: number) => el.querySelector<HTMLElement>(`[data-weather-day="${isoOf(day)}"]`);
const dateCell = (el: HTMLElement, day: number) => el.querySelector<HTMLElement>(`.date-cell[data-date="${isoOf(day)}"]`);

/** A fresh cached forecast for the place, so the store paints it on the first frame and needs no network. */
function seed(now: number) {
  const nowMs = Date.now();
  const days = [0, 1, 2].map((i) => ({ date: isoOf(now + i), sky: "rain", max: 8, min: 3, precip: 6 }));
  localStorage.setItem(
    "tp.weather.v1",
    JSON.stringify({ key: `59.91,10.75,${deviceZone()}`, at: nowMs, forecast: { days, hours: [], updated: nowMs / 1000 } }),
  );
}

let unmount: (() => void) | undefined;
beforeEach(() => localStorage.clear());
afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
});

describe("WeatherChip", () => {
  it("with the weather off renders no chip and does not start the chunk", async () => {
    startWeather.mockClear();
    const now = today();
    seed(now);
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    await new Promise((r) => setTimeout(r, 200));
    expect(m.el.querySelector("[data-weather-day]")).toBeNull();
    expect(startWeather).not.toHaveBeenCalled();
  });

  it("shows the chip on days with a forecast, not on yesterday or beyond the horizon", async () => {
    const now = today();
    seed(now);
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", OSLO));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    await expect.poll(() => chip(m.el, now)).toBeTruthy();
    // On the week's last day tomorrow is a buffer day, on its first day yesterday: the ribbon renders those a day per
    // side per frame after the visible ones, so wait for their cells.
    await expect.poll(() => chip(m.el, now + 1)).toBeTruthy();
    await expect.poll(() => dateCell(m.el, now - 1)).toBeTruthy();
    expect(chip(m.el, now - 1)).toBeNull();
    // The week renders more than the 3 days of forecast: the days past it carry none.
    const cells = [...m.el.querySelectorAll<HTMLElement>(".date-cell[data-date]")];
    expect(cells.some((c) => !c.querySelector("[data-weather-day]"))).toBe(true);
    expect(chip(m.el, now)!.closest(".date-cell")!.getAttribute("data-date")).toBe(isoOf(now));
  });

  it("names the day in its tooltip and label: sky, high / low, the rain from 1 mm", async () => {
    const now = today();
    seed(now);
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", { ...OSLO, temperatureUnit: TemperatureUnit.CELSIUS }));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    await expect.poll(() => chip(m.el, now)).toBeTruthy();
    expect(chip(m.el, now)!.dataset.tip).toBe("Rain · 8° / 3° · 6 mm");
    expect(chip(m.el, now)!.getAttribute("aria-label")).toBe("Rain · 8° / 3° · 6 mm");
  });

  it("shows Fahrenheit when the unit is f", async () => {
    const now = today();
    seed(now);
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", { ...OSLO, temperatureUnit: TemperatureUnit.FAHRENHEIT }));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    await expect.poll(() => chip(m.el, now)).toBeTruthy();
    expect(chip(m.el, now)!.dataset.tip).toBe("Rain · 46° / 37° · 6 mm");
    expect(chip(m.el, now)!.querySelector(".temp")!.textContent).toBe("46°");
  });

  it("narrow date cell shows the icon only; a wide one shows the number clear of the date label", async () => {
    const now = today();
    seed(now);
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", OSLO));
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await expect.poll(() => chip(m.el, now)).toBeTruthy();
    const temp = () => chip(m.el, now)!.querySelector<HTMLElement>(".temp")!;
    const cell = () => chip(m.el, now)!.closest<HTMLElement>(".date-cell")!;
    // A week squeezed into a narrow window: the day number and the chip with its number cannot share a cell's half.
    m.el.style.width = "640px";
    await expect.poll(() => getComputedStyle(temp()).display).toBe("none");
    const narrow = cell().clientWidth;
    expect(chip(m.el, now)!.querySelector("svg")).toBeTruthy();
    // Day view opens on the week's left day, which is today only on the week's first day: go to today.
    view.setView("day");
    await m.untilQuiet();
    view.scrollTo({ today: true });
    await m.untilQuiet();
    await expect.poll(() => cell().clientWidth).toBeGreaterThan(narrow);
    await expect.poll(() => getComputedStyle(temp()).display).not.toBe("none");
    expect(chip(m.el, now)!.getBoundingClientRect().left).toBeGreaterThanOrEqual(cell().querySelector(".day-num")!.getBoundingClientRect().right);
  });
});
