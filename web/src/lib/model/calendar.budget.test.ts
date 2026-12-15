import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay } from "../core/time";
import { calendarSeries, dayItems, headerPackStart, layoutDay, layoutHeader, mergeHeader, occurrenceItems, type HeaderItem } from "./calendar";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { list, mut, repeating, task, ts } from "../../../test/sync-fixtures";

// Budget of M3a spec §11: `dayItems` + `layoutDay` for a day of 100 tasks <= 2 ms p95, out of
// 10 000 tasks (100 days of 100). A day holds 80 timed cards (overlapping, 15 to 120 minutes), 10
// timed bars crossing midnight and 10 all-day tasks (some multi-day). Real engine and zone
// (Europe/Berlin, the days around the October DST change included), real timers; the numbers are
// printed so they can be reported. The header of a 21-day window is `mergeHeader` of the per-day headers (memoized per day by the
// calendar, so they are read once, outside the timing) plus `layoutHeader`: <= 0.5 ms p95 (ruling P16).
let env: Env | undefined;
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

const ZONE = "Europe/Berlin";
const MS_DAY = 86_400_000;
const FIRST = Date.parse("2026-09-01T00:00:00Z") / MS_DAY;
const DAYS = 100;
const PER_DAY = 100;
const iso = (d: number) => new Date(d * MS_DAY).toISOString().slice(0, 10);
const pad = (n: number, w: number) => String(n).padStart(w, "0");

