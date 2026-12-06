import { describe, expect, it } from "vitest";
import { Op, RepeatMode, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import {
  atWallTime,
  instantOf,
  isoDate,
  localDay,
  minuteOfDay,
  parseIsoDate,
  timestampOf,
  type Instant,
} from "../core/time";
import { reminder, reminders, repeating, task } from "../../../test/sync-fixtures";
import { NO_DEFAULTS, remindersOf, type ReminderDefaults } from "./reminders";
import { rebase } from "../sync";
import {
  daysOf,
  pickDay,
  preset,
  REPEAT_PATHS,
  scheduleCtx,
  scheduleLabel,
  offsetSchedule,
  scheduleOf,
  sameSchedule,
  setSchedule,
  shiftSchedule,
  slotSchedule,
  validSchedule,
  type Schedule,
  type ScheduleCtx,
} from "./schedule";
import { pickRange, setAllDay, setEnd, setStart } from "./schedule-panel";

const BERLIN = "Europe/Berlin";
const NY = "America/New_York";
const d = parseIsoDate;
const at = (day: string, minute: number, zone = BERLIN): Instant => atWallTime(d(day), minute, zone);
const timed = (day: string, from: number, to: number, endDay = day, tz = BERLIN): Schedule => ({
  kind: "timed",
  startAt: at(day, from, tz),
  endAt: at(endDay, to, tz),
  tz,
});
const allDay = (start: string, end = start): Schedule => ({ kind: "allDay", start, end });
const ctx = (over: Partial<ScheduleCtx> = {}): ScheduleCtx => ({
  zone: BERLIN,
  // Monday 16 Nov 2026, 14:20 in Berlin.
  now: at("2026-11-16", 14 * 60 + 20),
  defaultDurationMin: 60,
  weekStart: 1,
  ...over,
});
const h = (hh: number, mm = 0) => hh * 60 + mm;

/** `[date, minute]` of an instant on the Berlin wall clock. */
const wall = (i: Instant, zone = BERLIN) => [isoDate(localDay(i, zone)), minuteOfDay(i, zone)];
function timedWall(s: Schedule, zone = BERLIN) {
  if (s.kind !== "timed") throw new Error(`not timed: ${s.kind}`);
  return { start: wall(s.startAt, zone), end: wall(s.endAt, zone), tz: s.tz };
}

describe("scheduleOf / sameSchedule", () => {
  it("reads each kind from the task", () => {
    expect(scheduleOf(task("a"))).toEqual({ kind: "none" });
    expect(scheduleOf(task("a", { scheduleKind: ScheduleKind.NONE }))).toEqual({ kind: "none" });
    expect(scheduleOf(task("a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-18" }))).toEqual(
      allDay("2026-11-16", "2026-11-18"),
    );
    const s = timed("2026-11-16", h(10), h(11));
    if (s.kind !== "timed") throw new Error("unreachable");
    const t = task("a", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf(s.startAt),
      endAt: timestampOf(s.endAt),
      tz: BERLIN,
    });
    const read = scheduleOf(t);
    expect(sameSchedule(read, s)).toBe(true);
    expect(read.kind === "timed" && read.tz).toBe(BERLIN);
    expect(instantOf(t.startAt!).equals(s.startAt)).toBe(true);
  });

  it("compares kind, dates, instants and zone", () => {
    expect(sameSchedule({ kind: "none" }, { kind: "none" })).toBe(true);
    expect(sameSchedule({ kind: "none" }, allDay("2026-11-16"))).toBe(false);
    expect(sameSchedule(allDay("2026-11-16"), allDay("2026-11-16"))).toBe(true);
    expect(sameSchedule(allDay("2026-11-16"), allDay("2026-11-16", "2026-11-17"))).toBe(false);
    expect(sameSchedule(timed("2026-11-16", h(10), h(11)), timed("2026-11-16", h(10), h(11)))).toBe(true);
    expect(sameSchedule(timed("2026-11-16", h(10), h(11)), timed("2026-11-16", h(10), h(12)))).toBe(false);
    // The same instants in another zone are another schedule: the zone is part of what is stored.
    const berlin = timed("2026-11-16", h(10), h(11));
    expect(sameSchedule(berlin, { ...berlin, tz: NY } as Schedule)).toBe(false);
  });
});

