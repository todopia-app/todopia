import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { taskStore } from "./store.svelte";
import { LONG_BUCKET } from "./day-index";
import { mut, task, ts } from "../../../test/sync-fixtures";
import { Cell, derived } from "../../../test/reactive.svelte";

// Budgets of spec §4 on the `day` index, 10 000 tasks: re-indexing one task (single-key, the
// worst case of a 62-day row shifted, and long <-> bucketed), the 21-day read, and that read
// through a `$derived` the way a selector does it.
// Real timers; numbers are printed so they can be reported.

const DAY_MS = 86_400_000;
const START = Date.parse("2026-06-01T00:00:00Z") / DAY_MS;

function populated() {
  const s = taskStore();
  for (let i = 0; i < 10_000; i++) {
    const d = START + (i % 365);
    const row =
      i % 3 === 0
        ? task(`t${i}`, {
            sortKey: `a${i}`,
            scheduleKind: ScheduleKind.TIMED,
            startAt: ts(d * DAY_MS + 9 * 3_600_000),
            endAt: ts(d * DAY_MS + 12 * 3_600_000),
            tz: "Europe/Berlin",
          })
        : i % 3 === 1
          ? task(`t${i}`, {
              sortKey: `a${i}`,
              scheduleKind: ScheduleKind.ALL_DAY,
              startDate: new Date(d * DAY_MS).toISOString().slice(0, 10),
              endDate: new Date((d + (i % 5)) * DAY_MS).toISOString().slice(0, 10),
            })
          : task(`t${i}`, { sortKey: `a${i}` });
    s.applyConfirmed(row, row.id);
    s.recompute(row.id, []);
  }
  for (let i = 0; i < 20; i++) {
    const row = task(`long${i}`, {
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    s.applyConfirmed(row, row.id);
    s.recompute(row.id, []);
  }
  return s;
}

const iso = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);
const p95 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]!;

describe("day index budgets", () => {
  it("re-indexing one task of 10k <= 0.1 ms p95 (500 runs)", () => {
    const s = populated();
    expect(s.by("day", LONG_BUCKET)).toHaveLength(20);
    const times: number[] = [];
    for (let i = 0; i < 500; i++) {
      const id = `t${(i * 3 + 1) % 10_000}`; // all-day rows: a multi-key re-index
      const startDate = new Date((START + 100 + (i % 50)) * DAY_MS).toISOString().slice(0, 10);
      const m = mut(`m${i}`, Op.UPDATE, id, {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate, endDate: startDate },
        paths: ["schedule_kind", "start_date", "end_date"],
      });
      const t0 = performance.now();
      s.recompute(id, [m]);
      times.push(performance.now() - t0);
    }
    const v = p95(times);
    console.log(`[budget] day index re-index one of 10k: p95=${v.toFixed(4)} ms`);
    expect(v).toBeLessThanOrEqual(0.1);
  });

  it("tasksInDays over 21 days of 10k tasks <= 1 ms p95 (200 runs)", () => {
    const s = populated();
    const times: number[] = [];
    let found = 0;
    for (let i = 0; i < 200; i++) {
      const from = START + 20 + (i % 100);
      const keys = [LONG_BUCKET, ...Array.from({ length: 21 }, (_, k) => String(from + k))];
      const t0 = performance.now();
      found = s.inAny("day", keys).length;
      times.push(performance.now() - t0);
    }
    const v = p95(times);
    console.log(`[budget] tasksInDays 21 days of 10k: p95=${v.toFixed(4)} ms (${found} tasks)`);
    expect(found).toBeGreaterThan(100);
    expect(v).toBeLessThanOrEqual(1);
  });

  it("re-indexing the worst case, a 62-day all-day row shifted by a few days, <= 0.1 ms p95 (500 runs)", () => {
    const s = populated();
    const wide = task("wide", { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(START), endDate: iso(START + 61) });
    s.applyConfirmed(wide, "wide");
    s.recompute("wide", []);
    expect(s.by("day", String(START + 30))).toContain("wide");
    const times: number[] = [];
    for (let i = 0; i < 500; i++) {
      const shift = 1 + (i % 4);
      const m = mut(`w${i}`, Op.UPDATE, "wide", {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(START + shift), endDate: iso(START + shift + 61) },
        paths: ["schedule_kind", "start_date", "end_date"],
      });
      const t0 = performance.now();
      s.recompute("wide", [m]);
      times.push(performance.now() - t0);
    }
    const v = p95(times);
    console.log(`[budget] day index re-index a 62-day row shifted: p95=${v.toFixed(4)} ms`);
    expect(v).toBeLessThanOrEqual(0.1);
  });

  it("re-indexing long <-> bucketed <= 0.1 ms p95 (500 runs)", () => {
    const s = populated();
    const times: number[] = [];
    for (let i = 0; i < 500; i++) {
      // Even runs: a 62-day row becomes long (63 days); odd runs: back to 62 days.
      const days = i % 2 === 0 ? 63 : 62;
      const m = mut(`l${i}`, Op.UPDATE, "t1", {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(START), endDate: iso(START + days - 1) },
        paths: ["schedule_kind", "start_date", "end_date"],
      });
      if (i === 0) s.recompute("t1", [mut("l-1", Op.UPDATE, "t1", { task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(START), endDate: iso(START + 61) }, paths: ["schedule_kind", "start_date", "end_date"] })]);
      const t0 = performance.now();
      s.recompute("t1", [m]);
      times.push(performance.now() - t0);
    }
    const v = p95(times);
    console.log(`[budget] day index re-index long <-> bucketed: p95=${v.toFixed(4)} ms`);
    expect(v).toBeLessThanOrEqual(0.1);
  });

  it("the 21-day read through a $derived (window shift, and a change inside the window) <= 1 ms p95 (200 runs each)", () => {
    const s = populated();
    const from = new Cell(START + 20);
    const sel = derived(() => {
      const keys = [LONG_BUCKET, ...Array.from({ length: 21 }, (_, k) => String(from.value + k))];
      return s.inAny("day", keys);
    });
    flushSync();
    expect(sel.value.length).toBeGreaterThan(100);
    const shift: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      from.value = START + 20 + ((i + 1) % 100);
      flushSync();
      const n = sel.value.length;
      shift.push(performance.now() - t0);
      if (n < 0) throw new Error("unreachable");
    }
    from.value = START + 40;
    flushSync();
    const edit: number[] = [];
    // Tasks already in the window move between its days, so the result keeps its size.
    const pool = sel.value.filter((t) => t.scheduleKind === ScheduleKind.ALL_DAY && t.id.startsWith("t")).slice(0, 40);
    expect(pool.length).toBe(40);
    for (let i = 0; i < 200; i++) {
      const id = pool[i % pool.length]!.id;
      const day = iso(START + 40 + ((i * 7 + 3) % 21));
      const m = mut(`e${i}`, Op.UPDATE, id, {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: day, endDate: day },
        paths: ["schedule_kind", "start_date", "end_date"],
      });
      s.recompute(id, [m]); // not timed: the re-index budget above
      const t0 = performance.now();
      flushSync();
      const n = sel.value.length;
      edit.push(performance.now() - t0);
      if (n < 0) throw new Error("unreachable");
    }
    sel.stop();
    const a = p95(shift);
    const b = p95(edit);
    console.log(`[budget] tasksInDays 21 days through $derived: window shift p95=${a.toFixed(4)} ms, edit inside the window p95=${b.toFixed(4)} ms`);
    expect(a).toBeLessThanOrEqual(1);
    expect(b).toBeLessThanOrEqual(1);
  });
});
