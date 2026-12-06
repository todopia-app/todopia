import { describe, expect, it } from "vitest";
import { ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, epochDayOf, isoDate, localDay, minuteOfDay, parseIsoDate, timestampOf, dateOfEpochDay, type Instant } from "../core/time";
import { task, ts } from "../../../test/sync-fixtures";
import {
  MIN_FREE_MIN,
  MIN_GESTURE_MIN,
  SNAP_MIN,
  directed,
  groupMoves,
  groupOffset,
  keepOutOfNight,
  propose,
  proposeGroup,
  snapMinute,
  type GestureCtx,
  type GridPoint,
  type GroupMember,
  type GroupMove,
  type HeaderPoint,
  type HeaderRow,
  type Press,
  type Proposal,
} from "./calendar-gesture";
import { scheduleOf, type Schedule } from "./schedule";
import { spaceMove } from "./space-move";
import { axisOf, IDENTITY } from "./time-axis";

const BERLIN = "Europe/Berlin";
const NY = "America/New_York";
const d = (iso: string) => epochDayOf(parseIsoDate(iso));
const D16 = d("2026-11-16");
const D17 = D16 + 1;
const D18 = D16 + 2;
const D19 = D16 + 3;
const D15 = D16 - 1;
const D14 = D16 - 2;
const h = (hh: number, mm = 0) => hh * 60 + mm;
const at = (day: number, minute: number, zone = BERLIN): Instant => atWallTime(dateOfEpochDay(day), minute, zone);

const grid = (day: number, minute: number): GridPoint => ({ area: "grid", day, minute });
const head = (day: number): HeaderPoint => ({ area: "header", day });
const ctx = (over: Partial<GestureCtx> = {}): GestureCtx => ({
  snap: true,
  zone: BERLIN,
  defaultDurationMin: 60,
  click: false,
  ...over,
});

const timedTask = (id: string, day: number, from: number, to: number, endDay = day, tz = BERLIN, over = {}): Task =>
  task(id, {
    scheduleKind: ScheduleKind.TIMED,
    startAt: timestampOf(at(day, from, tz)),
    endAt: timestampOf(at(endDay, to, tz)),
    tz,
    ...over,
  });
const allDayTask = (id: string, from: number, to = from, over = {}): Task =>
  task(id, {
    scheduleKind: ScheduleKind.ALL_DAY,
    startDate: isoDate(dateOfEpochDay(from)),
    endDate: isoDate(dateOfEpochDay(to)),
    ...over,
  });

/** `[day, minute]` pairs of a proposal's two instants, or the all-day ISO dates. */
function shape(p: Proposal, zone = BERLIN) {
  if (p.kind === "none") return "none";
  const s = p.schedule;
  if (s.kind === "allDay") return { kind: p.kind, start: s.start, end: s.end };
  if (s.kind !== "timed") throw new Error("no schedule");
  const w = (i: Instant) => [epochDayOf(localDay(i, zone)), minuteOfDay(i, zone)];
  return { kind: p.kind, start: w(s.startAt), end: w(s.endAt), tz: s.tz };
}
const iso = (n: number) => isoDate(dateOfEpochDay(n));
/** A timed proposal as `[startDay, startMin, endDay, endMin]`; an end at 24:00 is the next day's 0. */
const timedOf = (p: Proposal, kind: "draft" | "change" = "draft") => {
  const s = shape(p);
  if (s === "none" || s.kind !== kind || !("tz" in s)) throw new Error(`not a timed ${kind}: ${JSON.stringify(s)}`);
  return [...s.start!, ...s.end!];
};
const allDayOf = (p: Proposal, kind: "draft" | "change" = "draft") => {
  const s = shape(p);
  if (s === "none" || s.kind !== kind || !("start" in s) || "tz" in s) throw new Error(`not an all-day ${kind}`);
  return `${s.start}..${s.end}`;
};
const range = (a: number, b: number) => `${iso(a)}..${iso(b)}`;
const slot = (at: GridPoint): Press => ({ kind: "slot", at });

describe("snapMinute", () => {
  it("floors, ceils and rounds to 15 minutes, or to a whole minute without snap", () => {
    expect(SNAP_MIN).toBe(15);
    expect(MIN_GESTURE_MIN).toBe(15);
    expect(MIN_FREE_MIN).toBe(5);
    expect(snapMinute(h(10, 7), true, "floor")).toBe(h(10));
    expect(snapMinute(h(10, 7), true, "ceil")).toBe(h(10, 15));
    expect(snapMinute(h(10, 7), true, "round")).toBe(h(10));
    expect(snapMinute(h(10, 8), true, "round")).toBe(h(10, 15));
    expect(snapMinute(h(10, 15), true, "ceil")).toBe(h(10, 15));
    expect(snapMinute(h(10, 7.4), false, "floor")).toBe(h(10, 7));
    expect(snapMinute(h(10, 7.4), false, "ceil")).toBe(h(10, 8));
    expect(snapMinute(h(10, 7.6), false, "round")).toBe(h(10, 8));
  });
});

describe("create in the grid", () => {
  const drag = (from: number, to: number, c = ctx(), toDay = D16) => propose(slot(grid(D16, from)), undefined, grid(toDay, to), c);

  it("snaps the earlier edge down and the later up", () => {
    expect(timedOf(drag(h(10, 7), h(11, 20)))).toEqual([D16, h(10), D16, h(11, 30)]);
  });
  it("is the same dragged the other way", () => {
    expect(timedOf(drag(h(11, 20), h(10, 7)))).toEqual([D16, h(10), D16, h(11, 30)]);
  });
  it("keeps the minutes with snap off", () => {
    expect(timedOf(drag(h(10, 7), h(11, 20), ctx({ snap: false })))).toEqual([D16, h(10, 7), D16, h(11, 20)]);
  });
  it("is at least 15 minutes with snap and 5 without", () => {
    expect(timedOf(drag(h(10), h(10, 3)))).toEqual([D16, h(10), D16, h(10, 15)]);
    expect(timedOf(drag(h(10), h(10, 3), ctx({ snap: false })))).toEqual([D16, h(10), D16, h(10, 5)]);
  });
  it("keeps the press day when the pointer is in another column", () => {
    expect(timedOf(drag(h(10), h(11), ctx(), D18))).toEqual([D16, h(10), D16, h(11)]);
  });
  it("ends at 24:00, the next day's midnight, when dragged past it", () => {
    const p = drag(h(23), h(23, 59.9), ctx());
    expect(timedOf(p)).toEqual([D16, h(23), D17, 0]);
    const q = drag(h(23), h(30));
    expect(timedOf(q)).toEqual([D16, h(23), D17, 0]);
    if (q.kind !== "draft" || q.schedule.kind !== "timed") throw new Error("draft");
    expect(q.schedule.endAt.equals(at(D17, 0))).toBe(true);
  });
  it("stays at 24:00 when the minimum would pass it", () => {
    expect(timedOf(drag(h(23, 55), h(23, 59)))).toEqual([D16, h(23, 45), D17, 0]);
  });
  it("starts at 00:00 when dragged above it", () => {
    expect(timedOf(drag(h(1), -120))).toEqual([D16, 0, D16, h(1)]);
  });
  it("writes the device zone", () => {
    expect(shape(drag(h(10), h(11)))).toMatchObject({ tz: BERLIN });
    expect(shape(drag(h(10), h(11), ctx({ zone: NY })), NY)).toMatchObject({ tz: NY });
  });
  it("uses the press minute when the pointer is in the header", () => {
    expect(timedOf(propose(slot(grid(D16, h(10, 7))), undefined, head(D17), ctx()))).toEqual([D16, h(10), D16, h(10, 15)]);
  });
  it("ignores the task given", () => {
    const t = timedTask("a", D16, h(8), h(9));
    expect(timedOf(propose(slot(grid(D16, h(10))), t, grid(D16, h(11)), ctx()))).toEqual([D16, h(10), D16, h(11)]);
  });

  describe("a click", () => {
    const click = (minute: number, c: Partial<GestureCtx> = {}) =>
      propose(slot(grid(D16, minute)), undefined, grid(D16, minute), ctx({ click: true, ...c }));
    it("is the default duration at the slot under the pointer", () => {
      expect(timedOf(click(h(10, 7)))).toEqual([D16, h(10), D16, h(11)]);
    });
    it("shifts earlier to end by 24:00", () => {
      expect(timedOf(click(h(23, 40)))).toEqual([D16, h(23), D17, 0]);
    });
    it("uses the default duration given", () => {
      expect(timedOf(click(h(10), { defaultDurationMin: 30 }))).toEqual([D16, h(10), D16, h(10, 30)]);
    });
    it("takes the minute under the pointer with snap off", () => {
      expect(timedOf(click(h(10, 7), { snap: false }))).toEqual([D16, h(10, 7), D16, h(11, 7)]);
    });
  });
});

