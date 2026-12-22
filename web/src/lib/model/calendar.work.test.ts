import { jsWork } from "../../../test/js-work";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay } from "../core/time";
import { calendarSeries, dayItems, headerPackStart, layoutDay, layoutHeader, mergeHeader, occurrenceItems, type HeaderItem } from "./calendar";
import type { SyncEngine } from "../sync";
import { localEngine } from "../../../test/sync-harness";
import { list, mut, repeating, task, ts } from "../../../test/sync-fixtures";

// A day holds 80 timed cards (overlapping, 15 to 120 minutes), 10 timed bars crossing midnight and 10 all-day tasks (some
// multi-day), in Europe/Berlin, on store rows.
let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

const ZONE = "Europe/Berlin";
const MS_DAY = 86_400_000;
const FIRST = Date.parse("2026-09-01T00:00:00Z") / MS_DAY;
const PER_DAY = 100;
const iso = (d: number) => new Date(d * MS_DAY).toISOString().slice(0, 10);
const pad = (n: number, w: number) => String(n).padStart(w, "0");

function seed(days: number) {
  const tasks = [];
  for (let d = 0; d < days; d++) {
    const base = (FIRST + d) * MS_DAY;
    for (let k = 0; k < PER_DAY; k++) {
      const id = `t${pad(d, 3)}${pad(k, 3)}`;
      if (k < 80) {
        // 07:00 to 19:55 Berlin-ish (UTC+1/+2), 15 to 120 minutes
        const start = base + (5 * 60 + (k * 11) % 780) * 60_000;
        tasks.push(task(id, { scheduleKind: ScheduleKind.TIMED, startAt: ts(start), endAt: ts(start + (15 + (k % 8) * 15) * 60_000), tz: ZONE }));
      } else if (k < 90) {
        // from 22:30 UTC into the next day: crosses midnight in Berlin
        const start = base + (21 * 60 + 30) * 60_000;
        tasks.push(task(id, { scheduleKind: ScheduleKind.TIMED, startAt: ts(start), endAt: ts(start + (180 + k * 10) * 60_000), tz: ZONE }));
      } else {
        tasks.push(task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(FIRST + d), endDate: iso(FIRST + d + (k % 4)) }));
      }
    }
  }
  return tasks;
}

async function seeded(days: number, more: ReturnType<typeof seedSeries> = []): Promise<SyncEngine> {
  await engine?.stop();
  engine = await localEngine({ lists: [list("l1")], tasks: [...seed(days), ...more] });
  expect(engine.tasks.size).toBe(days * PER_DAY + more.length);
  return engine;
}

describe("a day's work", () => {
  it("deriving and laying out a day of 100 tasks does not grow with the days around it", async () => {
    const day = async (days: number) => {
      const e = await seeded(days);
      const derive = () => {
        const { grid, header } = dayItems(e, FIRST + 10, ZONE);
        return { cards: layoutDay(grid).size, bars: header.length };
      };
      expect(derive().cards).toBeGreaterThanOrEqual(80);
      return jsWork(derive);
    };
    const among20 = await day(20);
    expect.soft(among20).toBeLessThanOrEqual(9_000);
    expect.soft(await day(60)).toBeLessThanOrEqual(9_000);
  });

  it("the header of 21 days merges and packs each bar once", async () => {
    const e = await seeded(30);
    const headers = Array.from({ length: 21 }, (_, k) => dayItems(e, FIRST + 5 + k, ZONE).header); // the calendar memoizes these per day
    const pack = () => layoutHeader({ from: FIRST + 5, to: FIRST + 25 }, mergeHeader(headers));
    expect(pack().lanes.length).toBeGreaterThan(200);
    expect(jsWork(pack)).toBeLessThanOrEqual(90_000);
  });

  it("a header packed from a year back (ADR 0075) stays small", () => {
    // The worst a window change costs: a 366-day bar takes the pack start back to its start, and every day of that year
    // has 6 bars, every other one 3 days long, so the chain never breaks before it.
    const start = FIRST;
    const bar = (id: string, from: number, to: number): HeaderItem => ({ id, task: id, from, to, done: false, wontDo: false });
    const bars: HeaderItem[] = [bar("year", start, start + 365)];
    for (let d = start; d < start + 420; d++) for (let i = 0; i < 6; i++) bars.push(bar(`b${d}-${i}`, d, d + (i % 2 ? 2 : 0)));
    const days = new Map<number, HeaderItem[]>();
    for (const b of bars) for (let d = b.from; d <= b.to; d++) (days.get(d) ?? days.set(d, []).get(d)!).push(b);
    const on = (d: number) => days.get(d) ?? [];
    const from = start + 365;
    let packFrom = from;
    const pack = () => {
      packFrom = headerPackStart(from, on);
      const lists: (readonly HeaderItem[])[] = [];
      for (let d = packFrom; d <= from + 20; d++) lists.push(on(d));
      return layoutHeader({ from, to: from + 20 }, mergeHeader(lists));
    };
    pack();
    expect(from - packFrom).toBeGreaterThan(360);
    expect(jsWork(pack)).toBeLessThanOrEqual(200_000);
  });
});