describe("validSchedule", () => {
  it("accepts none and a sound all-day or timed schedule", () => {
    expect(validSchedule({ kind: "none" })).toBe(true);
    expect(validSchedule(allDay("2026-11-16"))).toBe(true);
    expect(validSchedule(timed("2026-11-16", h(10), h(11)))).toBe(true);
  });

  it("all-day: end not before start, at most 366 days apart (as the planner compares)", () => {
    expect(validSchedule(allDay("2026-11-17", "2026-11-16"))).toBe(false);
    expect(validSchedule(allDay("2026-01-01", "2027-01-02"))).toBe(true); // 366 days apart
    expect(validSchedule(allDay("2026-01-01", "2027-01-03"))).toBe(false); // 367 days apart
    expect(validSchedule(allDay("not-a-date", "2026-11-16"))).toBe(false);
  });

  it("timed: end after start, at most 14 days, a zone", () => {
    expect(validSchedule(timed("2026-11-16", h(10), h(10)))).toBe(false);
    expect(validSchedule(timed("2026-11-16", h(11), h(10)))).toBe(false);
    expect(validSchedule(timed("2026-11-16", h(10), h(10), "2026-11-30"))).toBe(true); // exactly 14 days
    expect(validSchedule(timed("2026-11-16", h(10), h(11), "2026-11-30"))).toBe(false); // 14 days and 1 h
    const s = timed("2026-11-16", h(10), h(11));
    expect(validSchedule({ ...s, tz: "" } as Schedule)).toBe(false);
  });
});

describe("scheduleCtx", () => {
  it("joins the zone and clock with the two preferences the transitions use", () => {
    const now = at("2026-11-16", 600);
    expect(scheduleCtx({ weekStart: 7, defaultDurationMin: 45 }, now, "Europe/Berlin")).toEqual({
      zone: "Europe/Berlin",
      now,
      defaultDurationMin: 45,
      weekStart: 7,
    });
  });
});