describe("create in the header", () => {
  const press: Press = { kind: "headerCell", at: head(D16) };
  it("is one all-day on a click", () => {
    expect(allDayOf(propose(press, undefined, head(D16), ctx({ click: true })))).toBe(range(D16, D16));
  });
  it("covers the days dragged over, either direction", () => {
    expect(allDayOf(propose(press, undefined, head(D18), ctx()))).toBe(range(D16, D18));
    expect(allDayOf(propose({ kind: "headerCell", at: head(D18) }, undefined, head(D16), ctx()))).toBe(range(D16, D18));
  });
  it("ignores the grid: a pointer there counts by its day", () => {
    expect(allDayOf(propose(press, undefined, grid(D18, h(10)), ctx()))).toBe(range(D16, D18));
  });
  it("is none past 366 days", () => {
    expect(allDayOf(propose(press, undefined, head(D16 + 366), ctx()))).toBe(range(D16, D16 + 366));
    expect(propose(press, undefined, head(D16 + 367), ctx())).toEqual({ kind: "none" });
  });
});

describe("spaceMove: Space held mid-create moves the drawn task, its size kept (macOS's screenshot rectangle)", () => {
  /** The proposal after Space went down at `from` with the create pressed at `base`, and the pointer went on to `to`. */
  const moved = (base: Press & { kind: "slot" | "headerCell" }, from: GridPoint | HeaderPoint, to: GridPoint | HeaderPoint, c = ctx()) => {
    const m = spaceMove(base, from, to, c.snap);
    return propose(m.press, undefined, m.pointer, c);
  };
  const drawn = slot(grid(D16, h(10))) as Press & { kind: "slot" };

  it("moves the slot with the pointer, across days too", () => {
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, h(13))))).toEqual([D16, h(12), D16, h(13)]);
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D17, h(10))))).toEqual([D17, h(9), D17, h(10)]);
  });
  it("is the same for a slot drawn upwards", () => {
    expect(timedOf(moved(slot(grid(D16, h(11))) as typeof drawn, grid(D16, h(10)), grid(D16, h(12))))).toEqual([D16, h(12), D16, h(13)]);
  });
  it("moves by whole snap steps, so the size never flickers; by minutes with snap off", () => {
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, h(11, 7))))).toEqual([D16, h(10), D16, h(11)]);
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, h(11, 8))))).toEqual([D16, h(10, 15), D16, h(11, 15)]);
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, h(11, 7)), ctx({ snap: false })))).toEqual([D16, h(10, 7), D16, h(11, 7)]);
  });
  it("stops at the day's ends with its size kept", () => {
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, h(26))))).toEqual([D16, h(23), D17, 0]);
    expect(timedOf(moved(drawn, grid(D16, h(11)), grid(D16, -h(5))))).toEqual([D16, 0, D16, h(1)]);
  });
  it("moves only the day while the pointer is over the header", () => {
    expect(timedOf(moved(drawn, grid(D16, h(11)), head(D18)))).toEqual([D18, h(10), D18, h(11)]);
  });
  it("leaves the press as it is when the pointer has not moved", () => {
    const m = spaceMove(drawn, grid(D16, h(11)), grid(D16, h(11)), true);
    expect(m.press).toEqual(drawn);
    expect(m.pointer).toEqual(grid(D16, h(11)));
  });
  it("moves a header create by days", () => {
    const base = { kind: "headerCell", at: head(D16) } as const;
    expect(allDayOf(moved(base, head(D17), head(D19)))).toBe(range(D18, D19));
    expect(allDayOf(moved(base, head(D17), grid(D15, h(9))))).toBe(range(D14, D15));
  });
});

describe("move a card", () => {
  const card = timedTask("c", D16, h(10), h(11));
  const press = (minute = h(10, 20)): Press => ({ kind: "card", id: "c", part: "body", at: grid(D16, minute) });

  it("keeps the grab offset, the duration and the pointer's day", () => {
    const p = propose(press(), card, grid(D17, h(14, 50)), ctx());
    expect(timedOf(p, "change")).toEqual([D17, h(14, 30), D17, h(15, 30)]);
    expect(p).toMatchObject({ kind: "change", id: "c" });
  });
  it("clamps to 24:00 at the bottom and 00:00 at the top", () => {
    expect(timedOf(propose(press(), card, grid(D16, h(23, 50)), ctx()), "change")).toEqual([D16, h(23), D17, 0]);
    expect(timedOf(propose(press(), card, grid(D16, 5), ctx()), "change")).toEqual([D16, 0, D16, h(1)]);
  });
  it("is none when dropped where it was, or off by less than half a step", () => {
    expect(propose(press(), card, grid(D16, h(10, 20)), ctx())).toEqual({ kind: "none" });
    expect(propose(press(), card, grid(D16, h(10, 25)), ctx())).toEqual({ kind: "none" });
  });
  it("goes all-day on the pointer's day when taken into the header", () => {
    const p = propose(press(), card, head(D18), ctx());
    expect(allDayOf(p, "change")).toBe(range(D18, D18));
    expect(p).toMatchObject({ id: "c" });
  });
  it("is none for a missing or trashed task, or one that crosses midnight", () => {
    expect(propose(press(), undefined, grid(D17, h(14)), ctx())).toEqual({ kind: "none" });
    const gone = timedTask("c", D16, h(10), h(11), D16, BERLIN, { deletedAt: ts(1) });
    expect(propose(press(), gone, grid(D17, h(14)), ctx())).toEqual({ kind: "none" });
    const across = timedTask("c", D16, h(22), h(2), D17);
    expect(propose(press(), across, grid(D17, h(14)), ctx())).toEqual({ kind: "none" });
  });
  it("writes the device zone over the task's own", () => {
    const ny = timedTask("c", D16, h(10), h(11), D16, NY);
    // 10:00 in New York is 16:00 in Berlin: the card is shown at 16:00.
    const wall = minuteOfDay(at(D16, h(10), NY), BERLIN);
    const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, wall + 10) }, ny, grid(D17, wall + 10), ctx());
    expect(shape(p)).toMatchObject({ kind: "change", tz: BERLIN });
    expect(timedOf(p, "change")).toEqual([D17, wall, D17, wall + 60]);
  });
  it("is none when only the zone would differ", () => {
    const ny = timedTask("c", D16, h(10), h(11), D16, NY);
    const wall = minuteOfDay(at(D16, h(10), NY), BERLIN);
    const dayOfNy = epochDayOf(localDay(at(D16, h(10), NY), BERLIN));
    expect(propose({ kind: "card", id: "c", part: "body", at: grid(dayOfNy, wall) }, ny, grid(dayOfNy, wall), ctx())).toEqual({ kind: "none" });
  });
  it("keeps snap off minutes", () => {
    expect(timedOf(propose(press(), card, grid(D16, h(14, 7)), ctx({ snap: false })), "change")).toEqual([D16, h(13, 47), D16, h(14, 47)]);
  });

  describe("on a DST day", () => {
    it("spring forward: asks for wall 01:30 to 02:30 and lets atWallTime resolve the gap", () => {
      const spring = d("2026-03-29");
      const c = timedTask("c", D16, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, c, grid(spring, h(1, 30)), ctx());
      expect(p.kind).toBe("change");
      if (p.kind !== "change" || p.schedule.kind !== "timed") throw new Error("change");
      expect(p.schedule.startAt.equals(at(spring, h(1, 30)))).toBe(true);
      expect(p.schedule.endAt.equals(at(spring, h(2, 30)))).toBe(true);
    });
    it("fall back: keeps wall 02:15 to 03:15", () => {
      const fall = d("2026-10-25");
      const c = timedTask("c", D16, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, c, grid(fall, h(2, 15)), ctx());
      expect(timedOf(p, "change")).toEqual([fall, h(2, 15), fall, h(3, 15)]);
    });
  });
});

