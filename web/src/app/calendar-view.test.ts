import { describe, expect, it, vi } from "vitest";
import { createCalendarView } from "./calendar-view.svelte";

/** An in-memory `Storage` (the parts the view uses). */
function memoryStorage(initial: Record<string, string> = {}): Storage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

const throwing = (): Storage =>
  new Proxy({} as Storage, {
    get() {
      throw new Error("blocked");
    },
  });

const stored = (s: ReturnType<typeof memoryStorage>) => JSON.parse(s.data.get("tp.calendar") ?? "null");

describe("createCalendarView", () => {
  it("starts with the defaults: Week wide, Day narrow, without storage, with blocked storage and with garbage", () => {
    for (const storage of [null, throwing(), memoryStorage({ "tp.calendar": "{garbage" })]) {
      const wide = createCalendarView(false, storage);
      expect([wide.view, wide.days, wide.pxPerMin, wide.headerExpanded]).toEqual(["week", 3, 1, false]);
      expect(wide.visibleDays).toBe(7);
      const narrow = createCalendarView(true, storage);
      expect(narrow.view).toBe("day");
      expect(narrow.visibleDays).toBe(1);
    }
  });

  it("reads tp.calendar once at start; a stored view beats the narrow default", () => {
    const s = memoryStorage({ "tp.calendar": JSON.stringify({ view: "days", days: 5, pxPerMin: 2, headerExpanded: true }) });
    const v = createCalendarView(true, s);
    expect([v.view, v.days, v.pxPerMin, v.headerExpanded]).toEqual(["days", 5, 2, true]);
    expect(v.visibleDays).toBe(5);
    s.setItem("tp.calendar", JSON.stringify({ view: "day" }));
    expect(v.view).toBe("days");
  });

  it("changes and persists the view, N, zoom and header", () => {
    const s = memoryStorage();
    const v = createCalendarView(false, s);
    v.setView("days");
    v.setDays(9);
    v.setPxPerMin(2);
    v.toggleHeader();
    expect(stored(s)).toEqual({ view: "days", days: 9, pxPerMin: 2, headerExpanded: true, headerLanes: 2, dayProgress: true, freeScroll: false });
    v.toggleFreeScroll();
    expect(createCalendarView(false, s).freeScroll).toBe(true);
    v.toggleDayProgress();
    expect(v.dayProgress).toBe(false);
    expect(createCalendarView(false, s).dayProgress).toBe(false);
    v.toggleDayProgress();
    expect(v.visibleDays).toBe(9);
    v.toggleHeader();
    expect(createCalendarView(false, s).headerExpanded).toBe(false);
    expect(createCalendarView(false, s).days).toBe(9);
  });

  it("setHeaderLanes clamps to 1-8, persists, collapses the lane and ignores a non-finite value", () => {
    const s = memoryStorage();
    const v = createCalendarView(false, s);
    expect(v.headerLanes).toBe(2);
    v.toggleHeader();
    expect(v.headerExpanded).toBe(true);
    v.setHeaderLanes(5);
    expect([v.headerLanes, v.headerExpanded]).toEqual([5, false]);
    expect(stored(s)).toMatchObject({ headerLanes: 5, headerExpanded: false });
    expect(createCalendarView(false, s).headerLanes).toBe(5);
    v.setHeaderLanes(0);
    expect(v.headerLanes).toBe(1);
    v.setHeaderLanes(99);
    expect(v.headerLanes).toBe(8);
    v.setHeaderLanes(Number.NaN);
    expect(v.headerLanes).toBe(8);
  });

  it("clamps N to 2-14 and the zoom to 0.25-4", () => {
    const v = createCalendarView(false, null);
    v.setDays(1);
    expect(v.days).toBe(2);
    v.setDays(99);
    expect(v.days).toBe(14);
    v.setDays(4.6);
    expect(v.days).toBe(5);
    v.setPxPerMin(0.01);
    expect(v.pxPerMin).toBe(0.25);
    v.setPxPerMin(50);
    expect(v.pxPerMin).toBe(4);
    v.setPxPerMin(Number.NaN);
    expect(v.pxPerMin).toBe(4);
  });

  it("a call that changes nothing writes nothing", () => {
    const s = memoryStorage();
    const v = createCalendarView(false, s);
    v.setView("week");
    v.setDays(3);
    v.setPxPerMin(1);
    expect(s.data.size).toBe(0);
  });

  it("remembers the calendars the e key hid in the device's storage (memory in the demo), none when unreadable", () => {
    const s = memoryStorage();
    const v = createCalendarView(false, s);
    expect(v.calendarsBeforeHideAll()).toBeNull();
    v.setCalendarsBeforeHideAll(["c1", "c3"]);
    expect(createCalendarView(false, s).calendarsBeforeHideAll()).toEqual(["c1", "c3"]);
    v.setCalendarsBeforeHideAll(null);
    expect(createCalendarView(false, s).calendarsBeforeHideAll()).toBeNull();
    s.setItem("tp.calendars.beforeHideAll", "{broken");
    expect(createCalendarView(false, s).calendarsBeforeHideAll()).toBeNull();
    s.setItem = () => {
      throw new Error("quota");
    };
    expect(() => createCalendarView(false, s).setCalendarsBeforeHideAll(["c1"])).not.toThrow();
    expect(createCalendarView(false, null).calendarsBeforeHideAll()).toBeNull();
  });

  it("works when every write throws", () => {
    const s = memoryStorage();
    s.setItem = () => {
      throw new Error("quota");
    };
    const v = createCalendarView(false, s);
    v.setView("day");
    v.setPxPerMin(2);
    expect(v.view).toBe("day");
    expect(v.pxPerMin).toBe(2);
  });

  it("forwards scrollTo as is to the attached target and does nothing without one", () => {
    const v = createCalendarView(false, null);
    expect(() => v.scrollTo({ by: 1 })).not.toThrow();
    const scrollTo = vi.fn();
    const off = v.attach({ scrollTo });
    const before = [v.view, v.days, v.pxPerMin, v.headerExpanded];
    v.scrollTo({ by: -1 });
    v.scrollTo({ by: -1 });
    v.scrollTo({ today: true });
    expect(scrollTo.mock.calls).toEqual([[{ by: -1 }], [{ by: -1 }], [{ today: true }]]);
    expect([v.view, v.days, v.pxPerMin, v.headerExpanded]).toEqual(before);
    off();
    v.scrollTo({ by: 1 });
    expect(scrollTo).toHaveBeenCalledTimes(3);
  });

  it("a stale detach does not remove a newer target", () => {
    const v = createCalendarView(false, null);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = v.attach({ scrollTo: first });
    const offSecond = v.attach({ scrollTo: second });
    offFirst();
    v.scrollTo({ by: 1 });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    offSecond();
    v.scrollTo({ by: 1 });
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("nightOpen is transient: closed on creation, never stored, not read from storage", () => {
    const s = memoryStorage();
    const v = createCalendarView(false, s);
    expect(v.nightOpen).toBe(false);
    v.setNightOpen(true);
    expect(v.nightOpen).toBe(true);
    expect([...s.data.keys()]).toEqual([]);
    v.setView("day");
    expect(JSON.stringify(stored(s))).not.toContain("night");
    expect(createCalendarView(false, s).nightOpen).toBe(false);
    v.setNightOpen(false);
    expect(v.nightOpen).toBe(false);
  });
});
