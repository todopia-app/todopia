import { describe, expect, it } from "vitest";
import { EntityKind, Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { repeating, task } from "../../../test/sync-fixtures";
import { headerOrder, type HeaderItem } from "./calendar";
import { atWallTime, parseIsoDate } from "../core/time";
import { barDay, headerDropKeys, headerPlacer, setHeaderKey, startGroup } from "./header-order";
import { scheduleFields, scheduleOf, type Schedule } from "./schedule";

const MS_DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / MS_DAY;
const MON = day("2026-11-16");

const bar = (id: string, key?: string, to = MON): HeaderItem => (key === undefined ? { id, task: id, from: MON, to, done: false, wontDo: false } : { id, task: id, from: MON, to, key, done: false, wontDo: false });

/** The group's order once `writes` are applied (plus `extra`, a bar that is not in the group yet). */
function orderAfter(group: HeaderItem[], writes: Map<string, string>, extra?: string): string[] {
  const all = extra === undefined ? group : [...group, bar(extra)];
  return all.map((i) => (writes.has(i.task) ? { ...i, key: writes.get(i.task)! } : i)).sort(headerOrder).map((i) => i.id);
}

describe("headerDropKeys", () => {
  it("keyed group: one write, the moved bar's", () => {
    const g = [bar("A", "a1"), bar("B", "a2"), bar("C", "a3")];
    const w = headerDropKeys(g, "C", "A")!;
    expect([...w.keys()]).toEqual(["C"]);
    expect(orderAfter(g, w)).toEqual(["A", "C", "B"]);
  });

  it("to the top with after null", () => {
    const g = [bar("A", "a1"), bar("B", "a2"), bar("C", "a3")];
    const w = headerDropKeys(g, "C", null)!;
    expect([...w.keys()]).toEqual(["C"]);
    expect(orderAfter(g, w)).toEqual(["C", "A", "B"]);
  });

  it("materializes the unkeyed bars above the drop, and only those", () => {
    const g = [bar("A"), bar("B"), bar("C")];
    const w = headerDropKeys(g, "C", "A")!;
    expect([...w.keys()].sort()).toEqual(["A", "C"]);
    expect(orderAfter(g, w)).toEqual(["A", "C", "B"]);
  });

  it("to the top of an unkeyed group: one write", () => {
    const g = [bar("A"), bar("B"), bar("C")];
    const w = headerDropKeys(g, "C", null)!;
    expect([...w.keys()]).toEqual(["C"]);
    expect(orderAfter(g, w)).toEqual(["C", "A", "B"]);
  });

  it("an unmoved series bar below the drop stays unkeyed (its other days keep their order)", () => {
    const series: HeaderItem = { id: "s/2026-11-16", task: "s", occ: "2026-11-16", virtual: true, from: MON, to: MON, done: false, wontDo: false };
    const g = [bar("A"), bar("B"), series];
    const w = headerDropKeys(g, "B", null)!;
    expect(w.has("s")).toBe(false);
    expect(orderAfter(g, w)).toEqual(["B", "A", "s/2026-11-16"]);
  });

  it("mixed group keeps existing keys", () => {
    const g = [bar("A", "a5"), bar("B"), bar("C")];
    const w = headerDropKeys(g, "A", "C")!;
    expect([...w.keys()].sort()).toEqual(["A", "B", "C"]);
    expect(w.get("B")! > "a5" && w.get("C")! > w.get("B")!).toBe(true);
    expect(orderAfter(g, w)).toEqual(["B", "C", "A"]);
  });

  it("a keyed bar that stays keyed is not rewritten in a mixed group", () => {
    const g = [bar("A", "a5"), bar("B"), bar("C")];
    const w = headerDropKeys(g, "C", "A")!;
    expect(w.has("A")).toBe(false);
    expect(orderAfter(g, w)).toEqual(["A", "C", "B"]);
  });

  it("rebalance stays inside the group", () => {
    const g = [bar("A", "a1"), bar("B", "a1"), bar("C", "a2")];
    const w = headerDropKeys(g, "C", "A")!;
    for (const id of w.keys()) expect(["A", "B", "C"]).toContain(id);
    expect(orderAfter(g, w)).toEqual(["A", "C", "B"]);
  });

  it("no-op: the bar already follows after", () => {
    expect(headerDropKeys([bar("A", "a1"), bar("B", "a2")], "B", "A")).toBeNull();
    expect(headerDropKeys([bar("A", "a1"), bar("B", "a2")], "A", null)).toBeNull();
    expect(headerDropKeys([bar("A"), bar("B"), bar("C")], "B", "A")).toBeNull();
  });

  it("a bar not in the group yet (a copy to be created) gets a key after `after`", () => {
    const g = [bar("A", "a1"), bar("B")];
    const w = headerDropKeys(g, "new", "A")!;
    expect([...w.keys()].sort()).toEqual(["new"]);
    expect(orderAfter(g, w, "new")).toEqual(["A", "new", "B"]);
  });

  it("an `after` that is gone appends", () => {
    const g = [bar("A", "a1"), bar("B", "a2")];
    const w = headerDropKeys(g, "A", "gone")!;
    expect(orderAfter(g, w)).toEqual(["B", "A"]);
  });

  it("writes by task id for a virtual occurrence's bar", () => {
    const g: HeaderItem[] = [bar("A", "a1"), { id: "s/2026-11-16", task: "s", occ: "2026-11-16", virtual: true, from: MON, to: MON, key: "a2", done: false, wontDo: false }];
    const w = headerDropKeys(g, "s", null)!;
    expect([...w.keys()]).toEqual(["s"]);
    expect(w.get("s")! < "a1").toBe(true);
  });
});

describe("startGroup", () => {
  const allDay = (id: string, from: string, to = from, over = {}) => task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: from, endDate: to, ...over });

  it("holds the bars that start that day, in headerOrder, and excludes earlier starts", () => {
    const e = fakeEngine({
      tasks: [allDay("trip", "2026-11-15", "2026-11-17"), allDay("b", "2026-11-16"), allDay("a", "2026-11-16", "2026-11-16", { headerSortKey: "a1" }), allDay("tue", "2026-11-17")],
    });
    expect(startGroup(e, MON, "Europe/Berlin", () => -Infinity).map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("includes a virtual occurrence starting that day", () => {
    const e = fakeEngine({ tasks: [repeating("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-09"), allDay("x", "2026-11-16")] });
    expect(startGroup(e, MON, "Europe/Berlin", () => -Infinity).map((i) => i.id).sort()).toEqual(["s/2026-11-16", "x"]);
  });
});

describe("setHeaderKey", () => {
  it("is one UPDATE of header_sort_key", () => {
    const m = setHeaderKey(task("t"), "a5");
    expect([m.entity, m.op, m.id, m.mask?.paths]).toEqual([EntityKind.TASK, Op.UPDATE, "t", ["header_sort_key"]]);
    expect(m.patch.case === "task" && m.patch.value.headerSortKey).toBe("a5");
  });
});

describe("barDay", () => {
  const zone = "Europe/Berlin";
  const timed = (d1: string, m1: number, d2: string, m2: number): Schedule => ({
    kind: "timed",
    startAt: atWallTime(parseIsoDate(d1), m1, zone),
    endAt: atWallTime(parseIsoDate(d2), m2, zone),
    tz: zone,
  });

  it("an all-day schedule and a timed one across a local midnight are bars of their start day; a card and no date are none", () => {
    expect(barDay({ kind: "allDay", start: "2026-11-16", end: "2026-11-17" }, zone)).toBe(MON);
    expect(barDay(timed("2026-11-16", 22 * 60, "2026-11-17", 60), zone)).toBe(MON);
    expect(barDay(timed("2026-11-16", 600, "2026-11-16", 660), zone)).toBeUndefined();
    expect(barDay(timed("2026-11-16", 23 * 60, "2026-11-17", 0), zone)).toBeUndefined(); // ends at midnight
    expect(barDay({ kind: "none" }, zone)).toBeUndefined();
  });
});

describe("headerPlacer (F3)", () => {
  const allDay = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
  const clock = { zone: "Europe/Berlin", now: Date.parse("2026-11-16T12:00:00Z") };
  const at = (id: string, d: string, key = "") => task(id, { ...scheduleFields(allDay(d)), headerSortKey: key });
  const item = (e: ReturnType<typeof fakeEngine>, id: string, next: Schedule) => ({ t: e.tasks.get(id)!, current: scheduleOf(e.tasks.get(id)!), next });

  it("a bar that changes start day goes to the end of its new group, which no longer holds a leaving bar", () => {
    const e = fakeEngine({ tasks: [at("a", "2026-11-17", "a3"), at("b", "2026-11-17", "a2"), at("x", "2026-11-16")] });
    const items = [item(e, "a", allDay("2026-11-18")), item(e, "x", allDay("2026-11-17"))];
    const place = headerPlacer(e, clock, items);
    expect(place(items[0]!, "a")!.key).not.toBe(""); // into Wednesday's empty group
    const h = place(items[1]!, "x")!;
    // a leaves Tuesday, so x goes right after b, the last bar that stays.
    expect(h.key).toBe(headerDropKeys([bar("b", "a2")], "x", "b")!.get("x"));
    expect(h.done(e, "x")).toEqual([]);
    // With `stay` the same x goes after a.
    expect(headerPlacer(e, clock, items, { stay: true })(items[1]!, "x")!.key > "a3").toBe(true);
  });

  it("stay: no bar leaves its group (copies), so a copy goes after every bar of it; a row on its start day or no bar has no placement", () => {
    const e = fakeEngine({ tasks: [at("a", "2026-11-17", "a1"), at("b", "2026-11-17", "a2"), at("x", "2026-11-16")] });
    const items = [item(e, "b", allDay("2026-11-18")), item(e, "x", allDay("2026-11-17"))];
    const place = headerPlacer(e, clock, items, { stay: true });
    const first = place(items[1]!, "x2")!;
    expect(first.key > "a2").toBe(true); // b stays on Tuesday: x′ after it
    first.done(e, "x2");
    // The next copy into Tuesday goes after x′.
    expect(place(item(e, "x", allDay("2026-11-17")), "x3")!.key > first.key).toBe(true);
    expect(place(item(e, "a", allDay("2026-11-17")), "a2")).toBeUndefined();
    expect(place(item(e, "a", { kind: "none" }), "a3")).toBeUndefined();
  });
});