describe("move a bar", () => {
  it("shifts an all-day bar by whole days, the span kept", () => {
    const bar = allDayTask("b", D16, D18);
    const p = propose({ kind: "bar", id: "b", part: "body", at: head(D16 + 1) }, bar, head(D16 + 4), ctx());
    expect(allDayOf(p, "change")).toBe(range(D16 + 3, D16 + 5));
  });
  it("shifts a timed bar by whole days keeping both wall times", () => {
    const bar = timedTask("b", D16, h(22), h(2), D18);
    const p = propose({ kind: "bar", id: "b", part: "body", at: head(D17) }, bar, head(D18), ctx());
    expect(timedOf(p, "change")).toEqual([D17, h(22), D16 + 3, h(2)]);
  });
  it("keeps an end at midnight", () => {
    const bar = timedTask("b", D16, h(22), 1440, D17);
    const p = propose({ kind: "bar", id: "b", part: "body", at: head(D16) }, bar, head(D18), ctx());
    expect(timedOf(p, "change")).toEqual([D18, h(22), D18 + 2, 0]);
  });
  it("becomes a timed task of the default duration when taken into the grid", () => {
    const bar = allDayTask("b", D16, D18);
    const p = propose({ kind: "bar", id: "b", part: "body", at: head(D17) }, bar, grid(D17, h(10, 10)), ctx());
    expect(timedOf(p, "change")).toEqual([D17, h(10), D17, h(11)]);
  });
  it("is none when dropped where it was, or for a missing or trashed task", () => {
    const bar = allDayTask("b", D16, D18);
    expect(propose({ kind: "bar", id: "b", part: "body", at: head(D17) }, bar, head(D17), ctx())).toEqual({ kind: "none" });
    expect(propose({ kind: "bar", id: "b", part: "body", at: head(D17) }, undefined, head(D18), ctx())).toEqual({ kind: "none" });
    const gone = allDayTask("b", D16, D18, { deletedAt: ts(1) });
    expect(propose({ kind: "bar", id: "b", part: "body", at: head(D17) }, gone, head(D18), ctx())).toEqual({ kind: "none" });
  });
});

// Header order (spec 2026-11-18 §5.6): a bar body drag in the header proposes a place in its start group.
describe("move a bar to a place in its start group", () => {
  const LANE = 24;
  const row = (task: string, lane: number): HeaderRow => ({ key: task, task, top: lane * LANE, bottom: (lane + 1) * LANE });
  /** The rows of each start day's group shown in each column: here every group is D16's, in lanes 0-2. */
  const rows = (groups: Record<number, HeaderRow[]>) => (startDay: number) => groups[startDay] ?? [];
  const at = (day: number, y: number): HeaderPoint => ({ area: "header", day, y });
  const c = ctx({ headerRows: rows({ [D16]: [row("a", 0), row("b", 1), row("c", 2)] }) });
  const press = (id: string, day = D16): Press => ({ kind: "bar", id, part: "body", at: head(day) });

  it("within the day, after = the bar above the nearest gap", () => {
    const p = propose(press("c"), allDayTask("c", D16), at(D16, 30), c);
    expect(p).toMatchObject({ kind: "change", id: "c", place: { day: D16, after: "a", y: LANE } });
    expect(allDayOf(p, "change")).toBe(range(D16, D16));
  });

  it("above every group bar: after null", () => {
    expect(propose(press("c"), allDayTask("c", D16), at(D16, 4), c)).toMatchObject({ place: { day: D16, after: null, y: 0 } });
  });

  it("over an earlier group's bar the place is the top of the group", () => {
    const g = ctx({ headerRows: rows({ [D17]: [row("x", 1), row("y", 2)] }) }); // lane 0 holds a bar that started on D16
    const p = propose(press("y", D17), allDayTask("y", D17), at(D17, 5), g);
    expect(p).toMatchObject({ place: { day: D17, after: null, y: LANE } });
  });

  it("the same day and the same gap is the bar in its own slot, nothing shifted (the command writes nothing)", () => {
    for (const y of [30, 40]) {
      const p = propose(press("b"), allDayTask("b", D16), at(D16, y), c);
      expect(p).toMatchObject({ kind: "change", id: "b", place: { day: D16, after: "a", y: LANE, shifts: [] } });
      expect(allDayOf(p, "change")).toBe(range(D16, D16));
    }
  });

  it("shifts make room: inserting above b moves b down one lane, the moved bar's old slot is reused", () => {
    expect(propose(press("c"), allDayTask("c", D16), at(D16, 30), c)).toMatchObject({ place: { shifts: [{ key: "b", dy: LANE }] } });
    // a dragged down below b: b rises into a's slot, the ghost takes b's
    expect(propose(press("a"), allDayTask("a", D16), at(D16, 40), c)).toMatchObject({ place: { after: "b", y: LANE, shifts: [{ key: "b", dy: -LANE }] } });
  });

  it("to another day: the schedule moves and the place is in that day's group", () => {
    const g = ctx({ headerRows: rows({ [D17]: [row("x", 0), row("y", 1)] }) });
    const p = propose(press("a"), allDayTask("a", D16), at(D17, 30), g);
    expect(allDayOf(p, "change")).toBe(range(D17, D17));
    expect(p).toMatchObject({ place: { day: D17, after: "x", y: LANE, shifts: [{ key: "y", dy: LANE }] } });
  });

  it("an empty target group: the place is the top of it, on the first lane below the earlier groups' bars", () => {
    const g = ctx({ headerRows: rows({}), headerFloor: (start, column) => (start === D18 && column === D18 ? 2 * LANE : 0) });
    const p = propose(press("a"), allDayTask("a", D16), at(D18, 10), g);
    expect(allDayOf(p, "change")).toBe(range(D18, D18));
    expect(p).toMatchObject({ place: { day: D18, after: null, y: 2 * LANE, shifts: [] } });
  });

  it("a multi-day bar's group is its new start day's, looked up in the column under the pointer", () => {
    const seen: [number, number][] = [];
    const g = ctx({ headerRows: (start, column) => (seen.push([start, column]), [row("x", 0)]) });
    propose(press("long", D17), allDayTask("long", D16, D18), at(D18, 30), g);
    expect(seen).toContainEqual([D17, D18]);
  });

  it("without a y (or rows) it is today's move", () => {
    expect(propose(press("c"), allDayTask("c", D16), head(D17), c)).not.toHaveProperty("place");
    expect(propose(press("c"), allDayTask("c", D16), at(D17, 10), ctx())).not.toHaveProperty("place");
  });
});

describe("a card or a sidebar task dropped on the header takes a place there", () => {
  const LANE = 24;
  const row = (task: string, lane: number): HeaderRow => ({ key: task, task, top: lane * LANE, bottom: (lane + 1) * LANE });
  const c = ctx({ headerRows: (start) => (start === D17 ? [row("x", 0), row("y", 1)] : []), headerFloor: () => 0 });
  const at = (day: number, y: number): HeaderPoint => ({ area: "header", day, y });

  it("a card moved into the header lands between the bars it is dropped between", () => {
    const p = propose({ kind: "card", id: "k", part: "body", at: grid(D16, h(10)) }, timedTask("k", D16, h(10), h(11)), at(D17, 30), c);
    expect(allDayOf(p, "change")).toBe(range(D17, D17));
    expect(p).toMatchObject({ place: { day: D17, after: "x", y: LANE, shifts: [{ key: "y", dy: LANE }] } });
  });

  it("a sidebar task over the header takes the place under the pointer", () => {
    const p = propose({ kind: "sidebar", id: "s" }, task("s"), at(D17, 4), c);
    expect(allDayOf(p, "change")).toBe(range(D17, D17));
    expect(p).toMatchObject({ place: { day: D17, after: null, y: 0, shifts: [{ key: "x", dy: LANE }, { key: "y", dy: LANE }] } });
  });

  it("a card's top or bottom zone over the header stays a resize in the grid: no place", () => {
    const p = propose({ kind: "card", id: "k", part: "top", at: grid(D16, h(10)) }, timedTask("k", D16, h(10), h(11)), grid(D16, 0), c);
    expect(p).not.toHaveProperty("place");
  });
});

