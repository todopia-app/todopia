import { describe, expect, it } from "vitest";
import { axisOf } from "../../model/time-axis";
import { dayPick, draftSlot, firstVisibleKey, readingOrder, survivor, type OrderGridItem, type OrderHeaderItem } from "./keyboard";

// The calendar's keyboard order and slots (M4c spec §7.2, §7.5, §7.6): pure functions over the
// laid-out items, so `Calendar.svelte` only feeds them.

const grid = (id: string, startMin: number, endMin: number): OrderGridItem => ({ id, startMin, endMin });
const bar = (id: string, from: number, to: number, lane: number): OrderHeaderItem => ({ id, from, to, lane });

describe("readingOrder", () => {
  it("lists each day's header bars by lane, then its cards as the day gives them (`CalendarDay.cards`: by start), day after day", () => {
    const header = [bar("b2", 11, 11, 1), bar("b1", 11, 11, 0), bar("c1", 10, 10, 0)];
    const days: Record<number, OrderGridItem[]> = {
      10: [grid("early", 480, 540), grid("late", 900, 960)],
      11: [grid("first", 300, 330), grid("long", 600, 720), grid("short", 600, 615)],
    };
    expect(readingOrder(10, 11, header, (d) => days[d] ?? [])).toEqual(["c1", "early", "late", "b1", "b2", "first", "long", "short"]);
  });

  it("lists a bar starting before the first day on the first day, and a bar spanning days once", () => {
    const header = [bar("span", 11, 13, 0), bar("before", 5, 10, 1)];
    expect(readingOrder(10, 13, header, () => [])).toEqual(["before", "span"]);
  });

  it("skips a day without items and leaves out bars outside the days", () => {
    const header = [bar("past", 3, 9, 0), bar("future", 14, 15, 0), bar("in", 12, 12, 0)];
    const days: Record<number, OrderGridItem[]> = { 10: [grid("a", 60, 120)], 12: [grid("b", 60, 120)] };
    expect(readingOrder(10, 13, header, (d) => days[d] ?? [])).toEqual(["a", "in", "b"]);
  });

  it("walks item keys: two occurrences of one series are two items, a bar's occurrence before a card's (M5b)", () => {
    const header = [bar("w/2026-11-24", 11, 13, 0), bar("w", 10, 10, 0)];
    const days: Record<number, OrderGridItem[]> = {
      10: [grid("s", 540, 600)],
      11: [grid("s/2026-11-25", 540, 600), grid("t", 600, 660)],
    };
    expect(readingOrder(10, 13, header, (d) => days[d] ?? [])).toEqual(["w", "s", "w/2026-11-24", "s/2026-11-25", "t"]);
    expect(survivor(["s", "s/2026-11-25", "t"], ["s", "t"], "s/2026-11-25")).toBe("t");
  });

  it("is empty without items", () => {
    expect(readingOrder(10, 16, [], () => [])).toEqual([]);
  });
});

describe("survivor", () => {
  it("is the next item still there, else the previous one, else nothing", () => {
    expect(survivor(["a", "b", "c", "d"], ["a", "d"], "b")).toBe("d");
    expect(survivor(["a", "b", "c"], ["a"], "c")).toBe("a");
    expect(survivor(["a", "b"], ["x"], "a")).toBeUndefined();
    expect(survivor([], [], "a")).toBeUndefined();
  });

  it("is nothing when the gone one was not in the order (a buffer day's card)", () => {
    expect(survivor(["a", "b"], ["b"], "z")).toBeUndefined();
  });
});

describe("draftSlot", () => {
  it("is today's next quarter hour when today is visible", () => {
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 10 * 60 + 7, durationMin: 60 })).toEqual({ day: 20, minute: 10 * 60 + 15 });
    expect(draftSlot({ today: 20, left: 20, days: 1, nowMin: 10 * 60, durationMin: 60 })).toEqual({ day: 20, minute: 10 * 60 + 15 });
  });

  it("keeps the draft inside the day", () => {
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 23 * 60 + 50, durationMin: 60 })).toEqual({ day: 20, minute: 23 * 60 });
  });

  it("is 09:00 on the left day when today is not visible", () => {
    expect(draftSlot({ today: 30, left: 18, days: 7, nowMin: 600, durationMin: 60 })).toEqual({ day: 18, minute: 9 * 60 });
    expect(draftSlot({ today: 17, left: 18, days: 7, nowMin: 600, durationMin: 60 })).toEqual({ day: 18, minute: 9 * 60 });
  });

  // Hide the night (spec 2026-11-30 §6, §8 case 23): a slot inside a collapsed night becomes the wake-up time.
  const night = (start: number, end: number, open = false) => axisOf({ hidden: true, start, end }, open);

  it("moves a slot inside a collapsed night to its end: now 03:00 in 01:00–07:00, 09:00 in 01:00–10:00", () => {
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 180, durationMin: 30 }, night(60, 420))).toEqual({ day: 20, minute: 420 });
    expect(draftSlot({ today: 30, left: 18, days: 7, nowMin: 600, durationMin: 30 }, night(60, 600))).toEqual({ day: 18, minute: 600 });
  });

  it("keeps a slot outside the night, and any slot while the night is open", () => {
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 600, durationMin: 30 }, night(60, 420))).toEqual({ day: 20, minute: 615 });
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 180, durationMin: 30 }, night(60, 420, true))).toEqual({ day: 20, minute: 195 });
  });

  it("keeps the slot (the night opens for it) when no visible time is left after it that day", () => {
    // 23:00–07:00 at 23:30: the next visible minute is tomorrow's 07:00, not today's.
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 23 * 60 + 30, durationMin: 30 }, night(1380, 420))).toEqual({ day: 20, minute: 1410 });
    // 22:00–00:00 at 22:10 for an hour: the night runs to the end of the day.
    expect(draftSlot({ today: 20, left: 18, days: 7, nowMin: 22 * 60 + 10, durationMin: 60 }, night(1320, 0))).toEqual({ day: 20, minute: 1335 });
  });
});

describe("firstVisibleKey", () => {
  it("is the first key that is not hidden; none when every one is, or none is given", () => {
    expect(firstVisibleKey(["a", "b", "c"], (k) => k === "a")).toBe("b");
    expect(firstVisibleKey(["a", "b"], () => false)).toBe("a");
    expect(firstVisibleKey(["a", "b"], () => true)).toBeUndefined();
    expect(firstVisibleKey([], () => false)).toBeUndefined();
  });
});

describe("dayPick", () => {
  it("lists the bars that start on the day (by lane), then its cards as given; done and faded ones are not told apart", () => {
    const header = [bar("b2", 11, 11, 1), bar("b1", 11, 13, 0), bar("other", 12, 12, 0)];
    const cards = [grid("first", 300, 330), grid("done", 400, 460), grid("s/2026-11-25", 540, 600)];
    expect(dayPick(11, header, cards)).toEqual(["b1", "b2", "first", "done", "s/2026-11-25"]);
  });

  it("leaves out a bar that started the day before (it belongs to its first day) and bars of other days", () => {
    const header = [bar("ran-in", 10, 12, 0), bar("starts", 11, 11, 1), bar("later", 12, 12, 0)];
    expect(dayPick(11, header, [])).toEqual(["starts"]);
    expect(dayPick(12, header, [])).toEqual(["later"]);
  });

  it("is empty for an empty day", () => {
    expect(dayPick(11, [bar("x", 12, 12, 0)], [])).toEqual([]);
  });
});