describe("panel transitions", () => {
  it("all-day off puts the first day at the next round hour when it is today, else at 09:00", () => {
    const today = setAllDay(allDay("2026-11-16"), false, ctx());
    expect(timedWall(today)).toEqual({ start: ["2026-11-16", h(15)], end: ["2026-11-16", h(16)], tz: BERLIN });
    const later = setAllDay(allDay("2026-11-18", "2026-11-19"), false, ctx());
    expect(timedWall(later)).toEqual({ start: ["2026-11-18", h(9)], end: ["2026-11-18", h(10)], tz: BERLIN });
    // The default duration sets the length.
    expect(timedWall(setAllDay(allDay("2026-11-18"), false, ctx({ defaultDurationMin: 90 }))).end).toEqual(["2026-11-18", h(10, 30)]);
  });

  it("all-day off late in the evening stays on the day (never midnight of the next)", () => {
    const late = ctx({ now: at("2026-11-16", h(23, 30)) });
    expect(timedWall(setAllDay(allDay("2026-11-16"), false, late)).start).toEqual(["2026-11-16", h(23)]);
  });

  it("all-day on turns a timed schedule into the local dates it covers", () => {
    expect(setAllDay(timed("2026-11-16", h(23), h(1), "2026-11-17"), true, ctx())).toEqual(allDay("2026-11-16", "2026-11-17"));
    expect(setAllDay(timed("2026-11-16", h(10), h(11)), true, ctx())).toEqual(allDay("2026-11-16"));
    // An end at midnight closes the day before: it does not cover the next one.
    expect(setAllDay(timed("2026-11-16", h(10), 1440), true, ctx())).toEqual(allDay("2026-11-16"));
  });

  it("all-day on / off that already hold change nothing", () => {
    const a = allDay("2026-11-16");
    const t = timed("2026-11-16", h(10), h(11));
    expect(setAllDay(a, true, ctx())).toBe(a);
    expect(setAllDay(t, false, ctx())).toBe(t);
  });

  it("with no date, all-day on is today and off is today at the next round hour", () => {
    expect(setAllDay({ kind: "none" }, true, ctx())).toEqual(allDay("2026-11-16"));
    expect(timedWall(setAllDay({ kind: "none" }, false, ctx())).start).toEqual(["2026-11-16", h(15)]);
  });

  it("pickDay keeps the time of day and the duration", () => {
    const s = pickDay(timed("2026-11-16", h(10), h(11)), d("2026-11-18"), ctx());
    expect(timedWall(s)).toEqual({ start: ["2026-11-18", h(10)], end: ["2026-11-18", h(11)], tz: BERLIN });
  });

  it("pickDay on an all-day or empty schedule is that single day", () => {
    expect(pickDay(allDay("2026-11-16", "2026-11-19"), d("2026-11-18"), ctx())).toEqual(allDay("2026-11-18"));
    expect(pickDay({ kind: "none" }, d("2026-11-18"), ctx())).toEqual(allDay("2026-11-18"));
  });

  it("pickDay into the spring-forward gap resolves without throwing", () => {
    const s = pickDay(timed("2026-11-16", h(2, 30), h(3, 30)), d("2026-03-29"), ctx());
    expect(s.kind).toBe("timed");
    expect(validSchedule(s)).toBe(true);
  });

  it("setStart keeps the duration", () => {
    const s = setStart(timed("2026-11-16", h(10), h(11, 30)), h(14), ctx());
    expect(timedWall(s)).toEqual({ start: ["2026-11-16", h(14)], end: ["2026-11-16", h(15, 30)], tz: BERLIN });
    // Across midnight.
    expect(timedWall(setStart(timed("2026-11-16", h(10), h(11)), h(23, 30), ctx())).end).toEqual(["2026-11-17", h(0, 30)]);
  });

  it("setEnd moves the end on its own day; before (or at) the start is refused", () => {
    const s = timed("2026-11-16", h(10), h(11));
    expect(timedWall(setEnd(s, h(12), ctx())!)).toEqual({ start: ["2026-11-16", h(10)], end: ["2026-11-16", h(12)], tz: BERLIN });
    expect(setEnd(s, h(9), ctx())).toBeNull();
    expect(setEnd(s, h(10), ctx())).toBeNull();
    // 24:00 is the end of the day; a range keeps its last day.
    expect(timedWall(setEnd(s, 1440, ctx())!).end).toEqual(["2026-11-17", 0]);
    const range = timed("2026-11-16", h(10), h(11), "2026-11-18");
    expect(timedWall(setEnd(range, h(9), ctx())!).end).toEqual(["2026-11-18", h(9)]);
    // An end at midnight sits on the day it closes.
    expect(timedWall(setEnd(timed("2026-11-16", h(10), 1440), h(12), ctx())!).end).toEqual(["2026-11-16", h(12)]);
  });

  it("setStart ignores a minute outside 0-1439", () => {
    const s = timed("2026-11-16", h(10), h(11));
    for (const m of [-1, 1440, 90.5, Number.NaN]) expect(setStart(s, m, ctx())).toBe(s);
  });

  it("setStart and setEnd leave an all-day or empty schedule alone", () => {
    const a = allDay("2026-11-16");
    expect(setStart(a, h(10), ctx())).toBe(a);
    expect(setEnd(a, h(10), ctx())).toBe(a);
  });

  it("pickRange of a timed schedule is one task from the first day's start to the last day's end", () => {
    const s = pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-17"), d("2026-11-20"), ctx());
    expect(timedWall(s)).toEqual({ start: ["2026-11-17", h(10)], end: ["2026-11-20", h(11)], tz: BERLIN });
    expect(validSchedule(s)).toBe(true);
    // Either order of the two days.
    expect(sameSchedule(pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-20"), d("2026-11-17"), ctx()), s)).toBe(true);
  });

  it("pickRange of one day is pickDay, also for an end that is before the start's time of day", () => {
    const night = timed("2026-11-16", h(23), h(1), "2026-11-17");
    expect(sameSchedule(pickRange(night, d("2026-11-18"), d("2026-11-18"), ctx()), pickDay(night, d("2026-11-18"), ctx()))).toBe(true);
  });

  it("pickRange of an all-day or empty schedule is the dates", () => {
    expect(pickRange(allDay("2026-11-16"), d("2026-11-17"), d("2026-11-19"), ctx())).toEqual(allDay("2026-11-17", "2026-11-19"));
    expect(pickRange({ kind: "none" }, d("2026-11-17"), d("2026-11-19"), ctx())).toEqual(allDay("2026-11-17", "2026-11-19"));
  });

  it("a timed range of 15 days breaks the limit; an all-day one of 367 days too", () => {
    const long = pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-16"), d("2026-11-30"), ctx());
    expect(validSchedule(long)).toBe(false);
    const fits = pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-16"), d("2026-11-29"), ctx());
    expect(validSchedule(fits)).toBe(true);
    const days = (n: number) => pickRange(allDay("2026-01-01"), d("2026-01-01"), d("2026-01-01").add({ days: n }), ctx());
    expect(validSchedule(days(366))).toBe(true);
    expect(validSchedule(days(367))).toBe(false);
  });

  it("edits a task scheduled in another zone in the device zone's wall time and writes that zone", () => {
    const ny = timed("2026-11-16", h(10), h(11), "2026-11-16", NY); // 16:00-17:00 in Berlin
    const moved = pickDay(ny, d("2026-11-18"), ctx());
    expect(timedWall(moved)).toEqual({ start: ["2026-11-18", h(16)], end: ["2026-11-18", h(17)], tz: BERLIN });
    const t = task("a", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf((ny as { startAt: Instant }).startAt),
      endAt: timestampOf((ny as { endAt: Instant }).endAt),
      tz: NY,
    });
    const m = setSchedule(t, moved)!;
    expect(m.patch.case === "task" && m.patch.value.tz).toBe(BERLIN);
    // Merely reading is not rewriting: nothing changes until an edit.
    expect(setSchedule(t, scheduleOf(t))).toBeNull();
  });

  it("quick presets: today, tomorrow, next week (the next week start), clear", () => {
    const c = ctx();
    expect(preset("today", { kind: "none" }, c)).toEqual(allDay("2026-11-16"));
    expect(preset("tomorrow", { kind: "none" }, c)).toEqual(allDay("2026-11-17"));
    expect(preset("nextWeek", { kind: "none" }, c)).toEqual(allDay("2026-11-23")); // Monday start, today is Monday
    expect(preset("nextWeek", { kind: "none" }, ctx({ weekStart: 7 }))).toEqual(allDay("2026-11-22"));
    expect(preset("nextWeek", { kind: "none" }, ctx({ weekStart: 3 }))).toEqual(allDay("2026-11-18"));
    expect(preset("clear", allDay("2026-11-16"), c)).toEqual({ kind: "none" });
    // A timed schedule keeps its time of day and duration.
    expect(timedWall(preset("tomorrow", timed("2026-11-16", h(10), h(11)), c))).toEqual({
      start: ["2026-11-17", h(10)],
      end: ["2026-11-17", h(11)],
      tz: BERLIN,
    });
  });

  it("presets follow the device zone's today, not UTC's", () => {
    // 00:30 on Tuesday 17th in Berlin is still Monday 16th, 23:30 UTC.
    const c = ctx({ now: at("2026-11-17", h(0, 30)) });
    expect(preset("today", { kind: "none" }, c)).toEqual(allDay("2026-11-17"));
    const ny = ctx({ zone: NY, now: at("2026-11-17", h(0, 30)) });
    expect(preset("today", { kind: "none" }, ny)).toEqual(allDay("2026-11-16"));
  });
});

describe("setSchedule", () => {
  const SCHEDULE_PATHS = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"];

  it("is one UPDATE masking exactly schedule_kind and the five schedule fields", () => {
    const m = setSchedule(task("a"), allDay("2026-11-16", "2026-11-17"))!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.id).toBe("a");
    expect(m.mask?.paths).toEqual(SCHEDULE_PATHS);
    expect(m.patch.case === "task" && m.patch.value).toMatchObject({
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-11-16",
      endDate: "2026-11-17",
      tz: "",
    });
  });

  it("clears the fields of the other kind", () => {
    const s = timed("2026-11-16", h(10), h(11));
    const a = task("a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    const toTimed = rebase(a, [setSchedule(a, s)!]) as ReturnType<typeof task>;
    expect(toTimed).toMatchObject({ scheduleKind: ScheduleKind.TIMED, startDate: "", endDate: "", tz: BERLIN });
    expect(instantOf(toTimed.startAt!).equals((s as { startAt: Instant }).startAt)).toBe(true);
    const toAllDay = rebase(toTimed, [setSchedule(toTimed, allDay("2026-11-20"))!]) as ReturnType<typeof task>;
    expect(toAllDay).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-20", tz: "" });
    expect(toAllDay.startAt).toBeUndefined();
    expect(toAllDay.endAt).toBeUndefined();
    const cleared = rebase(toAllDay, [setSchedule(toAllDay, { kind: "none" })!]) as ReturnType<typeof task>;
    expect(cleared).toMatchObject({ scheduleKind: ScheduleKind.NONE, startDate: "", endDate: "", tz: "" });
  });

  it("an unchanged schedule is no mutation", () => {
    expect(setSchedule(task("a"), { kind: "none" })).toBeNull();
    const t = task("a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(setSchedule(t, allDay("2026-11-16"))).toBeNull();
    expect(setSchedule(t, allDay("2026-11-17"))).not.toBeNull();
  });

  it("gives a backlog task a date and status todo (planner.Normalize); clearing keeps the backlog", () => {
    const backlog = task("a", { status: TaskStatus.BACKLOG });
    const m = setSchedule(backlog, allDay("2026-11-16"))!;
    expect(m.mask?.paths).toEqual([...SCHEDULE_PATHS, "status"]);
    expect(m.patch.case === "task" && m.patch.value.status).toBe(TaskStatus.TODO);
    const scheduled = task("b", { status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(setSchedule(scheduled, { kind: "none" })!.mask?.paths).toEqual(SCHEDULE_PATHS);
    // A todo or done task keeps its status.
    expect(setSchedule(task("c", { status: TaskStatus.DONE }), allDay("2026-11-16"))!.mask?.paths).toEqual(SCHEDULE_PATHS);
  });
});

describe("setSchedule on a repeating task (M5b A5, A37)", () => {
  const SCHEDULE_PATHS = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"];
  const series = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { exdates: ["2026-11-23"] });

  it("clearing the date clears the repeat in the same UPDATE, so undo restores it", () => {
    const m = setSchedule(series, { kind: "none" })!;
    expect(REPEAT_PATHS).toEqual(["rrule", "repeat_mode", "exdates"]);
    expect(m.mask?.paths).toEqual([...SCHEDULE_PATHS, ...REPEAT_PATHS]);
    const after = rebase(series, [m]) as ReturnType<typeof task>;
    expect(after).toMatchObject({ scheduleKind: ScheduleKind.NONE, rrule: "", exdates: [], repeatMode: RepeatMode.DUE });
  });

  it("a new date moves the series' start and keeps the rule (A37)", () => {
    const m = setSchedule(series, allDay("2026-11-18"))!;
    expect(m.mask?.paths).toEqual(SCHEDULE_PATHS);
    expect(rebase(series, [m])).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=MO", startDate: "2026-11-18" });
  });

  it("a plain task's clear masks no repeat path", () => {
    const plain = task("p", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(setSchedule(plain, { kind: "none" })!.mask?.paths).toEqual(SCHEDULE_PATHS);
  });
});

describe("daysOf", () => {
  const span = (s: Schedule, zone = BERLIN) => {
    const r = daysOf(s, zone);
    return r && [isoDate(r.from), isoDate(r.to)];
  };
  it("is the inclusive days of an all-day schedule, none for no date", () => {
    expect(span({ kind: "none" })).toBeNull();
    expect(span(allDay("2026-11-16"))).toEqual(["2026-11-16", "2026-11-16"]);
    expect(span(allDay("2026-11-16", "2026-11-18"))).toEqual(["2026-11-16", "2026-11-18"]);
  });
  it("is the days a timed schedule shows on the zone's wall clock; an end at midnight closes the day before", () => {
    expect(span(timed("2026-11-16", h(10), h(11)))).toEqual(["2026-11-16", "2026-11-16"]);
    expect(span(timed("2026-11-16", h(22), h(24)))).toEqual(["2026-11-16", "2026-11-16"]);
    expect(span(timed("2026-11-16", h(10), h(11), "2026-11-18"))).toEqual(["2026-11-16", "2026-11-18"]);
    // 10:00-11:00 Berlin is 04:00-05:00 in New York, the same day; 23:30 Berlin is 17:30 there.
    expect(span(timed("2026-11-16", h(23, 30), h(24)), NY)).toEqual(["2026-11-16", "2026-11-16"]);
  });
});

describe("scheduleLabel", () => {
  const label = (s: Schedule, hour12 = false, zone = BERLIN) => scheduleLabel(s, zone, hour12);
  it("reads No date, a day, a range and a timed day", () => {
    expect(label({ kind: "none" })).toBe("No date");
    expect(label(allDay("2026-11-16"))).toBe("Mon 16 Nov");
    expect(label(allDay("2026-11-16", "2026-11-18"))).toBe("16\u201318 Nov");
    expect(label(timed("2026-11-16", h(10), h(11)))).toBe("Mon 16 Nov \u00b7 10:00\u201311:00");
  });
  it("names both months of a range that crosses one", () => {
    expect(label(allDay("2026-11-30", "2026-12-02"))).toBe("30 Nov\u20132 Dec");
  });
  it("names the day of each end of a multi-day timed schedule, in the clock of the preference", () => {
    const s = timed("2026-11-16", h(10), h(11), "2026-11-18");
    expect(label(s)).toBe("Mon 16 Nov 10:00 \u2013 Wed 18 Nov 11:00");
    expect(label(s, true)).toBe("Mon 16 Nov 10:00 AM \u2013 Wed 18 Nov 11:00 AM");
    expect(label(timed("2026-11-30", h(22), h(8), "2026-12-01"))).toBe("Mon 30 Nov 22:00 \u2013 Tue 1 Dec 08:00");
  });
  it("follows the 12-hour clock and shows the end of the day", () => {
    expect(label(timed("2026-11-16", h(10), h(13, 30)), true)).toBe("Mon 16 Nov \u00b7 10:00 AM\u20131:30 PM");
    expect(label(timed("2026-11-16", h(22), h(24)))).toBe("Mon 16 Nov \u00b7 22:00\u201324:00");
  });
  it("shows a timed schedule on the given zone's wall clock", () => {
    expect(label(timed("2026-11-16", h(10), h(11)), false, NY)).toBe("Mon 16 Nov \u00b7 04:00\u201305:00");
  });
  it("with today, names a single day near it and keeps the dates of a range and of farther days", () => {
    const near = (s: Schedule) => scheduleLabel(s, BERLIN, false, d("2026-11-17"));
    expect(near(allDay("2026-11-16"))).toBe("Yesterday");
    expect(near(allDay("2026-11-17"))).toBe("Today");
    expect(near(allDay("2026-11-18"))).toBe("Tomorrow");
    expect(near(allDay("2026-11-19"))).toBe("Thu 19 Nov");
    expect(near(allDay("2026-11-15"))).toBe("Sun 15 Nov");
    expect(near(allDay("2026-11-17", "2026-11-18"))).toBe("17\u201318 Nov");
    expect(near(timed("2026-11-17", h(10), h(11)))).toBe("Today \u00b7 10:00\u201311:00");
    expect(near(timed("2026-11-17", h(22), h(2), "2026-11-18"))).toBe("Today 22:00 \u2013 Tomorrow 02:00");
    expect(near({ kind: "none" })).toBe("No date");
  });
});

describe("shiftSchedule", () => {
  const shifted = (s: Schedule, by: { minutes?: number; days?: number }, zone = BERLIN) => {
    const r = shiftSchedule(s, by, zone);
    return r && timedWall(r, zone);
  };
  it("has nothing to move without a date", () => {
    expect(shiftSchedule({ kind: "none" }, { days: 1 }, BERLIN)).toBeNull();
    expect(shiftSchedule({ kind: "none" }, { minutes: 15 }, BERLIN)).toBeNull();
  });
  it("moves both dates of an all-day schedule by days and refuses minutes", () => {
    expect(shiftSchedule(allDay("2026-11-16", "2026-11-18"), { days: 1 }, BERLIN)).toEqual(allDay("2026-11-17", "2026-11-19"));
    expect(shiftSchedule(allDay("2026-11-01"), { days: -1 }, BERLIN)).toEqual(allDay("2026-10-31"));
    expect(shiftSchedule(allDay("2026-11-16"), { minutes: 15 }, BERLIN)).toBeNull();
  });
  it("moves a timed schedule by days keeping its wall times across a DST change", () => {
    // Berlin springs forward on Sunday 29 March 2026 and falls back on Sunday 25 October 2026.
    expect(shifted(timed("2026-03-28", h(10), h(11)), { days: 1 })).toEqual({
      start: ["2026-03-29", h(10)],
      end: ["2026-03-29", h(11)],
      tz: BERLIN,
    });
    // 25 Oct is 25 hours long: a naive 24 h step from 10:00 on the 24th would land on 09:00.
    expect(shifted(timed("2026-10-24", h(10), h(11)), { days: 1 })).toEqual({
      start: ["2026-10-25", h(10)],
      end: ["2026-10-25", h(11)],
      tz: BERLIN,
    });
    expect(shifted(timed("2026-10-25", h(10), h(11)), { days: -1 })).toEqual({
      start: ["2026-10-24", h(10)],
      end: ["2026-10-24", h(11)],
      tz: BERLIN,
    });
    // New York springs forward on Sunday 8 March 2026.
    expect(shifted(timed("2026-03-07", h(9), h(10), "2026-03-07", NY), { days: 1 }, NY)).toEqual({
      start: ["2026-03-08", h(9)],
      end: ["2026-03-08", h(10)],
      tz: NY,
    });
  });
  it("moves a multi-day timed schedule by days and an end at midnight stays midnight (the end of its day)", () => {
    expect(shifted(timed("2026-11-16", h(22), h(8), "2026-11-17"), { days: 1 })).toEqual({
      start: ["2026-11-17", h(22)],
      end: ["2026-11-18", h(8)],
      tz: BERLIN,
    });
    expect(shifted(timed("2026-11-16", h(22), h(24)), { days: 1 })).toEqual({
      start: ["2026-11-17", h(22)],
      end: ["2026-11-18", h(0)],
      tz: BERLIN,
    });
  });
  it("writes the device zone as tz", () => {
    expect(shiftSchedule(timed("2026-11-16", h(10), h(11), "2026-11-16", NY), { days: 1 }, BERLIN)).toMatchObject({ tz: BERLIN });
  });
  it("moves the start to the next grid line in the direction, keeping the duration", () => {
    expect(shifted(timed("2026-11-16", h(10, 7), h(11, 7)), { minutes: 15 })).toMatchObject({ start: ["2026-11-16", h(10, 15)], end: ["2026-11-16", h(11, 15)] });
    expect(shifted(timed("2026-11-16", h(10), h(11)), { minutes: 15 })).toMatchObject({ start: ["2026-11-16", h(10, 15)], end: ["2026-11-16", h(11, 15)] });
    expect(shifted(timed("2026-11-16", h(10, 7), h(11, 7)), { minutes: -15 })).toMatchObject({ start: ["2026-11-16", h(10)], end: ["2026-11-16", h(11)] });
    expect(shifted(timed("2026-11-16", h(10), h(11)), { minutes: -15 })).toMatchObject({ start: ["2026-11-16", h(9, 45)], end: ["2026-11-16", h(10, 45)] });
  });
  it("moves the end by the same time as the start across a DST change", () => {
    // 25 Oct 2026: 02:50 CEST + 15 minutes of the grid is 03:00 CET, 70 real minutes later.
    const s = timed("2026-10-25", h(2, 50), h(5));
    const r = shiftSchedule(s, { minutes: 15 }, BERLIN);
    if (r?.kind !== "timed" || s.kind !== "timed") throw new Error("timed");
    expect(wall(r.startAt)).toEqual(["2026-10-25", h(3)]);
    expect(r.startAt.epochMilliseconds - s.startAt.epochMilliseconds).toBe(70 * 60_000);
    expect(r.endAt.epochMilliseconds - s.endAt.epochMilliseconds).toBe(70 * 60_000);
  });
  it("never moves the start against the step across the repeated hour", () => {
    const cet = (hh: number, mm: number) => at("2026-10-25", h(hh, mm)).add({ hours: 1 }); // the second 02:xx
    const run = (start: Instant, minutes: number) => {
      const r = shiftSchedule({ kind: "timed", startAt: start, endAt: start.add({ hours: 1 }), tz: BERLIN }, { minutes }, BERLIN);
      if (r?.kind !== "timed") throw new Error("timed");
      return r.startAt.epochMilliseconds - start.epochMilliseconds;
    };
    expect(run(cet(2, 10), 15)).toBe(5 * 60_000); // 02:10 CET -> 02:15 CET, not the earlier 02:15 CEST
    expect(run(cet(2, 20), -15)).toBe(-5 * 60_000); // 02:20 CET -> 02:15 CET
    expect(run(at("2026-10-25", h(2, 20)), 15)).toBe(10 * 60_000); // 02:20 CEST -> 02:30 CEST, the nearer one ahead
  });
  it("is null when the shifted end lands on the next day across the repeated hour", () => {
    // 02:50 CEST -> 03:00 CET is 70 real minutes: a 02:50-23:50 task would end at 01:00 the next day.
    expect(shiftSchedule(timed("2026-10-25", h(2, 50), h(23, 50)), { minutes: 15 }, BERLIN)).toBeNull();
  });
  it("is null for no move", () => {
    const s = timed("2026-11-16", h(10), h(11));
    expect(shiftSchedule(s, {}, BERLIN)).toBeNull();
    expect(shiftSchedule(s, { minutes: 0, days: 0 }, BERLIN)).toBeNull();
    expect(shiftSchedule(allDay("2026-11-16"), { days: 0 }, BERLIN)).toBeNull();
  });
  it("is null for a one-day task whose start would move to the next day", () => {
    expect(shiftSchedule(timed("2026-11-16", h(23, 45), h(24)), { minutes: 15 }, BERLIN)).toBeNull();
  });
  it("stays inside the day of a schedule that is inside one", () => {
    expect(shiftSchedule(timed("2026-11-16", h(23, 30), h(24)), { minutes: 15 }, BERLIN)).toBeNull();
    expect(shiftSchedule(timed("2026-11-16", h(0), h(1)), { minutes: -15 }, BERLIN)).toBeNull();
    expect(shifted(timed("2026-11-16", h(22, 45), h(23, 45)), { minutes: 15 })).toMatchObject({ start: ["2026-11-16", h(23)], end: ["2026-11-17", h(0)] });
    expect(shifted(timed("2026-11-16", h(0, 15), h(1)), { minutes: -15 })).toMatchObject({ start: ["2026-11-16", h(0)] });
  });
  it("moves a schedule that crosses midnight freely, by the snapped step", () => {
    expect(shifted(timed("2026-11-16", h(22, 7), h(1), "2026-11-17"), { minutes: 15 })).toMatchObject({
      start: ["2026-11-16", h(22, 15)],
      end: ["2026-11-17", h(1, 8)],
    });
    expect(shifted(timed("2026-11-16", h(0), h(2), "2026-11-17"), { minutes: -15 })).toMatchObject({
      start: ["2026-11-15", h(23, 45)],
      end: ["2026-11-17", h(1, 45)],
    });
  });
  it("rewrites nothing it did not move: a minute and a day together move both", () => {
    expect(shifted(timed("2026-11-16", h(10), h(11)), { minutes: 15, days: 1 })).toMatchObject({ start: ["2026-11-17", h(10, 15)], end: ["2026-11-17", h(11, 15)] });
  });
});

describe("slotSchedule", () => {
  it("is the wall time on that day for the duration, in the zone", () => {
    const s = slotSchedule(d("2026-11-16"), h(9), 60, BERLIN);
    expect(timedWall(s)).toEqual({ start: ["2026-11-16", h(9)], end: ["2026-11-16", h(10)], tz: BERLIN });
    expect(validSchedule(s)).toBe(true);
  });
  it("allows an end at 24:00", () => {
    const s = slotSchedule(d("2026-11-16"), h(23), 60, BERLIN);
    expect(timedWall(s).end).toEqual(["2026-11-17", h(0)]);
    expect(validSchedule(s)).toBe(true);
  });
  it("reads the minute on a DST day's wall clock", () => {
    expect(timedWall(slotSchedule(d("2026-03-29"), h(9), 30, BERLIN))).toMatchObject({ start: ["2026-03-29", h(9)], end: ["2026-03-29", h(9, 30)] });
  });
});

describe("setSchedule and reminders (M5c A2, A3, O2)", () => {
  const SCHEDULE_PATHS = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"];
  const d: ReminderDefaults = { timed: [reminder("b15")], allDay: [reminder("d1m540")] };
  const v = (m: { patch: { value?: unknown } }) => m.patch.value as ReturnType<typeof task>;
  const dated = (over: Parameters<typeof task>[1] = {}) =>
    task("a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16", ...over });

  it("a first date applies the kind's default, masking reminders with schedule_kind (A3)", () => {
    const m = setSchedule(task("a"), timed("2026-11-16", h(10), h(11)), d)!;
    expect(m.mask?.paths).toEqual([...SCHEDULE_PATHS, "reminders"]);
    expect(remindersOf(v(m).reminders)).toEqual([reminder("b15")]);
    const b = setSchedule(task("b", { status: TaskStatus.BACKLOG }), allDay("2026-11-16"), d)!;
    expect(b.mask?.paths).toEqual([...SCHEDULE_PATHS, "status", "reminders"]);
    expect(remindersOf(v(b).reminders)).toEqual([reminder("d1m540")]);
  });

  it("without defaults (the default parameter) a first date writes no reminders", () => {
    expect(setSchedule(task("a"), allDay("2026-11-16"))!.mask?.paths).toEqual(SCHEDULE_PATHS);
    expect(setSchedule(task("a"), allDay("2026-11-16"), NO_DEFAULTS)!.mask?.paths).toEqual(SCHEDULE_PATHS);
  });

  it("a date clear on a task with reminders masks reminders []", () => {
    const t = dated({ reminders: reminders("d1m540") });
    const m = setSchedule(t, { kind: "none" }, d)!;
    expect(m.mask?.paths).toEqual([...SCHEDULE_PATHS, "reminders"]);
    expect(rebase(t, [m])).toMatchObject({ scheduleKind: ScheduleKind.NONE, reminders: [] });
    // A series loses its repeat and its reminders in one UPDATE.
    const r = repeating("r", "FREQ=DAILY", "2026-11-16", { reminders: reminders("d0m540") });
    expect(setSchedule(r, { kind: "none" })!.mask?.paths).toEqual([...SCHEDULE_PATHS, ...REPEAT_PATHS, "reminders"]);
  });

  it("a move keeps the reminders; a kind change converts them (A2)", () => {
    const t = dated({ reminders: reminders("d1m540") });
    expect(setSchedule(t, allDay("2026-11-20"), d)!.mask?.paths).toEqual(SCHEDULE_PATHS);
    const toTimed = setSchedule(t, timed("2026-11-16", h(10), h(11)), d)!;
    expect(toTimed.mask?.paths).toEqual([...SCHEDULE_PATHS, "reminders"]);
    expect(remindersOf(v(toTimed).reminders)).toEqual([reminder("b15")]);
    expect(remindersOf(v(setSchedule(t, timed("2026-11-16", h(10), h(11)))!).reminders)).toEqual([reminder("b0")]);
    // A kind change of a task without reminders writes none (A28).
    expect(setSchedule(dated(), timed("2026-11-16", h(10), h(11)), d)!.mask?.paths).toEqual(SCHEDULE_PATHS);
  });
});

describe("offsetSchedule", () => {
  const offset = (s: Schedule, by: { days: number; minutes: number }, zone = BERLIN) => {
    const r = offsetSchedule(s, by, zone);
    return r && timedWall(r, zone);
  };
  it("moves a timed schedule exactly: days and minutes, no snap to the grid", () => {
    expect(offset(timed("2026-11-16", h(10, 7), h(11)), { days: 1, minutes: 45 })).toEqual({
      start: ["2026-11-17", h(10, 52)],
      end: ["2026-11-17", h(11, 45)],
      tz: BERLIN,
    });
    expect(offset(timed("2026-11-16", h(10, 7), h(11)), { days: 0, minutes: -7 })).toMatchObject({ start: ["2026-11-16", h(10)], end: ["2026-11-16", h(10, 53)] });
  });
  it("keeps the wall times across the DST changes of Europe/Berlin", () => {
    expect(offset(timed("2026-03-28", h(10), h(11)), { days: 1, minutes: 0 })).toMatchObject({ start: ["2026-03-29", h(10)], end: ["2026-03-29", h(11)] });
    expect(offset(timed("2026-10-24", h(10), h(11)), { days: 1, minutes: 0 })).toMatchObject({ start: ["2026-10-25", h(10)], end: ["2026-10-25", h(11)] });
    expect(offset(timed("2026-10-25", h(10), h(11)), { days: -1, minutes: 0 })).toMatchObject({ start: ["2026-10-24", h(10)], end: ["2026-10-24", h(11)] });
  });
  it("carries minutes over midnight, and an end at midnight stays midnight (the end of its day)", () => {
    expect(offset(timed("2026-11-16", h(23), h(24)), { days: 0, minutes: 60 })).toMatchObject({ start: ["2026-11-17", 0], end: ["2026-11-17", h(1)] });
    expect(offset(timed("2026-11-16", h(22), h(24)), { days: 1, minutes: 0 })).toMatchObject({ start: ["2026-11-17", h(22)], end: ["2026-11-18", 0] });
  });
  it("moves a timed schedule across days keeping its span", () => {
    expect(offset(timed("2026-11-16", h(22), h(2), "2026-11-17"), { days: 2, minutes: 15 })).toMatchObject({ start: ["2026-11-18", h(22, 15)], end: ["2026-11-19", h(2, 15)] });
  });
  it("writes the zone as tz", () => {
    expect(offsetSchedule(timed("2026-11-16", h(10), h(11), "2026-11-16", NY), { days: 1, minutes: 0 }, BERLIN)).toMatchObject({ tz: BERLIN });
  });
  it("moves an all-day schedule by days only", () => {
    expect(offsetSchedule(allDay("2026-11-16", "2026-11-18"), { days: -2, minutes: 30 }, BERLIN)).toEqual(allDay("2026-11-14", "2026-11-16"));
  });
  it("has nothing to move without a date", () => {
    expect(offsetSchedule({ kind: "none" }, { days: 1, minutes: 0 }, BERLIN)).toBeNull();
  });
});