describe("move the draft (its schedule is UI state: the proposal is a draft, never a change)", () => {
  const card = scheduleOf(timedTask("x", D16, h(10), h(11, 30)));
  const bar = scheduleOf(allDayTask("x", D16, D17));
  const night = scheduleOf(timedTask("x", D16, h(22), h(2), D17));
  const drag = (schedule: Schedule, at: GridPoint | HeaderPoint): Press => ({ kind: "draft", schedule, at });

  it("a card keeps its duration and its grab offset, snapped, on another day", () => {
    expect(timedOf(propose(drag(card, grid(D16, h(10, 30))), undefined, grid(D18, h(14, 37)), ctx()))).toEqual([D18, h(14), D18, h(15, 30)]);
  });

  it("a card is held within the day", () => {
    expect(timedOf(propose(drag(card, grid(D16, h(10))), undefined, grid(D17, h(23, 30)), ctx()))).toEqual([D17, h(22, 30), D18, 0]);
  });

  it("back where it was is still a draft (nothing to refuse: no task changes)", () => {
    expect(timedOf(propose(drag(card, grid(D16, h(10))), undefined, grid(D16, h(10)), ctx()))).toEqual([D16, h(10), D16, h(11, 30)]);
  });

  it("a card dragged over the header is a one-day all-day draft there", () => {
    expect(allDayOf(propose(drag(card, grid(D16, h(10))), undefined, head(D18), ctx()))).toBe(range(D18, D18));
  });

  it("a bar shifts by days in the header, its span kept", () => {
    expect(allDayOf(propose(drag(bar, head(D16)), undefined, head(D18), ctx()))).toBe(range(D18, D18 + 1));
  });

  it("a timed bar across midnight shifts by days, its wall times kept", () => {
    expect(timedOf(propose(drag(night, head(D17)), undefined, head(D18), ctx()))).toEqual([D17, h(22), D18, h(2)]);
  });

  it("a bar dragged into the grid takes the default duration at the slot", () => {
    expect(timedOf(propose(drag(bar, head(D16)), undefined, grid(D17, h(9, 10)), ctx({ defaultDurationMin: 45 })))).toEqual([D17, h(9), D17, h(9, 45)]);
  });

  it("with snap off it moves by the minute", () => {
    expect(timedOf(propose(drag(card, grid(D16, h(10))), undefined, grid(D16, h(12, 7)), ctx({ snap: false })))).toEqual([D16, h(12, 7), D16, h(13, 37)]);
  });
});

describe("resize a card", () => {
  const card = timedTask("c", D16, h(10), h(11));
  const top = (to: number, toDay = D16, c = ctx()) =>
    propose({ kind: "card", id: "c", part: "top", at: grid(D16, h(10)) }, card, grid(toDay, to), c);
  const bottom = (to: number, toDay = D16, c = ctx()) =>
    propose({ kind: "card", id: "c", part: "bottom", at: grid(D16, h(11)) }, card, grid(toDay, to), c);

  it("moves the top edge, the bottom fixed", () => {
    expect(timedOf(top(h(9, 40)), "change")).toEqual([D16, h(9, 45), D16, h(11)]);
  });
  it("keeps 15 minutes when the top passes the bottom", () => {
    expect(timedOf(top(h(10, 55)), "change")).toEqual([D16, h(10, 45), D16, h(11)]);
    expect(timedOf(top(h(12)), "change")).toEqual([D16, h(10, 45), D16, h(11)]);
  });
  it("moves the bottom edge, up to 24:00", () => {
    expect(timedOf(bottom(h(12, 20)), "change")).toEqual([D16, h(10), D16, h(12, 15)]);
    expect(timedOf(bottom(h(24, 30)), "change")).toEqual([D16, h(10), D17, 0]);
    expect(timedOf(bottom(h(10, 5)), "change")).toEqual([D16, h(10), D16, h(10, 15)]);
  });
  it("keeps 5 minutes with snap off", () => {
    expect(timedOf(bottom(h(10, 2), D16, ctx({ snap: false })), "change")).toEqual([D16, h(10), D16, h(10, 5)]);
    expect(timedOf(top(h(9, 41), D16, ctx({ snap: false })), "change")).toEqual([D16, h(9, 41), D16, h(11)]);
  });
  it("uses the card's own day whatever the pointer's", () => {
    expect(timedOf(bottom(h(12), D18), "change")).toEqual([D16, h(10), D16, h(12)]);
  });
  it("is none when the edge stays, or the pointer is in the header", () => {
    expect(bottom(h(11, 4))).toEqual({ kind: "none" });
    expect(propose({ kind: "card", id: "c", part: "bottom", at: grid(D16, h(11)) }, card, head(D16), ctx())).toEqual({ kind: "none" });
  });
  it("keeps the fixed edge's instant exactly", () => {
    const odd = task("c", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf(at(D16, h(10)).add({ seconds: 20 })),
      endAt: timestampOf(at(D16, h(11))),
      tz: BERLIN,
    });
    const p = propose({ kind: "card", id: "c", part: "bottom", at: grid(D16, h(11)) }, odd, grid(D16, h(12)), ctx());
    if (p.kind !== "change" || p.schedule.kind !== "timed") throw new Error("change");
    expect(p.schedule.startAt.equals(at(D16, h(10)).add({ seconds: 20 }))).toBe(true);
  });
});

describe("resize a bar", () => {
  const allDay = allDayTask("b", D16, D18);
  const end = (to: number, t: Task = allDay) => propose({ kind: "bar", id: "b", part: "end", at: head(D18) }, t, head(to), ctx());
  const start = (to: number, t: Task = allDay) => propose({ kind: "bar", id: "b", part: "start", at: head(D16) }, t, head(to), ctx());

  it("moves the end day of an all-day bar", () => {
    expect(allDayOf(end(D18 + 2), "change")).toBe(range(D16, D18 + 2));
    expect(allDayOf(end(D17), "change")).toBe(range(D16, D17));
  });
  it("moves the start day of an all-day bar", () => {
    expect(allDayOf(start(D16 - 3), "change")).toBe(range(D16 - 3, D18));
  });
  it("keeps start <= end", () => {
    expect(allDayOf(end(D16 - 1), "change")).toBe(range(D16, D16));
    expect(allDayOf(start(D18 + 4), "change")).toBe(range(D18, D18));
  });
  it("is none beyond 366 days", () => {
    expect(allDayOf(end(D16 + 366), "change")).toBe(range(D16, D16 + 366));
    expect(end(D16 + 367)).toEqual({ kind: "none" });
  });
  it("reads the pointer's day in the grid too", () => {
    expect(allDayOf(propose({ kind: "bar", id: "b", part: "end", at: head(D18) }, allDay, grid(D18 + 1, h(10)), ctx()), "change")).toBe(
      range(D16, D18 + 1),
    );
  });
  it("is none when the day stays", () => {
    expect(end(D18)).toEqual({ kind: "none" });
  });

  describe("a timed bar", () => {
    const bar = timedTask("b", D16, h(22), h(2), D18);
    it("moves the end day, the wall times kept", () => {
      expect(timedOf(end(D18 + 3, bar), "change")).toEqual([D16, h(22), D18 + 3, h(2)]);
    });
    it("keeps its end at least a day after its start day", () => {
      expect(timedOf(end(D16, bar), "change")).toEqual([D16, h(22), D17, h(2)]);
      expect(timedOf(end(D16 - 5, bar), "change")).toEqual([D16, h(22), D17, h(2)]);
    });
    it("moves the start day, keeping the end a day later at least", () => {
      expect(timedOf(start(D17, bar), "change")).toEqual([D17, h(22), D18, h(2)]);
      expect(timedOf(start(D18 + 4, bar), "change")).toEqual([D17, h(22), D18, h(2)]);
      expect(timedOf(start(D16 - 2, bar), "change")).toEqual([D16 - 2, h(22), D18, h(2)]);
    });
    it("is none beyond 14 days", () => {
      expect(end(D16 + 15, bar)).toEqual({ kind: "none" });
      expect(timedOf(end(D16 + 14, bar), "change")).toEqual([D16, h(22), D16 + 14, h(2)]);
    });
  });
});