// The calendar builds its series list once per change (`calendarSeries` over `repeatingTasks()`, which reads the store
// rows) and every rendered day expands that plain list (`occurrenceItems`). The mix: 40 daily, 80 weekly, 80 monthly /
// yearly; half timed in the device zone (one in ten crossing midnight), a few in New York, the rest all-day (one in eight
// over three days); anchors up to a year before the window.
const SERIES_RULES = [
  "FREQ=DAILY",
  "FREQ=DAILY;INTERVAL=2",
  "FREQ=WEEKLY;BYDAY=MO",
  "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH",
  "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=200",
  "FREQ=MONTHLY;BYMONTHDAY=16",
  "FREQ=MONTHLY;BYMONTHDAY=-1",
  "FREQ=MONTHLY;BYDAY=3MO",
  "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11",
];
const WINDOW = Date.parse("2026-11-16T00:00:00Z") / MS_DAY; // a Monday

function seedSeries() {
  const out = [];
  for (let i = 0; i < 200; i++) {
    const anchor = WINDOW - 365 + ((i * 37) % 360);
    const rule = SERIES_RULES[i % SERIES_RULES.length]!;
    const exdates = i % 7 === 0 ? [iso(WINDOW + 8), iso(WINDOW + 15)] : [];
    const id = `s${pad(i, 3)}`;
    if (i % 2 === 0) {
      const zone = i % 20 === 4 ? "America/New_York" : ZONE;
      const minute = i % 10 === 0 ? 23 * 60 : 8 * 60 + (i % 9) * 60;
      const start = atWallTime(dateOfEpochDay(anchor), minute, zone);
      out.push(repeating(id, rule, { kind: "timed", startAt: start, endAt: start.add({ minutes: 30 + (i % 4) * 30 }), tz: zone }, { exdates }));
    } else {
      out.push(repeating(id, rule, { kind: "allDay", start: iso(anchor), end: iso(anchor + (i % 8 === 1 ? 2 : 0)) }, { exdates }));
    }
  }
  return out;
}

// The calendar's `todayIn`: a lookup of each zone's today (C1); the window's first day, so every day counts.
const todays = new Map([
  [ZONE, WINDOW],
  ["America/New_York", WINDOW],
]);
const todayIn = (zone: string) => todays.get(zone) ?? WINDOW;

describe("the occurrences' work", () => {
  it("one day of 200 series is a few steps a series", async () => {
    const e = await seeded(10, seedSeries());
    const series = calendarSeries(e.repeatingTasks());
    expect(series).toHaveLength(200);
    const day = () => occurrenceItems(series, WINDOW + 3, ZONE, todayIn);
    const r = day();
    expect(r.grid.length + r.header.length).toBeGreaterThan(20);
    expect(jsWork(day)).toBeLessThanOrEqual(9_500);
  });

  it("one series changed reads that series again and no other", async () => {
    const e = await seeded(10, seedSeries());
    const id = [...e.repeatingTasks()][53]!.id;
    calendarSeries(e.repeatingTasks());
    const same = jsWork(() => calendarSeries(e.repeatingTasks()));
    e.mutate([mut(uuidv7(), Op.UPDATE, id, { task: { exdates: [iso(WINDOW + 3)] }, paths: ["exdates"] })]);
    const changed = jsWork(() => calendarSeries(e.repeatingTasks()));
    expect.soft(same).toBeLessThanOrEqual(1_500);
    expect.soft(changed - same, "the changed series").toBeLessThanOrEqual(300);
  });
});
