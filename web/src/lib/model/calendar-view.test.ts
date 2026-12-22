import { describe, expect, it } from "vitest";
import {
  CALENDAR_VIEW_KEY,
  clampHeaderLanes,
  DEFAULT_HEADER_LANES,
  MAX_DAYS,
  MAX_HEADER_LANES,
  MAX_PX_PER_MIN,
  MIN_DAYS,
  MIN_HEADER_LANES,
  MIN_PX_PER_MIN,
  parseCalendarView,
  serializeCalendarView,
} from "./calendar-view";

const defaults = { view: "week", days: 3, pxPerMin: 1, headerExpanded: false, headerLanes: 2, dayProgress: true, freeScroll: false };

describe("parseCalendarView", () => {
  it("uses the defaults for no value, Day when narrow", () => {
    expect(parseCalendarView(null, false)).toEqual(defaults);
    expect(parseCalendarView(null, true)).toEqual({ ...defaults, view: "day" });
  });

  it("falls back to the defaults for broken or wrongly shaped JSON", () => {
    for (const raw of ["{garbage", "", "null", "42", "[]", '"week"']) {
      expect(parseCalendarView(raw, false)).toEqual(defaults);
      expect(parseCalendarView(raw, true)).toEqual({ ...defaults, view: "day" });
    }
  });

  it("reads a valid value, whatever the width", () => {
    const v = { view: "days", days: 5, pxPerMin: 2.5, headerExpanded: true, headerLanes: 4, dayProgress: false, freeScroll: true };
    expect(parseCalendarView(JSON.stringify(v), false)).toEqual(v);
    expect(parseCalendarView(JSON.stringify(v), true)).toEqual(v);
    expect(parseCalendarView(JSON.stringify({ ...v, view: "day" }), false).view).toBe("day");
  });

  it("falls back per field", () => {
    expect(parseCalendarView(JSON.stringify({ view: "month", days: 5 }), false)).toEqual({ ...defaults, days: 5 });
    expect(parseCalendarView(JSON.stringify({ view: "month" }), true).view).toBe("day");
    expect(parseCalendarView(JSON.stringify({ headerExpanded: "yes" }), false).headerExpanded).toBe(false);
  });

  it("rejects an out-of-range or non-integer days", () => {
    for (const days of [1, 0, -3, 15, 100, 2.5, "3", null, Number.NaN]) {
      expect(parseCalendarView(JSON.stringify({ days }), false).days).toBe(3);
    }
    expect(parseCalendarView(JSON.stringify({ days: MIN_DAYS }), false).days).toBe(MIN_DAYS);
    expect(parseCalendarView(JSON.stringify({ days: MAX_DAYS }), false).days).toBe(MAX_DAYS);
  });

  it("rejects an out-of-range or non-finite pxPerMin", () => {
    for (const pxPerMin of [0, 0.1, -1, 4.01, 100, "2", null]) {
      expect(parseCalendarView(JSON.stringify({ pxPerMin }), false).pxPerMin).toBe(1);
    }
    expect(parseCalendarView(JSON.stringify({ pxPerMin: MIN_PX_PER_MIN }), false).pxPerMin).toBe(MIN_PX_PER_MIN);
    expect(parseCalendarView(JSON.stringify({ pxPerMin: MAX_PX_PER_MIN }), false).pxPerMin).toBe(MAX_PX_PER_MIN);
  });
});

describe("headerLanes", () => {
  it("defaults to 2 when missing, broken or out of range; 4 is kept; an old stored value parses", () => {
    expect(DEFAULT_HEADER_LANES).toBe(2);
    expect([MIN_HEADER_LANES, MAX_HEADER_LANES]).toEqual([1, 8]);
    const old = { view: "days", days: 5, pxPerMin: 2, headerExpanded: true };
    expect(parseCalendarView(JSON.stringify(old), false)).toEqual({ ...old, headerLanes: 2, dayProgress: true, freeScroll: false });
    for (const headerLanes of [0, 9, 100, -1, 2.5, "4", null, Number.NaN]) {
      expect(parseCalendarView(JSON.stringify({ headerLanes }), false).headerLanes).toBe(2);
    }
    expect(parseCalendarView(JSON.stringify({ headerLanes: 4 }), false).headerLanes).toBe(4);
    expect(parseCalendarView(JSON.stringify({ headerLanes: 1 }), false).headerLanes).toBe(1);
    expect(parseCalendarView(JSON.stringify({ headerLanes: 8 }), false).headerLanes).toBe(8);
  });

  it("clampHeaderLanes rounds and limits to 1-8", () => {
    expect([clampHeaderLanes(0), clampHeaderLanes(99), clampHeaderLanes(3.4), clampHeaderLanes(5)]).toEqual([1, 8, 3, 5]);
  });
});

describe("serializeCalendarView", () => {
  it("round-trips and uses the tp.calendar key", () => {
    expect(CALENDAR_VIEW_KEY).toBe("tp.calendar");
    const v = { view: "days", days: 9, pxPerMin: 0.5, headerExpanded: true, headerLanes: 6, dayProgress: false, freeScroll: true } as const;
    expect(parseCalendarView(serializeCalendarView(v), false)).toEqual(v);
  });

  it("day progress is on unless stored off; a stored value that is not a boolean is ignored (UX polish 2026-11-19)", () => {
    expect(parseCalendarView('{"view":"week"}', false).dayProgress).toBe(true);
    expect(parseCalendarView('{"dayProgress":false}', false).dayProgress).toBe(false);
    expect(parseCalendarView('{"dayProgress":"no"}', false).dayProgress).toBe(true);
    expect(parseCalendarView('{"freeScroll":true}', false).freeScroll).toBe(true);
    expect(parseCalendarView('{"freeScroll":1}', false).freeScroll).toBe(false);
  });
});