describe("a sidebar drop", () => {
  const press: Press = { kind: "sidebar", id: "s" };
  const t = task("s");
  it("is a timed task at the slot under the pointer, default duration", () => {
    const p = propose(press, t, grid(D16, h(10, 10)), ctx());
    expect(timedOf(p, "change")).toEqual([D16, h(10), D16, h(11)]);
    expect(p).toMatchObject({ id: "s" });
  });
  it("shifts earlier to end by 24:00", () => {
    expect(timedOf(propose(press, t, grid(D16, h(23, 40)), ctx()), "change")).toEqual([D16, h(23), D17, 0]);
  });
  it("is an all-day task on the header day", () => {
    expect(allDayOf(propose(press, t, head(D18), ctx()), "change")).toBe(range(D18, D18));
  });
  it("reschedules a scheduled task", () => {
    const scheduled = timedTask("s", D16, h(8), h(9));
    expect(timedOf(propose(press, scheduled, grid(D17, h(15)), ctx()), "change")).toEqual([D17, h(15), D17, h(16)]);
    expect(propose(press, scheduled, grid(D16, h(8, 5)), ctx())).toEqual({ kind: "none" });
  });
  it("is a change for a backlog task (the command sets the status)", () => {
    const backlog = task("s", { status: TaskStatus.BACKLOG });
    expect(propose(press, backlog, grid(D16, h(10)), ctx())).toMatchObject({ kind: "change", id: "s" });
  });
  it("is none for a missing or trashed task", () => {
    expect(propose(press, undefined, grid(D16, h(10)), ctx())).toEqual({ kind: "none" });
    expect(propose(press, task("s", { deletedAt: ts(1) }), grid(D16, h(10)), ctx())).toEqual({ kind: "none" });
  });
});

describe("the minimum duration after a spring-forward gap", () => {
  const spring = d("2026-03-29"); // Berlin: 02:00 jumps to 03:00
  const inDayWithMin = (p: Proposal, minMin = MIN_GESTURE_MIN) => {
    if (p.kind === "none" || p.schedule.kind !== "timed") throw new Error(`not a timed proposal: ${p.kind}`);
    const { startAt, endAt } = p.schedule;
    expect(endAt.epochMilliseconds - startAt.epochMilliseconds).toBeGreaterThanOrEqual(minMin * 60_000);
    expect(startAt.epochMilliseconds).toBeGreaterThanOrEqual(at(spring, 0).epochMilliseconds);
    expect(endAt.epochMilliseconds).toBeLessThanOrEqual(at(spring, 1440).epochMilliseconds);
    return p.schedule;
  };

  it("keeps a moved card at the minimum when both ends resolve to the same instant", () => {
    const card = timedTask("c", D16, h(10), h(11));
    const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, card, grid(spring, h(2, 30)), ctx());
    const s = inDayWithMin(p);
    expect(s.kind === "timed" && s.startAt.equals(at(spring, h(2, 30)))).toBe(true);
  });
  it("keeps a click draft at the minimum", () => {
    inDayWithMin(propose(slot(grid(spring, h(2, 10))), undefined, grid(spring, h(2, 10)), ctx({ click: true })));
  });
  it("keeps a drag inside the gap at the minimum", () => {
    inDayWithMin(propose(slot(grid(spring, h(2))), undefined, grid(spring, h(3)), ctx()));
    inDayWithMin(propose(slot(grid(spring, h(2))), undefined, grid(spring, h(2, 30)), ctx({ snap: false })), MIN_FREE_MIN);
  });
  it("keeps a shorter card moved into the gap after its start", () => {
    const short = timedTask("c", D16, h(10), h(10, 45));
    inDayWithMin(propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, short, grid(spring, h(2, 15)), ctx()));
  });
  it("resizes the top edge into the gap without passing the end", () => {
    const card = timedTask("c", spring, h(3), h(3, 30));
    const p = propose({ kind: "card", id: "c", part: "top", at: grid(spring, h(3)) }, card, grid(spring, h(2, 45)), ctx());
    const s = inDayWithMin(p);
    expect(s.kind === "timed" && s.endAt.equals(at(spring, h(3, 30)))).toBe(true);
  });
  it("resizes the bottom edge into the gap past the start", () => {
    const card = timedTask("c", spring, h(1), h(1, 30));
    inDayWithMin(propose({ kind: "card", id: "c", part: "bottom", at: grid(spring, h(1, 30)) }, card, grid(spring, h(2, 15)), ctx()));
  });
  it("keeps a drop of a sidebar row inside the gap at the minimum", () => {
    inDayWithMin(propose({ kind: "sidebar", id: "s" }, task("s"), grid(spring, h(2, 10)), ctx()));
  });
});

describe("the top edge never leaves the day", () => {
  it("starts at 00:00 when dragged above it", () => {
    const card = timedTask("c", D16, h(10), h(11));
    expect(timedOf(propose({ kind: "card", id: "c", part: "top", at: grid(D16, h(10)) }, card, grid(D16, -90), ctx()), "change")).toEqual([
      D16,
      0,
      D16,
      h(11),
    ]);
  });
  it("is none, never the day before, for a card shorter than the minimum at 00:00", () => {
    const short = timedTask("c", D16, 0, 10);
    const press: Press = { kind: "card", id: "c", part: "top", at: grid(D16, 0) };
    expect(propose(press, short, grid(D16, h(5)), ctx())).toEqual({ kind: "none" });
    expect(propose(press, short, grid(D16, -30), ctx())).toEqual({ kind: "none" });
  });
});

describe("the task must be the pressed one", () => {
  it("is none when the task's id differs from the press's", () => {
    const other = timedTask("x", D16, h(10), h(11));
    expect(propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, other, grid(D16, h(14)), ctx())).toEqual({ kind: "none" });
    expect(propose({ kind: "bar", id: "c", part: "body", at: head(D16) }, allDayTask("x", D16), head(D17), ctx())).toEqual({ kind: "none" });
    expect(propose({ kind: "sidebar", id: "c" }, task("x"), grid(D16, h(10)), ctx())).toEqual({ kind: "none" });
  });
});

describe("directed: an edge press dragged across its resize axis is a move", () => {
  const card = (part: "body" | "top" | "bottom"): Press => ({ kind: "card", id: "t1", part, at: grid(D16, h(10)) });
  const bar = (part: "body" | "start" | "end"): Press => ({ kind: "bar", id: "a1", part, at: head(D16) });

  it.each([
    ["top", 10, 2],
    ["top", -10, 3],
    ["bottom", 8, -3],
  ] as const)("a card's %s zone dragged sideways (%i, %i) moves the card", (part, dx, dy) => {
    expect(directed(card(part), dx, dy)).toEqual(card("body"));
  });

  it.each([
    ["top", 2, 10],
    ["bottom", -3, -8],
    ["top", 5, 5],
  ] as const)("a card's %s zone dragged along time (%i, %i) still resizes", (part, dx, dy) => {
    expect(directed(card(part), dx, dy)).toEqual(card(part));
  });

  it.each([
    ["start", 2, 10],
    ["end", -3, -8],
  ] as const)("a bar's %s zone dragged vertically (%i, %i) moves the bar", (part, dx, dy) => {
    expect(directed(bar(part), dx, dy)).toEqual(bar("body"));
  });

  it.each([
    ["start", 10, 2],
    ["end", -8, 3],
    ["end", 5, 5],
  ] as const)("a bar's %s zone dragged along the days (%i, %i) still stretches", (part, dx, dy) => {
    expect(directed(bar(part), dx, dy)).toEqual(bar(part));
  });

  it("other presses are returned as they are", () => {
    const presses: Press[] = [card("body"), bar("body"), { kind: "slot", at: grid(D16, h(9)) }, { kind: "headerCell", at: head(D16) }, { kind: "sidebar", id: "t1" }];
    for (const p of presses) expect(directed(p, 10, 0)).toBe(p);
  });
});

