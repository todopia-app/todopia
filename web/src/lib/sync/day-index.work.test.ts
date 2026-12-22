import { jsWork } from "../../../test/js-work";
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { taskStore } from "./store.svelte";
import { LONG_BUCKET } from "./day-index";
import { mut, task, ts } from "../../../test/sync-fixtures";
import { Cell, derived } from "../../../test/reactive.svelte";

const DAY_MS = 86_400_000;
const START = Date.parse("2026-06-01T00:00:00Z") / DAY_MS;

function populated(n = 10_000) {
  const s = taskStore();
  for (let i = 0; i < n; i++) {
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
const allDay = (id: string, from: number, to = from) =>
  mut(`m-${id}-${from}-${to}`, Op.UPDATE, id, {
    task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(from), endDate: iso(to) },
    paths: ["schedule_kind", "start_date", "end_date"],
  });

describe("the day index's work", () => {
  it("moving a task to another day does not grow with the tasks", () => {
    const move = (n: number) => {
      const s = populated(n);
      s.recompute("t4", [allDay("t4", START + 120)]);
      const m = allDay("t1", START + 100);
      const work = jsWork(() => s.recompute("t1", [m]));
      expect(s.by("day", String(START + 100))).toContain("t1");
      return work;
    };
    const among2000 = move(2000);
    expect.soft(among2000).toBeLessThanOrEqual(400);
    expect.soft(move(10_000)).toBeLessThanOrEqual(400);
  });

  it("a 62-day row shifted by a day, and one that becomes long (63 days), are a few steps a day", () => {
    const s = populated(2000);
    s.applyConfirmed(task("wide", { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso(START), endDate: iso(START + 61) }), "wide");
    s.recompute("wide", []);
    expect(s.by("day", String(START + 30))).toContain("wide");
    expect.soft(jsWork(() => s.recompute("wide", [allDay("wide", START + 1, START + 62)])), "shifted").toBeLessThanOrEqual(800);
    expect.soft(jsWork(() => s.recompute("wide", [allDay("wide", START + 1, START + 63)])), "long").toBeLessThanOrEqual(700);
    expect(s.by("day", LONG_BUCKET)).toContain("wide");
  });

  it("21 days read their own tasks, however many there are around them", () => {
    const read = (n: number) => {
      const s = populated(n);
      const keys = [LONG_BUCKET, ...Array.from({ length: 21 }, (_, k) => String(START + 20 + k))];
      const get = () => s.inAny("day", keys);
      const found = get().length;
      return { found, work: jsWork(get) };
    };
    const [few, many] = [read(2000), read(10_000)];
    expect(many.found).toBeGreaterThan(100);
    expect.soft(few.work / few.found, "a task, of 2 000").toBeLessThanOrEqual(30);
    expect.soft(many.work / many.found, "a task, of 10 000").toBeLessThanOrEqual(30);
  });

  it("a window moved by a day, and a task moved inside it, read the window once", () => {
    const s = populated();
    const from = new Cell(START + 20);
    let reads = 0;
    const sel = derived(() => {
      reads++;
      return s.inAny("day", [LONG_BUCKET, ...Array.from({ length: 21 }, (_, k) => String(from.value + k))]);
    });
    flushSync();
    const inside = sel.value.find((t) => t.scheduleKind === ScheduleKind.ALL_DAY && t.id.startsWith("t"))!.id;
    const after = (change: () => void) => {
      reads = 0;
      change();
      flushSync();
      expect(sel.value.length).toBeGreaterThan(100);
      return reads;
    };
    expect(after(() => (from.value = START + 21))).toBe(1);
    expect(after(() => s.recompute(inside, [allDay(inside, START + 30)]))).toBe(1);
    expect(after(() => s.recompute(inside, [allDay(inside, START + 200)]))).toBe(1);
    expect(after(() => s.recompute(inside, [allDay(inside, START + 201)])), "a move outside the window").toBe(0);
    sel.stop();
  });
});
