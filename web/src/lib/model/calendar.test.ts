import { describe, expect, it } from "vitest";
import { RepeatMode, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, instantOfMs, parseIsoDate } from "../core/time";
import { fakeEngine } from "../../../test/commands-fixtures";
import { repeating, task, ts } from "../../../test/sync-fixtures";
import {
  calendarSeries,
  dayItems,
  itemKey,
  keepUnchanged,
  mergeHeader,
  layoutDay,
  layoutHeader,
  headerOrder,
  headerPackStart,
  PACK_BACK_DAYS,
  occurrenceItems,
  parseItemKey,
  readingCompare,
  type GridItem,
  type HeaderItem,
} from "./calendar";
import { futureOccurrences, occurrenceSchedule, seriesOf } from "./repeat";
import { scheduleFields, type Schedule } from "./schedule";

const MS_DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / MS_DAY;
const at = (iso: string) => Date.parse(iso);

const timed = (id: string, start: string, end: string, tz = "Europe/Berlin", over = {}) =>
  task(id, { scheduleKind: ScheduleKind.TIMED, startAt: ts(at(start)), endAt: ts(at(end)), tz, ...over });
const allDay = (id: string, from: string, to = from, over = {}) =>
  task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: from, endDate: to, ...over });
// The order of the items is the engine's, not part of the contract: layouts sort their input.
const sortedById = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : 1));
const engineOf = (...tasks: ReturnType<typeof task>[]) => fakeEngine({ tasks });