describe("proposeGroup: a selected set dragged by one rigid offset (multi-selection §6.1, D6)", () => {
  const timedM = (key: string, day: number, from: number, to: number, endDay = day): GroupMember => ({
    key,
    id: key,
    schedule: { kind: "timed", startAt: at(day, from), endAt: at(endDay, to), tz: BERLIN },
  });
  const allDayM = (key: string, from: number, to = from): GroupMember => ({ key, id: key, schedule: { kind: "allDay", start: iso(from), end: iso(to) } });
  const cardPress = (day: number, minute: number): Extract<Press, { kind: "card" }> => ({ kind: "card", id: "a", part: "body", at: grid(day, minute) });
  /** Each move as `id: [startDay, startMin, endDay, endMin]` (timed) or `id: start..end` (all-day). */
  const movesOf = (g: GroupMove | undefined) => {
    if (!g) throw new Error("no move");
    return Object.fromEntries(
      g.moves.map((m) => {
        const s = m.schedule;
        if (s.kind === "allDay") return [m.id, `${s.start}..${s.end}`];
        if (s.kind !== "timed") throw new Error("no schedule");
        const w = (i: Instant) => [epochDayOf(localDay(i, BERLIN)), minuteOfDay(i, BERLIN)];
        return [m.id, [...w(s.startAt), ...w(s.endAt)]];
      }),
    );
  };

  it("a group moves by the grabbed card's snapped offset, others keep their minute", () => {
    const a = timedM("a", D16, h(10), h(11));
    const members = [a, timedM("b", D16, h(13, 7), h(13, 52)), timedM("c", D17, h(8, 20), h(9))];
    // Grabbed 20 minutes into the card, dropped one day right with its top at 10:37 → snapped 10:30.
    const g = proposeGroup(cardPress(D16, h(10, 20)), a, members, grid(D17, h(10, 57)), ctx());
    expect([g?.days, g?.minutes]).toEqual([1, 30]);
    expect(movesOf(g)).toEqual({
      a: [D17, h(10, 30), D17, h(11, 30)],
      b: [D17, h(13, 37), D17, h(14, 22)],
      c: [D18, h(8, 50), D18, h(9, 30)],
    });
    // With snap off the offset is the pointer's own minute.
    expect(proposeGroup(cardPress(D16, h(10, 20)), a, members, grid(D16, h(10, 27)), ctx({ snap: false }))?.minutes).toBe(7);
  });

  it("the minute offset is clamped by the earliest start and the latest end", () => {
    const a = timedM("a", D16, h(10), h(11));
    const members = [a, timedM("b", D17, h(1), h(2)), timedM("c", D16, h(20), h(22, 30))];
    // Up by 9 hours: b's 01:00 allows only 1 hour earlier.
    expect(proposeGroup(cardPress(D16, h(10)), a, members, grid(D16, h(1)), ctx())?.minutes).toBe(-60);
    // Down by 5 hours: c's 22:30 allows only 1.5 hours later.
    const down = proposeGroup(cardPress(D16, h(10)), a, members, grid(D16, h(15)), ctx());
    expect(down?.minutes).toBe(90);
    expect(movesOf(down).c).toEqual([D16, h(21, 30), D17, 0]);
    // A member already across midnight does not constrain the offset; it moves by it too.
    const night = timedM("n", D16, h(23), h(2), D17);
    const g = proposeGroup(cardPress(D16, h(10)), a, [a, night], grid(D16, h(13)), ctx());
    expect(g?.minutes).toBe(180);
    expect(movesOf(g).n).toEqual([D17, h(2), D17, h(5)]);
  });

  it("an all-day member moves by days only", () => {
    const a = timedM("a", D16, h(10), h(11));
    const g = proposeGroup(cardPress(D16, h(10)), a, [a, allDayM("x", D16, D17)], grid(D18, h(12)), ctx());
    expect([g?.days, g?.minutes]).toEqual([2, 120]);
    expect(movesOf(g)).toEqual({ a: [D18, h(12), D18, h(13)], x: range(D18, D18 + 1) });
  });

  it("a timed grab over the header changes days only", () => {
    const a = timedM("a", D16, h(10), h(11));
    const members = [a, allDayM("x", D16)];
    const g = proposeGroup(cardPress(D16, h(10)), a, members, head(D17), ctx());
    expect([g?.days, g?.minutes]).toEqual([1, 0]);
    expect(movesOf(g)).toEqual({ a: [D17, h(10), D17, h(11)], x: range(D17, D17) });
    // A bar's grab over the grid likewise: no kind changes and no minute offset.
    const bar: Extract<Press, { kind: "bar" }> = { kind: "bar", id: "x", part: "body", at: head(D16) };
    const b = proposeGroup(bar, members[1]!, members, grid(D18, h(15)), ctx());
    expect([b?.days, b?.minutes]).toEqual([2, 0]);
    expect(movesOf(b)).toEqual({ a: [D18, h(10), D18, h(11)], x: range(D18, D18) });
  });

  it("no change → undefined", () => {
    const a = timedM("a", D16, h(10), h(11));
    const members = [a, allDayM("x", D16)];
    expect(proposeGroup(cardPress(D16, h(10, 20)), a, members, grid(D16, h(10, 25)), ctx())).toBeUndefined();
    expect(proposeGroup(cardPress(D16, h(10)), a, members, head(D16), ctx())).toBeUndefined();
    // Members whose schedule the offset leaves as it is are left out: the all-day one for minutes alone.
    expect(Object.keys(movesOf(proposeGroup(cardPress(D16, h(10)), a, members, grid(D16, h(11)), ctx())))).toEqual(["a"]);
  });

  it("an offset a member cannot take is refused whole: a card moved into the spring-forward gap blocks the drag, never a partial move", () => {
    // Europe/Berlin 2026-03-29: 02:00 → 03:00. Moved onto it, 02:00–03:00 resolves to 03:00–03:00 (invalid).
    const MAR28 = d("2026-03-28");
    const a = timedM("a", MAR28, h(10), h(11));
    const gap = timedM("b", MAR28, h(2), h(3));
    expect(proposeGroup(cardPress(MAR28, h(10)), a, [a, gap], grid(MAR28 + 1, h(10)), ctx())).toBeUndefined();
    expect(groupMoves([a, gap], { days: 1, minutes: 0 }, BERLIN)).toBeUndefined();
    // Another day both can take moves both.
    expect(Object.keys(movesOf(proposeGroup(cardPress(MAR28, h(10)), a, [a, gap], grid(MAR28 + 2, h(10)), ctx())))).toEqual(["a", "b"]);
  });

  it("keeps each member's occurrence and writes the device zone", () => {
    const a = { ...timedM("a", D16, h(10), h(11)), key: "a/2026-11-16", occurrence: "2026-11-16" };
    const ny: GroupMember = { key: "b", id: "b", schedule: { kind: "timed", startAt: at(D16, h(9), NY), endAt: at(D16, h(10), NY), tz: NY } };
    const g = proposeGroup(cardPress(D16, h(10)), a, [a, ny], grid(D17, h(10)), ctx());
    expect(g?.moves.map((m) => [m.id, m.occurrence, m.schedule.kind === "timed" ? m.schedule.tz : ""])).toEqual([
      ["a", "2026-11-16", BERLIN],
      ["b", undefined, BERLIN],
    ]);
  });
});