function seed() {
  const tasks = [];
  for (let d = 0; d < DAYS; d++) {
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

const p = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

async function seeded() {
  env = makeEnv();
  env.srv.snapshot = { syncId: 5n, lists: [list("l1")], tasks: seed() };
  await env.engine.start();
  await until(() => env!.engine.tasks.size === DAYS * PER_DAY);
  return env.engine;
}

describe("calendar budgets", () => {
  it("dayItems + layoutDay for a day of 100 tasks <= 2 ms p95 (500 runs, 10k tasks)", async () => {
    const engine = await seeded();
    for (let i = 0; i < 30; i++) layoutDay(dayItems(engine, FIRST + 10 + i, ZONE).grid); // warm up
    const times: number[] = [];
    let cards = 0;
    let bars = 0;
    for (let i = 0; i < 500; i++) {
      const day = FIRST + 5 + (i % 90); // the October change (2026-10-25) is in there
      const t0 = performance.now();
      const { grid, header } = dayItems(engine, day, ZONE);
      const lay = layoutDay(grid);
      times.push(performance.now() - t0);
      cards = lay.size;
      bars = header.length;
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] dayItems + layoutDay (${cards} cards, ${bars} bars): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(cards).toBeGreaterThanOrEqual(80);
    expect(p95).toBeLessThanOrEqual(2);
  });

  it("mergeHeader of 21 days' headers + layoutHeader <= 0.5 ms p95 (300 runs)", async () => {
    const engine = await seeded();
    const times: number[] = [];
    let n = 0;
    const headers = Array.from({ length: DAYS }, (_, k) => dayItems(engine, FIRST + k, ZONE).header); // not timed: memoized per day
    for (let i = 0; i < 330; i++) {
      const at = 5 + (i % 60);
      const from = FIRST + at;
      const perDay = headers.slice(at, at + 21);
      const t0 = performance.now();
      const r = layoutHeader({ from, to: from + 20 }, mergeHeader(perDay));
      const t = performance.now() - t0;
      if (i >= 30) times.push(t); // the first 30 warm up
      n = r.lanes.length;
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] mergeHeader + layoutHeader 21 days (${n} bars): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(0);
    expect(p95).toBeLessThanOrEqual(0.5);
  });

  it("a header packed from a year back (a year-long bar and 6 bars a day, ADR 0075): headerPackStart + mergeHeader + layoutHeader <= 0.5 ms p95 (300 runs)", () => {
    // The worst a window change costs: a 366-day bar takes the pack start back to its start, and every day of that year
    // has 6 bars, every other one 3 days long, so the chain never breaks before it. The per-day lists are memoized by
    // the calendar (not timed).
    const start = FIRST;
    const bar = (id: string, from: number, to: number): HeaderItem => ({ id, task: id, from, to, done: false, wontDo: false });
    const bars: HeaderItem[] = [bar("year", start, start + 365)];
    for (let d = start; d < start + 420; d++) for (let i = 0; i < 6; i++) bars.push(bar(`b${d}-${i}`, d, d + (i % 2 ? 2 : 0)));
    const days = new Map<number, HeaderItem[]>();
    for (const b of bars) for (let d = b.from; d <= b.to; d++) (days.get(d) ?? days.set(d, []).get(d)!).push(b);
    const on = (d: number) => days.get(d) ?? [];
    const times: number[] = [];
    let n = 0;
    let back = 0;
    for (let i = 0; i < 330; i++) {
      const from = start + 360 + (i % 40);
      const t0 = performance.now();
      const packFrom = headerPackStart(from, on);
      const lists: (readonly HeaderItem[])[] = [];
      for (let d = packFrom; d <= from + 20; d++) lists.push(on(d));
      const r = layoutHeader({ from, to: from + 20 }, mergeHeader(lists));
      const t = performance.now() - t0;
      if (i >= 30) times.push(t);
      n = r.lanes.length;
      back = from - packFrom;
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] a year's chain: pack ${back} days back, ${n} bars laid out: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(back).toBeGreaterThan(360);
    expect(p95).toBeLessThanOrEqual(0.5);
  });
});

// Budgets of M5b spec §11.2 (controller ruling C6): the calendar builds its series list once per
// change (`calendarSeries` over `repeatingTasks()`, which reads the store rows) and every rendered
// day expands that plain list (`occurrenceItems`). On store rows (`$state` proxies, a real engine),
// so the cost of reading them shows: one day of 200 series <= 0.5 ms p95; one series changed, the
// list rebuilt and 21 days re-derived <= 4 ms p95. The mix (spec §11.2's, × 4): 40 daily, 80 weekly,
// 80 monthly / yearly; half timed in the device zone (one in ten crossing midnight), a few in New
// York, the rest all-day (one in eight over three days); anchors up to a year before the window.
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

async function seededSeries() {
  env = makeEnv();
  env.srv.snapshot = { syncId: 5n, lists: [list("l1")], tasks: [...seed(), ...seedSeries()] };
  await env.engine.start();
  await until(() => env!.engine.tasks.size === DAYS * PER_DAY + 200);
  return env.engine;
}

// The calendar's `todayIn`: a lookup of each zone's today (C1); the window's first day, so every day counts.
const todays = new Map([
  [ZONE, WINDOW],
  ["America/New_York", WINDOW],
]);
const todayIn = (zone: string) => todays.get(zone) ?? WINDOW;

describe("calendar occurrence budgets", () => {
  it("occurrenceItems for one day of 200 series <= 0.5 ms p95 (500 runs, store rows)", async () => {
    const engine = await seededSeries();
    const series = calendarSeries(engine.repeatingTasks());
    expect(series).toHaveLength(200);
    for (let i = 0; i < 50; i++) occurrenceItems(series, WINDOW + (i % 21), ZONE, todayIn); // warm up
    const times: number[] = [];
    let items = 0;
    for (let i = 0; i < 500; i++) {
      const day = WINDOW + (i % 21);
      const t0 = performance.now();
      const r = occurrenceItems(series, day, ZONE, todayIn);
      times.push(performance.now() - t0);
      items += r.grid.length + r.header.length;
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] occurrenceItems 1 day, 200 series (${(items / 500).toFixed(1)} items a day): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(items / 500).toBeGreaterThan(20);
    expect(p95).toBeLessThanOrEqual(0.5);
  });

  it("one series changed: calendarSeries + 21 days' occurrenceItems <= 4 ms p95 (300 runs, store rows)", async () => {
    const engine = await seededSeries();
    const ids = [...engine.repeatingTasks()].map((t) => t.id);
    const times: number[] = [];
    let items = 0;
    for (let i = 0; i < 330; i++) {
      // A change of one series' repeat fields (its memo misses), applied before the timing.
      const id = ids[(i * 53) % ids.length]!;
      const exdates = i % 2 === 0 ? [iso(WINDOW + 3 + (i % 15))] : [];
      engine.mutate([mut(uuidv7(), Op.UPDATE, id, { task: { exdates }, paths: ["exdates"] })]);
      const t0 = performance.now();
      const series = calendarSeries(engine.repeatingTasks());
      for (let d = WINDOW; d < WINDOW + 21; d++) {
        const r = occurrenceItems(series, d, ZONE, todayIn);
        items += r.grid.length + r.header.length;
      }
      const t = performance.now() - t0;
      if (i >= 30) times.push(t); // the first 30 warm up
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] one series changed -> calendarSeries + 21 days (200 series): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms (${items})`);
    expect(p95).toBeLessThanOrEqual(4);
  });
});