describe("dayItems", () => {
  it("puts a timed task inside the day on the grid, in wall-clock minutes", () => {
    const e = engineOf(timed("a", "2026-11-16T08:00:00Z", "2026-11-16T09:30:00Z")); // 09:00-10:30 Berlin
    const { grid, header } = dayItems(e, day("2026-11-16"), "Europe/Berlin");
    expect(grid).toEqual([{ id: "a", task: "a", startMin: 540, endMin: 630, done: false, wontDo: false }]);
    expect(header).toEqual([]);
  });

  it("excludes trashed and backlog tasks, flags done ones", () => {
    const e = engineOf(
      timed("live", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
      timed("trashed", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", "Europe/Berlin", { deletedAt: ts(1) }),
      timed("backlog", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", "Europe/Berlin", { status: TaskStatus.BACKLOG }),
      timed("done", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", "Europe/Berlin", { status: TaskStatus.DONE }),
      allDay("trashedAll", "2026-11-16", "2026-11-16", { deletedAt: ts(1) }),
      allDay("backlogAll", "2026-11-16", "2026-11-16", { status: TaskStatus.BACKLOG }),
      allDay("doneAll", "2026-11-16", "2026-11-16", { status: TaskStatus.DONE }),
    );
    const { grid, header } = dayItems(e, day("2026-11-16"), "Europe/Berlin");
    expect(sortedById(grid).map((g) => [g.id, g.done])).toEqual([
      ["done", true],
      ["live", false],
    ]);
    expect(header.map((h) => [h.id, h.done])).toEqual([["doneAll", true]]);
  });

  it("a timed task crossing local midnight is a header item, not a grid item", () => {
    const e = engineOf(timed("night", "2026-11-16T22:00:00Z", "2026-11-17T00:00:00Z")); // 23:00-01:00 Berlin
    const d16 = dayItems(e, day("2026-11-16"), "Europe/Berlin");
    const d17 = dayItems(e, day("2026-11-17"), "Europe/Berlin");
    for (const r of [d16, d17]) {
      expect(r.grid).toEqual([]);
      expect(r.header).toEqual([{ id: "night", task: "night", from: day("2026-11-16"), to: day("2026-11-17"), startMin: 1380, done: false, wontDo: false }]);
    }
  });

  it("a task ending exactly at local midnight ends at minute 1440 of its day", () => {
    const e = engineOf(timed("late", "2026-11-16T21:00:00Z", "2026-11-16T23:00:00Z")); // 22:00-24:00 Berlin
    expect(dayItems(e, day("2026-11-16"), "Europe/Berlin").grid).toEqual([
      { id: "late", task: "late", startMin: 1320, endMin: 1440, done: false, wontDo: false },
    ]);
    expect(dayItems(e, day("2026-11-17"), "Europe/Berlin").grid).toEqual([]);
  });

  it("shows a timed card at the wall time of the zone asked for", () => {
    const e = engineOf(timed("x", "2026-11-15T23:30:00Z", "2026-11-16T00:30:00Z", "Europe/Berlin"));
    // Berlin: 00:30-01:30 on the 16th. New York: 18:30-19:30 on the 15th.
    expect(dayItems(e, day("2026-11-16"), "Europe/Berlin").grid).toEqual([{ id: "x", task: "x", startMin: 30, endMin: 90, done: false, wontDo: false }]);
    expect(dayItems(e, day("2026-11-15"), "Europe/Berlin").grid).toEqual([]);
    expect(dayItems(e, day("2026-11-15"), "America/New_York").grid).toEqual([
      { id: "x", task: "x", startMin: 1110, endMin: 1170, done: false, wontDo: false },
    ]);
    expect(dayItems(e, day("2026-11-16"), "America/New_York").grid).toEqual([]);
  });

  it("keeps an all-day bar on its floating dates whatever the zone", () => {
    const e = engineOf(allDay("trip", "2026-11-16", "2026-11-18"));
    for (const zone of ["Europe/Berlin", "America/New_York", "Pacific/Auckland"]) {
      expect(dayItems(e, day("2026-11-15"), zone).header).toEqual([]);
      expect(dayItems(e, day("2026-11-17"), zone).header).toEqual([
        { id: "trip", task: "trip", from: day("2026-11-16"), to: day("2026-11-18"), done: false, wontDo: false },
      ]);
      expect(dayItems(e, day("2026-11-19"), zone).header).toEqual([]);
    }
  });

  it("lays a 23 h spring-forward day out without NaN", () => {
    // Berlin 2026-03-29: 02:00 -> 03:00. 01:30 CET = 00:30Z, 03:30 CEST = 01:30Z.
    const e = engineOf(timed("jump", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"), timed("eve", "2026-03-29T20:00:00Z", "2026-03-29T22:00:00Z"));
    const { grid } = dayItems(e, day("2026-03-29"), "Europe/Berlin");
    expect(sortedById(grid)).toEqual([
      { id: "eve", task: "eve", startMin: 1320, endMin: 1440, done: false, wontDo: false }, // 22:00-24:00 CEST
      { id: "jump", task: "jump", startMin: 90, endMin: 210, done: false, wontDo: false }, // 01:30-03:30 wall clock
    ]);
    for (const g of grid) expect([g.startMin, g.endMin].every(Number.isFinite)).toBe(true);
    const lay = layoutDay(grid);
    for (const v of lay.values()) expect(Number.isFinite(v.column + v.columns)).toBe(true);
  });

  it("places a card in the repeated fall-back hour by wall clock", () => {
    // Berlin 2026-10-25: 03:00 CEST -> 02:00 CET. 02:30 first pass = 00:30Z, second = 01:30Z.
    const e = engineOf(timed("first", "2026-10-25T00:30:00Z", "2026-10-25T00:45:00Z"), timed("second", "2026-10-25T01:30:00Z", "2026-10-25T01:45:00Z"));
    const { grid } = dayItems(e, day("2026-10-25"), "Europe/Berlin");
    expect(sortedById(grid)).toEqual([
      { id: "first", task: "first", startMin: 150, endMin: 165, done: false, wontDo: false },
      { id: "second", task: "second", startMin: 150, endMin: 165, done: false, wontDo: false },
    ]);
  });

  it("a card that ends in the repeated hour before its wall-clock start gets no negative height", () => {
    // 02:50 CEST (00:50Z) to 02:10 CET (01:10Z): 20 minutes long, but the wall clock reads 02:50 to 02:10.
    const e = engineOf(timed("loop", "2026-10-25T00:50:00Z", "2026-10-25T01:10:00Z"));
    const { grid, header } = dayItems(e, day("2026-10-25"), "Europe/Berlin");
    expect(header).toEqual([]);
    expect(grid).toEqual([{ id: "loop", task: "loop", startMin: 170, endMin: 170, done: false, wontDo: false }]);
    // zero height in the model: the layout packs it as 15 minutes
    const next = { id: "next", task: "next", startMin: 180, endMin: 200, done: false, wontDo: false };
    expect(layoutDay([...grid, next]).get("next")).toEqual({ column: 1, columns: 2 });
    expect(layoutDay([...grid, { ...next, startMin: 185 }]).get("next")).toEqual({ column: 0, columns: 1 });
  });

  it("shows a 300-day all-day task and a 14-day timed task on every day they cover", () => {
    const e = engineOf(
      allDay("year", "2026-01-10", "2026-11-06"), // 301 days: the long bucket
      timed("fortnight", "2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z"),
    );
    for (let d = day("2026-01-10"); d <= day("2026-11-06"); d += 17) {
      expect(dayItems(e, d, "Europe/Berlin").header.map((h) => h.id)).toContain("year");
    }
    expect(dayItems(e, day("2026-11-06"), "Europe/Berlin").header.map((h) => h.id).sort()).toEqual(["fortnight", "year"]);
    expect(dayItems(e, day("2026-11-07"), "Europe/Berlin").header.map((h) => h.id)).toEqual(["fortnight"]);
    expect(dayItems(e, day("2026-11-02"), "Europe/Berlin").header.map((h) => h.id)).toContain("fortnight");
    expect(dayItems(e, day("2026-11-16"), "Europe/Berlin").header.map((h) => h.id)).toContain("fortnight");
    expect(dayItems(e, day("2026-11-17"), "Europe/Berlin").header).toEqual([]);
  });

  it("a won't-do task's grid item and header item carry wontDo, not done; a done one done only (Won't do 2026-11-22)", () => {
    const W = { status: TaskStatus.WONT_DO, completedAt: ts(1) };
    const e = engineOf(
      timed("w", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", "Europe/Berlin", W),
      allDay("wa", "2026-11-16", "2026-11-16", W),
      timed("d", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", "Europe/Berlin", { status: TaskStatus.DONE }),
    );
    const { grid, header } = dayItems(e, day("2026-11-16"), "Europe/Berlin");
    expect(sortedById(grid)).toEqual([
      { id: "d", task: "d", startMin: 660, endMin: 720, done: true, wontDo: false },
      { id: "w", task: "w", startMin: 540, endMin: 600, done: false, wontDo: true },
    ]);
    expect(header).toEqual([{ id: "wa", task: "wa", from: day("2026-11-16"), to: day("2026-11-16"), done: false, wontDo: true }]);
  });

  it("ignores unscheduled tasks and tasks of other days", () => {
    const e = engineOf(task("none"), allDay("other", "2026-11-20"), timed("t", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z"));
    expect(dayItems(e, day("2026-11-16"), "Europe/Berlin")).toEqual({ grid: [], header: [] });
  });
});

const h = (id: string, from: string, to = from): HeaderItem => ({ id, task: id, from: day(from), to: day(to), done: false, wontDo: false });

describe("mergeHeader", () => {
  const window = (e: ReturnType<typeof engineOf>, from: number, to: number, zone: string) => {
    const perDay: HeaderItem[][] = [];
    for (let d = from; d <= to; d++) perDay.push(dayItems(e, d, zone).header);
    return mergeHeader(perDay);
  };

  it("merges the per-day headers of a window into what a read of the whole window finds", () => {
    const e = engineOf(
      allDay("trip", "2026-11-14", "2026-11-17"), // multi-day all-day, starts before the window
      allDay("single", "2026-11-19"),
      allDay("year", "2026-01-10", "2026-11-06"), // ends before the window
      allDay("long", "2026-01-10", "2026-11-12"), // 307 days (the long bucket), ends before the window
      allDay("longer", "2026-02-01", "2026-12-20"), // 323 days, covers the whole window
      allDay("later", "2026-11-30"),
      timed("night", "2026-11-18T22:00:00Z", "2026-11-18T23:30:00Z"), // 23:00-00:30 Berlin: 18th to 19th
      timed("inside", "2026-11-18T08:00:00Z", "2026-11-18T09:00:00Z"),
      allDay("gone", "2026-11-16", "2026-11-16", { deletedAt: ts(1) }),
      allDay("back", "2026-11-16", "2026-11-16", { status: TaskStatus.BACKLOG }),
      allDay("done", "2026-11-17", "2026-11-17", { status: TaskStatus.DONE }),
    );
    expect(window(e, day("2026-11-16"), day("2026-11-22"), "Europe/Berlin")).toEqual([
      { id: "longer", task: "longer", from: day("2026-02-01"), to: day("2026-12-20"), done: false, wontDo: false },
      { id: "trip", task: "trip", from: day("2026-11-14"), to: day("2026-11-17"), done: false, wontDo: false },
      { id: "done", task: "done", from: day("2026-11-17"), to: day("2026-11-17"), done: true, wontDo: false },
      { id: "night", task: "night", from: day("2026-11-18"), to: day("2026-11-19"), startMin: 1380, done: false, wontDo: false },
      { id: "single", task: "single", from: day("2026-11-19"), to: day("2026-11-19"), done: false, wontDo: false },
    ]);
  });

  it("includes a 300-day bar that covers the window and none that ended before it", () => {
    const e = engineOf(allDay("cover", "2026-01-01", "2026-11-28"), allDay("over", "2026-01-01", "2026-11-10"));
    expect(window(e, day("2026-11-16"), day("2026-11-22"), "Europe/Berlin").map((h) => h.id)).toEqual(["cover"]);
  });

  it("takes the first occurrence of an id and orders by start, longer first, then id", () => {
    const a = h("a", "2026-11-16", "2026-11-17");
    const b = h("b", "2026-11-16", "2026-11-19");
    const c = h("c", "2026-11-16", "2026-11-19");
    const early = h("e", "2026-11-14");
    const merged = mergeHeader([[c, a], [a, b], [early, { ...b, done: true, wontDo: false }]]);
    expect(merged).toEqual([early, b, c, a]);
    expect(merged[1]!.done).toBe(false);
    expect(mergeHeader([])).toEqual([]);
    expect(mergeHeader([[], []])).toEqual([]);
  });

  it("finds a bar only in a zone where the task crosses midnight (Lisbon vs Berlin)", () => {
    // 23:30Z-01:30Z is 00:30-02:30 on Nov 16 in Berlin (a card, no bar) but crosses midnight in
    // Lisbon (UTC+0 in November): a bar from the 15th to the 16th.
    const e = engineOf(timed("x", "2026-11-15T23:30:00Z", "2026-11-16T01:30:00Z", "Europe/Lisbon"));
    expect(window(e, day("2026-11-16"), day("2026-11-16"), "Europe/Berlin")).toEqual([]);
    expect(window(e, day("2026-11-16"), day("2026-11-16"), "Europe/Lisbon")).toEqual([
      { id: "x", task: "x", from: day("2026-11-15"), to: day("2026-11-16"), startMin: 1410, done: false, wontDo: false },
    ]);
  });
});

const g = (id: string, startMin: number, endMin: number): GridItem => ({ id, task: id, startMin, endMin, done: false, wontDo: false });

describe("keepUnchanged", () => {
  it("is the previous list itself when nothing changed", () => {
    const prev = [g("a", 60, 120), g("b", 90, 150)];
    expect(keepUnchanged(prev, [g("a", 60, 120), g("b", 90, 150)])).toBe(prev);
    const none: GridItem[] = [];
    expect(keepUnchanged(none, [])).toBe(none);
  });

  it("keeps the objects of unchanged items and takes the changed ones", () => {
    const prev = [g("a", 60, 120), g("b", 90, 150), g("c", 200, 260)];
    const next = keepUnchanged(prev, [g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)]);
    expect(next).not.toBe(prev);
    expect(next).toEqual([g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)]);
    expect(next[0]).toBe(prev[0]);
    expect(next[1]).not.toBe(prev[1]);
    expect(next[2]).toBe(prev[2]);
    // A done flag is a change too.
    expect(keepUnchanged(prev, [{ ...g("a", 60, 120), done: true, wontDo: false }, prev[1]!, prev[2]!])[0]).toEqual({ ...g("a", 60, 120), done: true, wontDo: false });
  });

  it("follows the new order, additions and removals", () => {
    const prev = [g("a", 60, 120), g("b", 90, 150)];
    const reordered = keepUnchanged(prev, [g("b", 90, 150), g("a", 60, 120)]);
    expect(reordered).not.toBe(prev);
    expect(reordered[0]).toBe(prev[1]);
    expect(reordered[1]).toBe(prev[0]);
    const removed = keepUnchanged(prev, [g("a", 60, 120)]);
    expect(removed).toEqual([g("a", 60, 120)]);
    expect(removed[0]).toBe(prev[0]);
    const added = keepUnchanged(prev, [g("a", 60, 120), g("b", 90, 150), g("c", 0, 30)]);
    expect(added).toHaveLength(3);
    expect(added[1]).toBe(prev[1]);
    expect(keepUnchanged([], [g("a", 60, 120)])).toEqual([g("a", 60, 120)]);
  });

  it("compares header items by every field, an optional start included", () => {
    const bar: HeaderItem = { id: "h", task: "h", from: 10, to: 12, done: false, wontDo: false };
    const timedBar: HeaderItem = { id: "h", task: "h", from: 10, to: 12, startMin: 600, done: false, wontDo: false };
    const prev = [bar];
    expect(keepUnchanged(prev, [{ ...bar }])).toBe(prev);
    expect(keepUnchanged(prev, [timedBar])[0]).toBe(timedBar);
  });
});

describe("layoutDay", () => {
  it("puts two overlapping items in columns 0 and 1 of 2", () => {
    const lay = layoutDay([g("a", 60, 120), g("b", 90, 150)]);
    expect(lay.get("a")).toEqual({ column: 0, columns: 2 });
    expect(lay.get("b")).toEqual({ column: 1, columns: 2 });
  });

  it("gives separate clusters their own widths", () => {
    const lay = layoutDay([g("a", 0, 60), g("b", 60, 120), g("c", 120, 180), g("d", 130, 170)]);
    expect(lay.get("a")).toEqual({ column: 0, columns: 1 });
    expect(lay.get("b")).toEqual({ column: 0, columns: 1 });
    expect(lay.get("c")).toEqual({ column: 0, columns: 2 });
    expect(lay.get("d")).toEqual({ column: 1, columns: 2 });
  });

  it("a chain A-B-C with A and C apart reuses column 0 and all three share 2 columns", () => {
    const lay = layoutDay([g("a", 0, 60), g("b", 30, 90), g("c", 60, 120)]);
    expect(lay.get("a")).toEqual({ column: 0, columns: 2 });
    expect(lay.get("b")).toEqual({ column: 1, columns: 2 });
    expect(lay.get("c")).toEqual({ column: 0, columns: 2 });
  });

  it("packs a 5-minute task as 15 minutes", () => {
    const lay = layoutDay([g("short", 60, 65), g("next", 70, 100)]);
    expect(lay.get("short")).toEqual({ column: 0, columns: 2 });
    expect(lay.get("next")).toEqual({ column: 1, columns: 2 });
    // 15 minutes later they no longer share.
    const apart = layoutDay([g("short", 60, 65), g("next", 75, 100)]);
    expect(apart.get("next")).toEqual({ column: 0, columns: 1 });
  });

  it("orders by start, then longer first, then id, whatever the input order", () => {
    const lay = layoutDay([g("c", 60, 90), g("b", 60, 120), g("a", 60, 90)]);
    expect(lay.get("b")?.column).toBe(0); // longest first
    expect(lay.get("a")?.column).toBe(1); // then id
    expect(lay.get("c")?.column).toBe(2);
    expect(lay.get("a")?.columns).toBe(3);
  });

  it("is empty for no items", () => {
    expect(layoutDay([]).size).toBe(0);
  });
});

const RANGE = { from: day("2026-11-16"), to: day("2026-11-22") };

describe("layoutHeader", () => {
  it("packs greedily by start, then longer, then id, with column and span", () => {
    const r = layoutHeader(RANGE, [h("c", "2026-11-17"), h("b", "2026-11-16", "2026-11-17"), h("a", "2026-11-16", "2026-11-19"), h("d", "2026-11-18")]);
    const byId = new Map(r.lanes.map((l) => [l.id, l]));
    expect(byId.get("a")).toEqual({ id: "a", lane: 0, startCol: 0, span: 4 });
    expect(byId.get("b")).toEqual({ id: "b", lane: 1, startCol: 0, span: 2 });
    expect(byId.get("c")).toEqual({ id: "c", lane: 2, startCol: 1, span: 1 });
    expect(byId.get("d")).toEqual({ id: "d", lane: 1, startCol: 2, span: 1 });
    expect(r.laneCount).toBe(3);
  });

  it("clips a bar to the range", () => {
    const r = layoutHeader(RANGE, [h("wide", "2026-11-10", "2026-11-30"), h("out", "2026-11-01", "2026-11-05")]);
    expect(r.lanes).toEqual([{ id: "wide", lane: 0, startCol: 0, span: 7 }]);
  });

  it("packs a bar from its own start, not from the range's: the range's left edge moves no lane (ADR 0075)", () => {
    // `long` started before the range and `short` before it on the same day: clipped at the range's edge, `long` (the
    // longer) would pack first and take lane 0.
    const items = [hk("short", "a1", "2026-11-14"), h("long", "2026-11-14", "2026-11-17"), h("tue", "2026-11-17")];
    const lanes = (r: { from: number; to: number }) => Object.fromEntries(layoutHeader(r, items).lanes.map((l) => [l.id, l.lane]));
    expect(lanes({ from: day("2026-11-14"), to: day("2026-11-20") })).toEqual({ short: 0, long: 1, tue: 0 });
    expect(lanes(RANGE)).toEqual({ long: 1, tue: 0 });
    expect(layoutHeader(RANGE, items).lanes.find((l) => l.id === "long")).toEqual({ id: "long", lane: 1, startCol: 0, span: 2 });
  });

  it("lists only the bars in the range, and counts only their lanes", () => {
    // Before the range, `a` and `b` stand below `c` (lanes 1 and 2); in it, `c` and `d` use two lanes.
    const items = [hk("c", "a1", "2026-11-14", "2026-11-16"), h("a", "2026-11-14"), h("b", "2026-11-14"), h("d", "2026-11-16")];
    const r = layoutHeader(RANGE, items);
    expect(r.lanes.map((l) => [l.id, l.lane])).toEqual([["c", 0], ["d", 1]]);
    expect(r.laneCount).toBe(2);
  });

  it("gives a bar the same lane in every range that shows it, given the bars from the range's pack start (ADR 0075)", () => {
    // Bars of 0–6 a day over ten weeks, a third of them 2–6 days long (a seeded generator: the same each run).
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const first = day("2026-11-01");
    const bars: HeaderItem[] = [];
    for (let d = first; d < first + 70; d++) {
      for (let k = Math.floor(rand() * 7); k > 0; k--) {
        const to = d + (rand() < 0.33 ? 1 + Math.floor(rand() * 5) : 0);
        bars.push({ id: `b${bars.length}`, task: `b${bars.length}`, from: d, to, done: false, wontDo: false });
      }
    }
    const on = (d: number) => bars.filter((b) => b.from <= d && b.to >= d);
    const seen = new Map<string, number>();
    let checked = 0;
    // Every window a scroll can rest on: 21 days (the rendered window of a week), its left edge moved a day at a time.
    for (let from = first + 10; from < first + 45; from++) {
      const range = { from, to: from + 20 };
      const start = headerPackStart(from, on);
      const r = layoutHeader(range, bars.filter((b) => b.to >= start && b.from <= range.to));
      for (const l of r.lanes) {
        const was = seen.get(l.id);
        if (was !== undefined) {
          expect(l.lane, `${l.id} at ${from}`).toBe(was);
          checked++;
        }
        seen.set(l.id, l.lane);
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("places every bar, however many lanes they need", () => {
    const items = [h("a", "2026-11-16", "2026-11-18"), h("b", "2026-11-16", "2026-11-17"), h("c", "2026-11-16", "2026-11-16"), h("d", "2026-11-17", "2026-11-17")];
    const r = layoutHeader(RANGE, items);
    expect(r.laneCount).toBe(3);
    expect(r.lanes.map((l) => [l.id, l.lane])).toEqual([["a", 0], ["b", 1], ["c", 2], ["d", 2]]);
  });

  it("reports no lanes for no items", () => {
    expect(layoutHeader(RANGE, [])).toEqual({ lanes: [], laneCount: 0 });
  });
});

describe("headerPackStart", () => {
  const items = [h("x", "2026-11-10", "2026-11-12"), h("y", "2026-11-12", "2026-11-15"), h("z", "2026-11-14"), h("w", "2026-11-05", "2026-11-09")];
  const on = (d: number) => items.filter((i) => i.from <= d && i.to >= d);

  it("is the day itself when no bar crosses into it", () => {
    expect(headerPackStart(day("2026-11-16"), on)).toBe(day("2026-11-16"));
    expect(headerPackStart(day("2026-11-10"), on)).toBe(day("2026-11-10"));
  });

  it("follows the bars that cross in back to where none does: y crosses into the 14th from the 12th, x into the 12th from the 10th", () => {
    expect(headerPackStart(day("2026-11-14"), on)).toBe(day("2026-11-10"));
    expect(headerPackStart(day("2026-11-12"), on)).toBe(day("2026-11-10"));
  });

  it("a bar that starts on the day itself does not reach back", () => {
    expect(headerPackStart(day("2026-11-05"), on)).toBe(day("2026-11-05"));
  });

  it("reads back at most PACK_BACK_DAYS: a longer chain of bars is cut there", () => {
    // A 300-day bar starting every 200 days: a chain with no end.
    const chain = Array.from({ length: 20 }, (_, k): HeaderItem => ({ id: `c${k}`, task: `c${k}`, from: 20000 - 200 * k, to: 20300 - 200 * k, done: false, wontDo: false }));
    const onChain = (d: number) => chain.filter((i) => i.from <= d && i.to >= d);
    expect(headerPackStart(20050, onChain)).toBe(20050 - PACK_BACK_DAYS);
    expect(PACK_BACK_DAYS).toBe(2 * 366);
  });
});

// Header order (spec 2026-11-18 §5.2, ADR 0021): start day, then keyed by key, then unkeyed longer first, then id.
const hk = (id: string, key: string, from: string, to = from): HeaderItem => ({ ...h(id, from, to), key });

describe("headerOrder", () => {
  const order = (...xs: HeaderItem[]) => [...xs].sort(headerOrder).map((x) => x.id);

  it("an earlier start stays above a keyed later one", () => {
    expect(order(hk("late", "a1", "2026-11-17"), h("early", "2026-11-16"))).toEqual(["early", "late"]);
  });

  it("keyed before unkeyed within a start day", () => {
    expect(order(h("plain", "2026-11-16", "2026-11-20"), hk("keyed", "z9", "2026-11-16"))).toEqual(["keyed", "plain"]);
  });

  it("keyed by key", () => {
    expect(order(hk("b", "a5", "2026-11-16"), hk("a", "a7", "2026-11-16"), hk("c", "a1", "2026-11-16", "2026-11-18"))).toEqual(["c", "b", "a"]);
  });

  it("unkeyed longer first, then id", () => {
    expect(order(h("b", "2026-11-16"), h("a", "2026-11-16"), h("long", "2026-11-16", "2026-11-17"))).toEqual(["long", "a", "b"]);
  });

  it("an external event's bar after the task bars of its start day, however long and whatever its id (ADR 0045)", () => {
    const ev = (id: string, from: string, to?: string): HeaderItem => ({ ...h(id, from, to), event: true });
    expect(order(ev("a-event", "2026-11-16", "2026-11-20"), h("plain", "2026-11-16"), hk("keyed", "z9", "2026-11-16"), h("next", "2026-11-17"))).toEqual([
      "keyed",
      "plain",
      "a-event",
      "next",
    ]);
  });
});

describe("layoutHeader with header keys", () => {
  it("a short keyed bar above a long one in its group pushes the long one down over its span", () => {
    const r = layoutHeader(RANGE, [h("long", "2026-11-16", "2026-11-18"), hk("short", "a1", "2026-11-16"), h("next", "2026-11-17")]);
    const lane = new Map(r.lanes.map((l) => [l.id, l.lane]));
    expect([lane.get("short"), lane.get("long"), lane.get("next")]).toEqual([0, 1, 0]);
  });

  it("an earlier group stays on top whatever the keys", () => {
    const r = layoutHeader(RANGE, [hk("tue", "a1", "2026-11-17"), h("mon", "2026-11-16", "2026-11-17")]);
    const lane = new Map(r.lanes.map((l) => [l.id, l.lane]));
    expect([lane.get("mon"), lane.get("tue")]).toEqual([0, 1]);
  });

  it("a key change shows the new order at once", () => {
    expect(layoutHeader(RANGE, [hk("a", "a1", "2026-11-16"), hk("b", "a2", "2026-11-16")]).lanes.map((l) => [l.id, l.lane])).toEqual([["a", 0], ["b", 1]]);
    const swapped = [hk("a", "a3", "2026-11-16"), hk("b", "a2", "2026-11-16")];
    expect(layoutHeader(RANGE, swapped).lanes.map((l) => [l.id, l.lane])).toEqual([["b", 0], ["a", 1]]);
  });

  it("mergeHeader orders the window by headerOrder", () => {
    expect(mergeHeader([[h("x", "2026-11-16"), hk("y", "a1", "2026-11-16")], [hk("z", "a0z", "2026-11-17")]]).map((i) => i.id)).toEqual(["y", "x", "z"]);
  });
});

describe("header keys on items", () => {
  it("dayItems carries a task's header key, and none when it is empty", () => {
    const e = engineOf(allDay("k", "2026-11-16", "2026-11-16", { headerSortKey: "a3" }), allDay("n", "2026-11-16"));
    const header = dayItems(e, day("2026-11-16"), "Europe/Berlin").header;
    expect(header.find((i) => i.id === "k")?.key).toBe("a3");
    expect("key" in header.find((i) => i.id === "n")!).toBe(false);
  });

  it("occurrenceItems carries the series' key", () => {
    const e = engineOf(repeating("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { headerSortKey: "b1" }));
    expect(occurrenceItems(calendarSeries(e.repeatingTasks()), day("2026-11-23"), "Europe/Berlin", () => -Infinity).header[0]?.key).toBe("b1");
  });
});

// M5b spec §4.3 (ADR 0017): every occurrence of a repeating task on the calendar.
const BERLIN = "Europe/Berlin";
const timedOn = (start: string, end: string, tz: string): Schedule => ({ kind: "timed", startAt: instantOfMs(at(start)), endAt: instantOfMs(at(end)), tz });
/** C1 off: no rendered day is before a series' today. */
const always = () => -Infinity;
const occ = (e: ReturnType<typeof engineOf>, d: number, zone = BERLIN, todayIn: (zone: string) => number = always) =>
  occurrenceItems(calendarSeries(e.repeatingTasks()), d, zone, todayIn);

describe("itemKey", () => {
  it("is the task id, with the date only for a virtual occurrence; parseItemKey reads it back", () => {
    expect(itemKey("s")).toBe("s");
    expect(itemKey("s", "2026-11-23")).toBe("s");
    expect(itemKey("s", "2026-11-23", true)).toBe("s/2026-11-23");
    expect(parseItemKey("s/2026-11-23")).toEqual({ task: "s", occ: "2026-11-23" });
    expect(parseItemKey("s")).toEqual({ task: "s" });
  });
});

describe("dayItems of repeating tasks", () => {
  it("every item carries its task; a due-mode series' item its current occurrence, a completion-mode or done one none", () => {
    const e = engineOf(
      timed("plain", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
      repeating("due", "FREQ=DAILY", "2026-11-16"),
      repeating("comp", "FREQ=DAILY", "2026-11-16", { repeatMode: RepeatMode.COMPLETION }),
      repeating("over", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE }),
      // 20:30 in New York on the 15th is 02:30 on the 16th in Berlin: the occurrence is New York's date.
      repeating("ny", "FREQ=DAILY", timedOn("2026-11-16T01:30:00Z", "2026-11-16T02:30:00Z", "America/New_York")),
    );
    const { grid, header } = dayItems(e, day("2026-11-16"), BERLIN);
    expect(sortedById(grid)).toEqual([
      { id: "ny", task: "ny", occ: "2026-11-15", startMin: 150, endMin: 210, done: false, wontDo: false },
      { id: "plain", task: "plain", startMin: 540, endMin: 600, done: false, wontDo: false },
    ]);
    expect(sortedById(header)).toEqual([
      { id: "comp", task: "comp", from: day("2026-11-16"), to: day("2026-11-16"), done: false, wontDo: false },
      { id: "due", task: "due", occ: "2026-11-16", from: day("2026-11-16"), to: day("2026-11-16"), done: false, wontDo: false },
      { id: "over", task: "over", from: day("2026-11-16"), to: day("2026-11-16"), done: true, wontDo: false },
    ]);
  });
});

describe("occurrenceItems", () => {
  it("an all-day weekly series: a virtual bar keyed id/date on each later rule date, none on its current date or between", () => {
    const e = engineOf(repeating("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    expect(occ(e, day("2026-11-16"))).toEqual({ grid: [], header: [] });
    expect(occ(e, day("2026-11-19"))).toEqual({ grid: [], header: [] });
    expect(occ(e, day("2026-11-23"))).toEqual({
      grid: [],
      header: [{ id: "s/2026-11-23", task: "s", occ: "2026-11-23", virtual: true, from: day("2026-11-23"), to: day("2026-11-23"), done: false, wontDo: false }],
    });
    expect(occ(e, day("2026-11-30")).header.map((i) => i.id)).toEqual(["s/2026-11-30"]);
  });

  it("a repeating subtask draws its occurrences as a top-level series does (ADR 0068)", () => {
    const e = engineOf(task("p"), repeating("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { parentTaskId: "p" }));
    expect(dayItems(e, day("2026-11-16"), BERLIN).header.map((i) => [i.id, i.occ])).toEqual([["s", "2026-11-16"]]);
    expect(occ(e, day("2026-11-23")).header.map((i) => [i.id, i.task, i.occ])).toEqual([["s/2026-11-23", "s", "2026-11-23"]]);
  });

  it("a 3-day series shows each occurrence on every day it covers, the window's header once per occurrence", () => {
    const e = engineOf(repeating("s", "FREQ=WEEKLY;BYDAY=SA", { kind: "allDay", start: "2026-11-14", end: "2026-11-16" }));
    const sat = { id: "s/2026-11-21", task: "s", occ: "2026-11-21", virtual: true as const, from: day("2026-11-21"), to: day("2026-11-23"), done: false, wontDo: false };
    for (const d of ["2026-11-21", "2026-11-22", "2026-11-23"]) expect(occ(e, day(d)).header).toEqual([sat]);
    expect(occ(e, day("2026-11-24")).header).toEqual([]);
    // The week Mon 23 – Sun 29: the occurrence from Saturday runs in, the next one starts on the 28th.
    const perDay = [];
    for (let d = day("2026-11-23"); d <= day("2026-11-29"); d++) perDay.push([...dayItems(e, d, BERLIN).header, ...occ(e, d).header]);
    expect(mergeHeader(perDay).map((i) => [i.id, i.from, i.to])).toEqual([
      ["s/2026-11-21", day("2026-11-21"), day("2026-11-23")],
      ["s/2026-11-28", day("2026-11-28"), day("2026-11-30")],
    ]);
  });

  it("a timed daily series in New York seen from Berlin: New York dates, at the Berlin wall clock", () => {
    const e = engineOf(
      repeating("ny", "FREQ=DAILY", timedOn("2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York")), // 09:00 NY = 15:00 Berlin
      repeating("late", "FREQ=DAILY", timedOn("2026-11-17T01:30:00Z", "2026-11-17T02:30:00Z", "America/New_York")), // 20:30 NY on the 16th = 02:30 Berlin on the 17th
    );
    expect(occ(e, day("2026-11-16"))).toEqual({ grid: [], header: [] });
    expect(sortedById(occ(e, day("2026-11-17")).grid)).toEqual([{ id: "ny/2026-11-17", task: "ny", occ: "2026-11-17", virtual: true, startMin: 900, endMin: 960, done: false, wontDo: false }]);
    expect(sortedById(occ(e, day("2026-11-18")).grid)).toEqual([
      { id: "late/2026-11-17", task: "late", occ: "2026-11-17", virtual: true, startMin: 150, endMin: 210, done: false, wontDo: false },
      { id: "ny/2026-11-18", task: "ny", occ: "2026-11-18", virtual: true, startMin: 900, endMin: 960, done: false, wontDo: false },
    ]);
  });

  it("places every occurrence where dayItems would place it as a task, across both Berlin DST changes and in another zone", () => {
    const series = [
      repeating("night", "FREQ=DAILY", timedOn("2026-03-24T00:30:00Z", "2026-03-24T01:30:00Z", BERLIN)), // 01:30-02:30 CET: the spring gap on the 29th
      repeating("fall", "FREQ=DAILY", timedOn("2026-10-21T00:30:00Z", "2026-10-21T01:00:00Z", BERLIN)), // 02:30 CEST: the repeated hour on the 25th
      repeating("eve", "FREQ=DAILY", timedOn("2026-03-24T22:00:00Z", "2026-03-25T00:00:00Z", BERLIN)), // 23:00-01:00: a bar every night
      repeating("ny", "FREQ=WEEKLY;BYDAY=MO,TH,SA", timedOn("2026-03-23T03:00:00Z", "2026-03-23T04:00:00Z", "America/New_York")),
      repeating("ny2", "FREQ=DAILY", timedOn("2026-10-20T14:00:00Z", "2026-10-20T15:00:00Z", "America/New_York")),
    ];
    const e = engineOf(...series);
    const strip = ({ startMin, endMin, from, to }: Partial<GridItem & HeaderItem>) => ({ startMin, endMin, from, to });
    for (const [first, last] of [["2026-03-25", "2026-04-02"], ["2026-10-22", "2026-10-30"]] as const) {
      for (let d = day(first); d <= day(last); d++) {
        const expected: object[] = [];
        for (const t of series) {
          const s = seriesOf(t)!;
          for (const o of futureOccurrences(s, d - 3, d + 3)) {
            const plain = task(`${t.id}/x`, scheduleFields(occurrenceSchedule(s, o)));
            const items = dayItems(engineOf(plain), d, BERLIN);
            for (const i of [...items.grid, ...items.header]) expected.push({ key: itemKey(t.id, new Date(o * 86_400_000).toISOString().slice(0, 10), true), ...strip(i) });
          }
        }
        const got = occ(e, d);
        const actual = [...got.grid, ...got.header].map((i) => ({ key: i.id, ...strip(i) }));
        const order = (xs: { key: string }[]) => [...xs].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        expect(order(actual), `day ${new Date(d * 86_400_000).toISOString().slice(0, 10)}`).toEqual(order(expected as { key: string }[]));
      }
    }
  });

  it("leaves out exdates and the dates past COUNT", () => {
    const e = engineOf(repeating("s", "FREQ=DAILY;COUNT=3", "2026-11-16", { exdates: ["2026-11-17"] }));
    expect(occ(e, day("2026-11-17")).header).toEqual([]);
    expect(occ(e, day("2026-11-18")).header.map((i) => i.id)).toEqual(["s/2026-11-18"]);
    expect(occ(e, day("2026-11-19")).header).toEqual([]);
  });

  it("draws nothing for a completion-mode, done, trashed or backlog series", () => {
    const e = engineOf(
      repeating("comp", "FREQ=DAILY", "2026-11-16", { repeatMode: RepeatMode.COMPLETION }),
      repeating("done", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE }),
      repeating("gone", "FREQ=DAILY", "2026-11-16", { deletedAt: ts(1) }),
      repeating("back", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.BACKLOG }),
    );
    expect(calendarSeries(e.repeatingTasks())).toEqual([]);
    expect(occ(e, day("2026-11-18"))).toEqual({ grid: [], header: [] });
  });

  it("C1: none on a day before the series' today; one begun before today that still covers it shows", () => {
    const e = engineOf(
      repeating("s", "FREQ=WEEKLY;BYDAY=SA", { kind: "allDay", start: "2026-11-14", end: "2026-11-16" }),
      repeating("ny", "FREQ=DAILY", timedOn("2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York")),
    );
    const asked: string[] = [];
    const todayIn = (zone: string) => (asked.push(zone), day("2026-11-22"));
    expect(occ(e, day("2026-11-21"), BERLIN, todayIn)).toEqual({ grid: [], header: [] });
    expect(occ(e, day("2026-11-22"), BERLIN, todayIn).header.map((i) => i.id)).toEqual(["s/2026-11-21"]);
    expect(occ(e, day("2026-11-22"), BERLIN, todayIn).grid.map((i) => i.id)).toEqual(["ny/2026-11-22"]);
    // An all-day series' today is the calendar's (the device's), a timed one's that of its zone.
    expect(new Set(asked)).toEqual(new Set([BERLIN, "America/New_York"]));
  });
});

describe("occurrenceItems: C1 across zones", () => {
  it("a timed series in a zone ahead of the device's: each occurrence by its own zone's today, drawn on the device's day", () => {
    // Daily 03:00 in Berlin; the device is in New York at 2026-11-17T01:30Z: 02:30 on the 17th in
    // Berlin (its today), 20:30 on the 16th in New York. Berlin's 17th is New York's 16th at 21:00.
    const e = engineOf(repeating("s", "FREQ=DAILY", timedOn("2026-11-15T02:00:00Z", "2026-11-15T03:00:00Z", BERLIN)));
    const todays: Record<string, number> = { [BERLIN]: day("2026-11-17"), "America/New_York": day("2026-11-16") };
    const todayIn = (zone: string) => todays[zone]!;
    const ny = "America/New_York";
    expect(occ(e, day("2026-11-16"), ny, todayIn).grid).toEqual([
      { id: "s/2026-11-17", task: "s", occ: "2026-11-17", virtual: true, startMin: 1260, endMin: 1320, done: false, wontDo: false },
    ]);
    // Berlin's 16th (New York's 15th at 21:00) is past in Berlin: not drawn.
    expect(occ(e, day("2026-11-15"), ny, todayIn).grid).toEqual([]);
    expect(occ(e, day("2026-11-17"), ny, todayIn).grid.map((i) => i.id)).toEqual(["s/2026-11-18"]);
  });
});

describe("mergeHeader of occurrences", () => {
  it("keeps two occurrences of one all-day series and the series' own bar", () => {
    const e = engineOf(repeating("s", "FREQ=DAILY", { kind: "allDay", start: "2026-11-16", end: "2026-11-17" }));
    const perDay = [];
    for (let d = day("2026-11-16"); d <= day("2026-11-18"); d++) perDay.push([...dayItems(e, d, BERLIN).header, ...occ(e, d).header]);
    expect(mergeHeader(perDay).map((i) => i.id)).toEqual(["s", "s/2026-11-17", "s/2026-11-18"]);
  });
});

describe("readingCompare", () => {
  const Z = "Europe/Berlin";
  const ad = (iso: string, to = iso): Schedule => ({ kind: "allDay", start: iso, end: to });
  const tm = (iso: string, minute: number, len = 60): Schedule => {
    const startAt = atWallTime(parseIsoDate(iso), minute, Z);
    return { kind: "timed", startAt, endAt: startAt.add({ minutes: len }), tz: Z };
  };
  const none: Schedule = { kind: "none" };
  const sign = (a: Schedule, b: Schedule) => Math.sign(readingCompare(a, b, Z));
  it("puts the earlier start day first, whatever the kind", () => {
    expect(sign(ad("2026-11-16"), ad("2026-11-17"))).toBe(-1);
    expect(sign(tm("2026-11-17", 60), ad("2026-11-16"))).toBe(1);
    expect(sign(tm("2026-11-16", 23 * 60), ad("2026-11-17"))).toBe(-1);
  });
  it("puts an all-day schedule before a timed one on the same start day, a multi-day one by its start", () => {
    expect(sign(ad("2026-11-16"), tm("2026-11-16", 0))).toBe(-1);
    expect(sign(tm("2026-11-16", 0), ad("2026-11-16", "2026-11-20"))).toBe(1);
  });
  it("orders timed schedules of one day by start minute, equal ones as equal", () => {
    expect(sign(tm("2026-11-16", 9 * 60), tm("2026-11-16", 10 * 60))).toBe(-1);
    expect(sign(tm("2026-11-16", 9 * 60, 30), tm("2026-11-16", 9 * 60, 90))).toBe(0);
    expect(sign(ad("2026-11-16"), ad("2026-11-16", "2026-11-18"))).toBe(0);
  });
  it("reads the wall clock of the zone: 23:30 UTC is the next Berlin day", () => {
    const late: Schedule = { kind: "timed", startAt: instantOfMs(at("2026-11-16T23:30:00Z")), endAt: instantOfMs(at("2026-11-17T00:30:00Z")), tz: Z };
    expect(sign(late, tm("2026-11-17", 60))).toBe(-1);
  });
  it("puts an unscheduled item after every scheduled one, and two of them equal", () => {
    expect(sign(none, ad("2099-01-01"))).toBe(1);
    expect(sign(tm("2026-11-16", 0), none)).toBe(-1);
    expect(sign(none, none)).toBe(0);
    const sorted = [none, tm("2026-11-17", 60), none, ad("2026-11-16")].sort((a, b) => readingCompare(a, b, Z));
    expect(sorted.map((s) => s.kind)).toEqual(["allDay", "timed", "none", "none"]);
  });
});