describe("copy (duplicate tasks spec §6.2, ADR 0025)", () => {
  const LANE = 24;
  const row = (task: string, lane: number): HeaderRow => ({ key: task, task, top: lane * LANE, bottom: (lane + 1) * LANE });
  const hy = (day: number, y: number): HeaderPoint => ({ area: "header", day, y });
  const COPY = ctx({ copy: true });

  it("copy: a proposal equal to the current schedule is a change", () => {
    const card = timedTask("c", D16, h(10), h(11));
    const press: Press = { kind: "card", id: "c", part: "body", at: grid(D16, h(10, 20)) };
    // A move there is nothing to do; a copy lands at the same time.
    expect(propose(press, card, grid(D16, h(10, 20)), ctx())).toEqual({ kind: "none" });
    const p = propose(press, card, grid(D16, h(10, 20)), COPY);
    expect(timedOf(p, "change")).toEqual([D16, h(10), D16, h(11)]);
    expect(p).toMatchObject({ kind: "change", id: "c" });
    // A bar on its own day, without a place, likewise.
    const bar: Press = { kind: "bar", id: "b", part: "body", at: head(D16) };
    expect(propose(bar, allDayTask("b", D16), head(D16), ctx())).toEqual({ kind: "none" });
    expect(allDayOf(propose(bar, allDayTask("b", D16), head(D16), COPY), "change")).toBe(range(D16, D16));
  });

  it("copy: a header place counts the source (after = itself is reachable) and lifts nothing", () => {
    const c = ctx({ copy: true, headerRows: (start) => (start === D16 ? [row("a", 0), row("b", 1), row("c", 2)] : []) });
    const press: Press = { kind: "bar", id: "b", part: "body", at: head(D16) };
    // Just below b: after b, the copy takes c's lane and c moves down one; b stays where it is.
    expect(propose(press, allDayTask("b", D16), hy(D16, 40), c)).toMatchObject({
      kind: "change",
      id: "b",
      place: { day: D16, after: "b", y: 2 * LANE, shifts: [{ key: "c", dy: LANE }] },
    });
    // Just above b: after a, b and c move down; the move would keep b in its own slot.
    expect(propose(press, allDayTask("b", D16), hy(D16, 30), c)).toMatchObject({
      place: { day: D16, after: "a", y: LANE, shifts: [{ key: "b", dy: LANE }, { key: "c", dy: LANE }] },
    });
    expect(propose(press, allDayTask("b", D16), hy(D16, 30), { ...c, copy: false })).toMatchObject({ place: { after: "a", y: LANE, shifts: [] } });
    // Below the last bar: one more lane for the copy.
    expect(propose(press, allDayTask("b", D16), hy(D16, 70), c)).toMatchObject({ place: { after: "c", y: 3 * LANE, shifts: [] } });
  });

  it("copy: groupMoves keeps unchanged members and allows offset 0", () => {
    const a: GroupMember = { key: "a", id: "a", schedule: { kind: "timed", startAt: at(D16, h(10)), endAt: at(D16, h(11)), tz: BERLIN } };
    const x: GroupMember = { key: "x", id: "x", schedule: { kind: "allDay", start: iso(D16), end: iso(D16) } };
    expect(groupMoves([a, x], { days: 0, minutes: 0 }, BERLIN)).toBeUndefined();
    expect(groupMoves([a, x], { days: 0, minutes: 0 }, BERLIN, true)?.map((m) => m.id)).toEqual(["a", "x"]);
    // Minutes alone leave the all-day member as it was: a move leaves it out, a copy keeps it.
    expect(groupMoves([a, x], { days: 0, minutes: 60 }, BERLIN)?.map((m) => m.id)).toEqual(["a"]);
    expect(groupMoves([a, x], { days: 0, minutes: 60 }, BERLIN, true)?.map((m) => m.id)).toEqual(["a", "x"]);
    // proposeGroup passes the context's copy: the offset 0 is a drop.
    const press: Extract<Press, { kind: "card" }> = { kind: "card", id: "a", part: "body", at: grid(D16, h(10)) };
    expect(proposeGroup(press, a, [a, x], grid(D16, h(10)), ctx())).toBeUndefined();
    expect(proposeGroup(press, a, [a, x], grid(D16, h(10)), COPY)).toMatchObject({ days: 0, minutes: 0, moves: [{ id: "a" }, { id: "x" }] });
  });
});

