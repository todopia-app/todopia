import { afterEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { WeatherMode } from "../../core/pb/todopia/sync/v1/entities_pb";
import { indexedEngine, mountCalendar, reactiveView } from "../../../../test/calendar-harness";
import { settings } from "../../../../test/sync-fixtures";

// A failed load of the weather chunk (an offline cold start) is reported, not swallowed, and retried: on the next `online`.

// The mocked module always fails (Vitest keeps the failed module, a browser would fetch again): a retry shows as a second warning.
vi.mock("./weather-chunk", () => {
  throw new Error("chunk offline");
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("weather chunk load", () => {
  it("warns when the chunk fails to load and loads it again on `online`", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = indexedEngine([]);
    engine.settings.set("s1", settings("s1", "u1", { weather: WeatherMode.DAY, weatherPlace: "Oslo", weatherLat: 59.91, weatherLon: 10.75 }));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    const failures = () => warn.mock.calls.filter((c) => String(c[0]).includes("chunk could not be loaded")).length;
    await expect.poll(failures).toBe(1);
    window.dispatchEvent(new Event("online"));
    await expect.poll(failures).toBe(2);
    // Once: a second failure registers nothing more.
    window.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 200));
    expect(failures()).toBe(2);
  });
});