describe("nothing lands hidden: keepOutOfNight (hide the night, spec 2026-11-30 §5, §8 cases 16–21)", () => {
  // The night 01:00–07:00, collapsed (and wrapped, 23:00–07:00).
  const NIGHT = axisOf({ hidden: true, start: h(1), end: h(7) }, false);
  const WRAPPED = axisOf({ hidden: true, start: h(23), end: h(7) }, false);
  const OPEN = axisOf({ hidden: true, start: h(1), end: h(7) }, true);
  const on = (over: Partial<GestureCtx> = {}) => ctx({ axis: NIGHT, ...over });
  /** A grid point on the strip (the ribbon's proportional minute, `nightPiece` set). */
  const strip = (day: number, minute: number): GridPoint => ({ area: "grid", day, minute, nightPiece: 0 });

  describe("the pure step", () => {
    it("leaves every slot alone on the identity or an open night", () => {
      expect(keepOutOfNight(IDENTITY, h(2), h(3), "above")).toEqual({ startMin: h(2), endMin: h(3) });
      expect(keepOutOfNight(OPEN, h(2), h(3), "below", "start")).toEqual({ startMin: h(2), endMin: h(3) });
    });
    it("pushes a slot wholly inside a piece to the side it came from, keeping its length", () => {
      expect(keepOutOfNight(NIGHT, h(2), h(3), "above")).toEqual({ startMin: 0, endMin: h(1) });
      expect(keepOutOfNight(NIGHT, h(2), h(3), "below")).toEqual({ startMin: h(7), endMin: h(8) });
      // No room above 00:00: the other side.
      expect(keepOutOfNight(NIGHT, h(2), h(4), "above")).toEqual({ startMin: h(7), endMin: h(9) });
      expect(keepOutOfNight(WRAPPED, h(23, 15), h(23, 45), "below")).toEqual({ startMin: h(22, 30), endMin: h(23) });
    });
    it("a slot too long to leave the night on either side lands next to it, one grid step out of it", () => {
      // 23:00–07:00 and a 6 h card in its morning piece: room below (07:00–13:00), from either side.
      expect(keepOutOfNight(WRAPPED, h(0, 30), h(6, 30), "above")).toEqual({ startMin: h(7), endMin: h(13) });
      expect(keepOutOfNight(WRAPPED, h(0, 30), h(6, 30), "below")).toEqual({ startMin: h(7), endMin: h(13) });
      // 00:00–18:00 and a 7 h card: no room above 00:00 nor below 24:00 for all of it; across the night's end instead.
      const LONG = axisOf({ hidden: true, start: 0, end: h(18) }, false);
      expect(keepOutOfNight(LONG, h(5), h(12), "below")).toEqual({ startMin: h(11, 15), endMin: h(18, 15) });
      expect(keepOutOfNight(LONG, h(5), h(12), "above")).toEqual({ startMin: h(11, 15), endMin: h(18, 15) });
      // 06:00–24:00 and a 7 h card: across the night's start, on the side that has room.
      const LATE = axisOf({ hidden: true, start: h(6), end: 0 }, false);
      expect(keepOutOfNight(LATE, h(10), h(17), "below")).toEqual({ startMin: h(5, 45), endMin: h(12, 45) });
      // In a proposal: a 6 h card dropped in a 01:00–19:00 night is drawn across its end, not refused.
      const night18 = axisOf({ hidden: true, start: h(1), end: h(19) }, false);
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(19)) }, timedTask("c", D16, h(17), h(23)), strip(D16, h(5)), on({ axis: night18, nightFrom: h(20) }));
      expect(timedOf(p, "change")).toEqual([D16, h(13, 15), D16, h(19, 15)]);
    });
    it("keeps a slot that only crosses an edge, or spans the piece", () => {
      expect(keepOutOfNight(NIGHT, h(0, 30), h(1, 30), "above")).toEqual({ startMin: h(0, 30), endMin: h(1, 30) });
      expect(keepOutOfNight(NIGHT, h(0, 30), h(8), "below")).toEqual({ startMin: h(0, 30), endMin: h(8) });
    });
    it("a resize keeps its fixed edge and stops the moving one at the strip", () => {
      expect(keepOutOfNight(NIGHT, 0, h(3), "above", "start")).toEqual({ startMin: 0, endMin: h(1) });
      expect(keepOutOfNight(NIGHT, 0, h(3), "below", "start")).toEqual({ startMin: 0, endMin: h(7) });
      expect(keepOutOfNight(NIGHT, h(5), h(9), "below", "end")).toEqual({ startMin: h(7), endMin: h(9) });
      // Its fixed edge inside the night: stopping at the strip would hide it, so nothing is proposed.
      expect(keepOutOfNight(NIGHT, h(6), h(6, 30), "below", "start")).toBeNull();
    });
  });

  describe("in the proposals, while the night is collapsed", () => {
    it("a 30-minute card grabbed at its bottom, the pointer at 07:00 from below: 07:00–07:30", () => {
      const card = timedTask("c", D16, h(9), h(9, 30));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(9, 28)) }, card, grid(D16, h(7)), on({ nightFrom: h(7, 20) }));
      expect(timedOf(p, "change")).toEqual([D16, h(7), D16, h(7, 30)]);
    });
    it("a 60-minute card dragged down onto the strip from above: 00:00–01:00", () => {
      const card = timedTask("c", D17, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D17, h(10)) }, card, strip(D16, h(3)), on({ nightFrom: h(0, 40) }));
      expect(timedOf(p, "change")).toEqual([D16, 0, D16, h(1)]);
    });
    it("the side comes from the slot when the pointer's last minute is unknown", () => {
      const card = timedTask("c", D17, h(10), h(11));
      const press: Press = { kind: "card", id: "c", part: "body", at: grid(D17, h(10)) };
      expect(timedOf(propose(press, card, strip(D16, h(2)), on()), "change")).toEqual([D16, 0, D16, h(1)]);
      expect(timedOf(propose(press, card, strip(D16, h(5)), on()), "change")).toEqual([D16, h(7), D16, h(8)]);
    });
    it("a card crossing the edge (00:30–01:30) is kept as proposed", () => {
      const card = timedTask("c", D16, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, card, grid(D16, h(0, 30)), on({ nightFrom: h(0, 30) }));
      expect(timedOf(p, "change")).toEqual([D16, h(0, 30), D16, h(1, 30)]);
    });
    it("a copy is kept out of the night too", () => {
      const card = timedTask("c", D16, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, card, strip(D16, h(3)), on({ copy: true, nightFrom: h(8) }));
      expect(timedOf(p, "change")).toEqual([D16, h(7), D16, h(8)]);
    });
    it("a resize of the end into the strip stops at 01:00", () => {
      const card = timedTask("c", D16, 0, h(0, 30));
      const p = propose({ kind: "card", id: "c", part: "bottom", at: grid(D16, h(0, 30)) }, card, strip(D16, h(3)), on({ nightFrom: h(0, 50) }));
      expect(timedOf(p, "change")).toEqual([D16, 0, D16, h(1)]);
    });
    it("a resize of the top into the strip from below stops at 07:00", () => {
      const card = timedTask("c", D16, h(8), h(9));
      const p = propose({ kind: "card", id: "c", part: "top", at: grid(D16, h(8)) }, card, strip(D16, h(4)), on({ nightFrom: h(7, 30) }));
      expect(timedOf(p, "change")).toEqual([D16, h(7), D16, h(9)]);
    });
    it("a draw into the strip ends at its edge (01:00; the wrapped night's 23:00)", () => {
      expect(timedOf(propose(slot(grid(D16, 0)), undefined, strip(D16, h(3)), on({ nightFrom: h(0, 40) })))).toEqual([D16, 0, D16, h(1)]);
      expect(timedOf(propose(slot(grid(D16, h(23))), undefined, strip(D16, h(3)), on({ nightFrom: h(8) })))).toEqual([D16, h(7), D16, h(23)]);
      expect(timedOf(propose(slot(grid(D16, h(22))), undefined, { ...strip(D16, h(23, 30)), nightPiece: 1 }, on({ axis: WRAPPED, nightFrom: h(22, 50) })))).toEqual([D16, h(22), D16, h(23)]);
    });
    it("a sidebar drop and a bar dropped in the grid land just outside the strip", () => {
      const t = task("s");
      expect(timedOf(propose({ kind: "sidebar", id: "s" }, t, strip(D16, h(3)), on({ nightFrom: h(0, 30) })), "change")).toEqual([D16, 0, D16, h(1)]);
      expect(timedOf(propose({ kind: "sidebar", id: "s" }, t, strip(D16, h(3)), on({ nightFrom: h(8) })), "change")).toEqual([D16, h(7), D16, h(8)]);
      const bar = allDayTask("b", D16);
      expect(timedOf(propose({ kind: "bar", id: "b", part: "body", at: head(D16) }, bar, strip(D16, h(6)), on()), "change")).toEqual([D16, h(7), D16, h(8)]);
    });
    it("a slot moved by Space (spaceMove) never lands hidden: into the strip nothing, past it outside", () => {
      const drawn = slot(grid(D16, h(8))) as Press & { kind: "slot" };
      const spaced = (to: GridPoint, c: GestureCtx) => {
        const m = spaceMove(drawn, grid(D16, h(9)), to, c.snap);
        return propose(m.press, undefined, m.pointer, c);
      };
      // 08:00–09:00 moved up by the strip's proportional 03:00: 02:00–03:00 is wholly in the night.
      expect(spaced(strip(D16, h(3)), on({ nightFrom: h(7, 30) })).kind).toBe("none");
      // Past the strip (the pointer at 00:30): the slot stops at 00:00, 00:00–01:00, just above it.
      expect(timedOf(spaced(grid(D16, h(0, 30)), on({ nightFrom: h(0, 30) })))).toEqual([D16, 0, D16, h(1)]);
    });
    it("the draft's move lands outside the strip", () => {
      const press: Press = { kind: "draft", schedule: { kind: "timed", startAt: at(D16, h(10)), endAt: at(D16, h(11)), tz: BERLIN }, at: grid(D16, h(10)) };
      expect(timedOf(propose(press, undefined, strip(D16, h(3)), on({ nightFrom: h(9) })))).toEqual([D16, h(7), D16, h(8)]);
    });
    it("an open night changes nothing", () => {
      const card = timedTask("c", D16, h(10), h(11));
      const p = propose({ kind: "card", id: "c", part: "body", at: grid(D16, h(10)) }, card, grid(D16, h(3)), on({ axis: OPEN, nightFrom: h(2) }));
      expect(timedOf(p, "change")).toEqual([D16, h(3), D16, h(4)]);
    });
  });

  describe("a group", () => {
    const timedM = (key: string, from: number, to: number): GroupMember => ({
      key,
      id: key,
      schedule: { kind: "timed", startAt: at(D16, from), endAt: at(D16, to), tz: BERLIN },
    });
    const a = timedM("a", h(9), h(10));
    const b = timedM("b", h(12), h(13));
    const press: Extract<Press, { kind: "card" }> = { kind: "card", id: "a", part: "body", at: grid(D16, h(9)) };
    const bounds: [number, number] = [-h(9), h(11)];

    it("nudges the offset so no member lies wholly in a collapsed piece", () => {
      // The first would land at 03:00 and the second at 06:00, both hidden: both just below the strip.
      expect(groupOffset(press, a, bounds, strip(D16, h(3)), on({ nightFrom: h(8) }), [a, b])).toEqual({ days: 0, minutes: -h(2) });
      // From above there is no room for both (the first would leave the day): the other side.
      expect(groupOffset(press, a, bounds, strip(D16, h(3)), on({ nightFrom: h(0, 30) }), [a, b])).toEqual({ days: 0, minutes: -h(2) });
      expect(proposeGroup(press, a, [a, b], strip(D16, h(3)), on({ nightFrom: h(8) }))?.minutes).toBe(-h(2));
    });
    it("keeps an offset that leaves every member visible, and refuses one it cannot fix within the bounds", () => {
      expect(groupOffset(press, a, bounds, grid(D16, h(8)), on({ nightFrom: h(8) }), [a, b])).toEqual({ days: 0, minutes: -h(1) });
      // A member already hidden before the drag does not move the offset.
      const hidden = timedM("h", h(2), h(3));
      expect(groupOffset(press, a, [-h(2), h(11)], grid(D16, h(9, 15)), on(), [a, hidden])).toEqual({ days: 0, minutes: 15 });
      // Neither side fits the bounds (below needs −2 h, above −9 h): refused.
      expect(groupOffset(press, a, [-h(8), -h(3)], strip(D16, h(3)), on(), [a, b])).toBeNull();
    });
    it("the identity leaves the offset as it was", () => {
      expect(groupOffset(press, a, bounds, grid(D16, h(3)), ctx({ axis: IDENTITY }), [a, b])).toEqual(groupOffset(press, a, bounds, grid(D16, h(3)), ctx()));
    });
  });
});
