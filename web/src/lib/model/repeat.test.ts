import { describe, expect, it } from "vitest";
import { CoverSource, EntityKind, Op, RepeatMode as PbRepeatMode, ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, epochDayOfIso, instantOf, isoDate, isoOfEpochDay, localDay, minuteOfDay, parseIsoDate, type Instant } from "../core/time";
import { rebase } from "../sync";
import { fakeEngine } from "../../../test/commands-fixtures";
import { cover, list, reminder, reminders, repeating, tag, task, taskTag, ts } from "../../../test/sync-fixtures";
import { remindersOf, type ReminderDefaults } from "./reminders";
import { Cell } from "../../../test/reactive.svelte";
import { parseRule } from "./recurrence";
import {
  closeOccurrence,
  currentOccurrence,
  detachOccurrence,
  endBefore,
  futureOccurrences,
  isOccurrence,
  nextStart,
  occurrenceDayIn,
  occurrenceSchedule,
  occurrenceTask,
  REPEAT_PATHS,
  repeatPresets,
  seriesOf,
  seriesToday,
  setRepeat,
  skipOccurrence,
} from "./repeat";
import { scheduleFields, SCHEDULE_PATHS, scheduleOf, type Schedule } from "./schedule";

const BERLIN = "Europe/Berlin";
const NY = "America/New_York";
const day = (iso: string) => epochDayOfIso(iso)!;
const days = (ns: readonly number[]) => ns.map(isoOfEpochDay);
const at = (iso: string, minute: number, zone = BERLIN): Instant => atWallTime(parseIsoDate(iso), minute, zone);
const timed = (iso: string, minute: number, durationMin: number, zone = BERLIN): Schedule => {
  const startAt = at(iso, minute, zone);
  return { kind: "timed", startAt, endAt: startAt.add({ minutes: durationMin }), tz: zone };
};
const wall = (i: Instant, zone: string) => [isoDate(localDay(i, zone)), minuteOfDay(i, zone)];
const v = (m: Mutation) => m.patch.value as Task;
const paths = (m: Mutation) => [...(m.mask?.paths ?? [])];
const COPY = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
// Link ids are UUIDv5 of the pair, so the tags need real ids.
const G1 = "0193a1b2-c3d4-7e5f-8a9b-000000000001";
const G2 = "0193a1b2-c3d4-7e5f-8a9b-000000000002";
const G3 = "0193a1b2-c3d4-7e5f-8a9b-000000000003";
const TODAY = day("2026-11-16");

describe("seriesOf", () => {
  it("is undefined unless a live, not done, scheduled task has a valid rule; a subtask is one (ADR 0068)", () => {
    const ok = "2026-11-16";
    expect(seriesOf(repeating("a", "FREQ=DAILY", ok))).toBeDefined();
    expect(seriesOf(task("plain", { scheduleKind: ScheduleKind.ALL_DAY, startDate: ok, endDate: ok }))).toBeUndefined();
    expect(seriesOf(repeating("done", "FREQ=DAILY", ok, { status: TaskStatus.DONE }))).toBeUndefined();
    expect(seriesOf(repeating("trashed", "FREQ=DAILY", ok, { deletedAt: ts(1) }))).toBeUndefined();
    expect(seriesOf(repeating("sub", "FREQ=DAILY", ok, { parentTaskId: "p" }))).toBeDefined();
    expect(seriesOf(repeating("undated", "FREQ=DAILY", { kind: "none" }))).toBeUndefined();
    expect(seriesOf(repeating("bad", "FREQ=DAILY;INTERVAL=1", ok))).toBeUndefined();
    expect(seriesOf(repeating("byInCompletion", "FREQ=WEEKLY;BYDAY=MO", ok, { repeatMode: PbRepeatMode.COMPLETION }))).toBeUndefined();
    // A row from before M5b (mode unspecified) reads as due.
    expect(seriesOf(repeating("old", "FREQ=DAILY", ok, { repeatMode: PbRepeatMode.UNSPECIFIED }))?.mode).toBe("due");
  });

  it("reads the anchor, span, exdates and last of an all-day series", () => {
    const s = seriesOf(repeating("a", "FREQ=WEEKLY;BYDAY=MO;COUNT=3", { kind: "allDay", start: "2026-11-16", end: "2026-11-18" }, { exdates: ["2026-11-23", "junk"] }))!;
    expect(s.anchor).toBe(day("2026-11-16"));
    expect(s.spanDays).toBe(2);
    expect(s.timed).toBeUndefined();
    expect([...s.exdates]).toEqual([day("2026-11-23")]);
    expect(s.last).toBe(day("2026-11-30")); // the current + 2 rule dates, the exdated one counting (A2)
    expect(s.rule).toEqual(parseRule("FREQ=WEEKLY;BYDAY=MO;COUNT=3"));
    expect(seriesOf(repeating("u", "FREQ=DAILY;UNTIL=20261231", "2026-11-16"))!.last).toBe(day("2026-12-31"));
    expect(seriesOf(repeating("n", "FREQ=DAILY", "2026-11-16"))!.last).toBeUndefined();
  });

  it("reads a timed series on the wall clock of its zone (dates are tz dates)", () => {
    // 22:00 in New York on Monday 16 Nov is 04:00 on Tuesday in Berlin.
    const t = repeating("ny", "FREQ=WEEKLY;BYDAY=MO", timed("2026-11-16", 22 * 60, 90, NY));
    const s = seriesOf(t)!;
    expect(s.anchor).toBe(day("2026-11-16"));
    expect(s.timed).toEqual({ startMinute: 22 * 60, durationMs: 90 * 60_000, tz: NY });
    expect(s.spanDays).toBe(0);
    expect(currentOccurrence(t)).toBe("2026-11-16");
    expect(seriesOf(repeating("late", "FREQ=DAILY", timed("2026-11-16", 23 * 60, 90, NY)))!.spanDays).toBe(1); // ends 00:30 the next day
    // A timed task ending at midnight closes its day.
    expect(seriesOf(repeating("m", "FREQ=DAILY", timed("2026-11-16", 23 * 60, 60)))!.spanDays).toBe(0);
  });

  it("is memoized per task object and refreshed after a field change of the same object", () => {
    const t = repeating("a", "FREQ=DAILY", "2026-11-16");
    const first = seriesOf(t)!;
    expect(seriesOf(t)).toBe(first);
    t.exdates = ["2026-11-18"];
    const second = seriesOf(t)!;
    expect(second).not.toBe(first);
    expect(second.exdates.has(day("2026-11-18"))).toBe(true);
    t.startDate = t.endDate = "2026-11-20";
    expect(seriesOf(t)!.anchor).toBe(day("2026-11-20"));
    t.rrule = "FREQ=DAILY;COUNT=2";
    expect(seriesOf(t)!.last).toBe(day("2026-11-21"));
    t.status = TaskStatus.DONE;
    expect(seriesOf(t)).toBeUndefined();
  });

  it("is undefined for a won't-do task (closed, Won't do 2026-11-22)", () => {
    const t = repeating("w", "FREQ=DAILY", "2026-11-16");
    expect(seriesOf(t)).toBeDefined();
    t.status = TaskStatus.WONT_DO;
    expect(seriesOf(t)).toBeUndefined();
    expect(seriesOf(repeating("w2", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.WONT_DO }))).toBeUndefined();
  });

  it("the same for a $state proxy edited in place (the store's rows)", () => {
    const row = new Cell(repeating("a", "FREQ=DAILY", "2026-11-16")).value;
    const first = seriesOf(row)!;
    row.exdates.push("2026-11-18");
    expect(seriesOf(row)).not.toBe(first);
    expect([...seriesOf(row)!.exdates]).toEqual([day("2026-11-18")]);
  });
});

describe("currentOccurrence / isOccurrence", () => {
  const t = repeating("a", "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209", "2026-11-17", { exdates: ["2026-11-23"] });

  it("the current occurrence is the start, even off the rule's days", () => {
    expect(currentOccurrence(t)).toBe("2026-11-17");
    expect(isOccurrence(t, "2026-11-17")).toBe(true);
    expect(currentOccurrence(task("plain"))).toBeUndefined();
  });

  it("a rule date after the start, not an exdate, within UNTIL", () => {
    expect(isOccurrence(t, "2026-11-18")).toBe(true);
    expect(isOccurrence(t, "2026-11-25")).toBe(true);
    expect(isOccurrence(t, "2026-12-09")).toBe(true); // UNTIL inclusive
    expect(isOccurrence(t, "2026-11-23")).toBe(false); // exdate
    expect(isOccurrence(t, "2026-11-19")).toBe(false); // off the rule
    expect(isOccurrence(t, "2026-11-16")).toBe(false); // before the start
    expect(isOccurrence(t, "2026-12-14")).toBe(false); // after UNTIL
    expect(isOccurrence(t, "2026-02-31")).toBe(false);
    expect(isOccurrence(t, "")).toBe(false);
  });

  it("COUNT ends it; completion mode has only the current occurrence", () => {
    const c = repeating("c", "FREQ=DAILY;COUNT=3", "2026-11-16");
    expect([isOccurrence(c, "2026-11-18"), isOccurrence(c, "2026-11-19")]).toEqual([true, false]);
    const done = repeating("m", "FREQ=DAILY", "2026-11-16", { repeatMode: PbRepeatMode.COMPLETION });
    expect([isOccurrence(done, "2026-11-16"), isOccurrence(done, "2026-11-17")]).toEqual([true, false]);
  });
});

describe("futureOccurrences", () => {
  it("the dates after the anchor in the window, minus exdates, up to COUNT / UNTIL", () => {
    const s = seriesOf(repeating("a", "FREQ=WEEKLY;BYDAY=TU,TH", "2026-11-17", { exdates: ["2026-11-19"] }))!;
    expect(days(futureOccurrences(s, day("2026-11-01"), day("2026-11-30")))).toEqual(["2026-11-24", "2026-11-26"]);
    expect(days(futureOccurrences(s, day("2026-11-26"), day("2026-12-03")))).toEqual(["2026-11-26", "2026-12-01", "2026-12-03"]);
    expect(futureOccurrences(s, day("2026-11-27"), day("2026-11-30"))).toEqual([]);
    const c = seriesOf(repeating("c", "FREQ=DAILY;COUNT=4", "2026-11-16", { exdates: ["2026-11-17"] }))!;
    expect(days(futureOccurrences(c, day("2026-11-16"), day("2026-12-31")))).toEqual(["2026-11-18", "2026-11-19"]);
    const u = seriesOf(repeating("u", "FREQ=DAILY;UNTIL=20261118", "2026-11-16"))!;
    expect(days(futureOccurrences(u, day("2026-11-01"), day("2026-12-31")))).toEqual(["2026-11-17", "2026-11-18"]);
  });

  it("none in completion mode (A9)", () => {
    const s = seriesOf(repeating("a", "FREQ=DAILY", "2026-11-16", { repeatMode: PbRepeatMode.COMPLETION }))!;
    expect(futureOccurrences(s, day("2026-11-16"), day("2026-12-31"))).toEqual([]);
  });
});

describe("occurrenceSchedule / occurrenceTask", () => {
  it("an all-day occurrence keeps the span", () => {
    const s = seriesOf(repeating("a", "FREQ=WEEKLY;BYDAY=MO", { kind: "allDay", start: "2026-11-16", end: "2026-11-17" }))!;
    expect(occurrenceSchedule(s, day("2026-11-30"))).toEqual({ kind: "allDay", start: "2026-11-30", end: "2026-12-01" });
  });

  it("a timed occurrence starts at the wall time in tz and lasts the duration; shown from another zone", () => {
    const s = seriesOf(repeating("ny", "FREQ=WEEKLY;BYDAY=MO", timed("2026-11-16", 22 * 60, 90, NY)))!;
    const o = occurrenceSchedule(s, day("2026-11-23")) as Extract<Schedule, { kind: "timed" }>;
    expect(o.tz).toBe(NY);
    expect(wall(o.startAt, NY)).toEqual(["2026-11-23", 22 * 60]);
    expect(wall(o.startAt, BERLIN)).toEqual(["2026-11-24", 4 * 60]);
    expect(o.endAt.epochMilliseconds - o.startAt.epochMilliseconds).toBe(90 * 60_000);
    // The current occurrence is the task's own schedule.
    expect(occurrenceSchedule(s, s.anchor)).toEqual(scheduleOf(s.task));
  });

  it("the spring-forward gap moves the start forward; the fall-back overlap takes the earlier instant (DST compatible)", () => {
    const gap = seriesOf(repeating("g", "FREQ=WEEKLY;BYDAY=SU", timed("2027-03-21", 2 * 60 + 30, 60)))!;
    const g = occurrenceSchedule(gap, day("2027-03-28")) as Extract<Schedule, { kind: "timed" }>;
    expect(wall(g.startAt, BERLIN)).toEqual(["2027-03-28", 3 * 60 + 30]);
    expect(wall(g.endAt, BERLIN)).toEqual(["2027-03-28", 4 * 60 + 30]);
    const overlap = seriesOf(repeating("o", "FREQ=WEEKLY;BYDAY=SU", timed("2026-10-18", 2 * 60 + 30, 60)))!;
    const o = occurrenceSchedule(overlap, day("2026-10-25")) as Extract<Schedule, { kind: "timed" }>;
    expect(o.startAt.toString()).toBe("2026-10-25T00:30:00Z"); // 02:30 CEST, the first of the two
    expect(o.endAt.toString()).toBe("2026-10-25T01:30:00Z"); // an hour later: 02:30 CET
  });

  it("occurrenceTask is a plain copy at that occurrence; the series is untouched", () => {
    const t = repeating("a", "FREQ=DAILY", "2026-11-16", { title: "Stand-up" });
    const o = occurrenceTask(t, day("2026-11-20"));
    expect(o).not.toBe(t);
    expect(o).toMatchObject({ id: "a", title: "Stand-up", startDate: "2026-11-20", endDate: "2026-11-20", scheduleKind: ScheduleKind.ALL_DAY });
    expect(t.startDate).toBe("2026-11-16");
    const tt = repeating("t", "FREQ=DAILY", timed("2026-11-16", 9 * 60, 30));
    const ot = occurrenceTask(tt, day("2026-11-17"));
    expect(wall(instantOf(ot.startAt!), BERLIN)).toEqual(["2026-11-17", 9 * 60]);
    expect(instantOf(tt.startAt!).equals(at("2026-11-16", 9 * 60))).toBe(true);
  });
});

describe("nextStart / seriesToday", () => {
  it("due mode: the next occurrence after the current one, skipping exdates, within COUNT", () => {
    expect(nextStart(seriesOf(repeating("a", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { exdates: ["2026-11-23"] }))!, TODAY)).toBe(day("2026-11-30"));
    expect(nextStart(seriesOf(repeating("b", "FREQ=DAILY;COUNT=1", "2026-11-16"))!, TODAY)).toBeUndefined();
  });

  it("completion mode: today plus the interval, clamped (31 Jan monthly → 28 Feb); COUNT=1 and UNTIL end it", () => {
    const m = (rrule: string) => seriesOf(repeating("c", rrule, "2027-01-31", { repeatMode: PbRepeatMode.COMPLETION }))!;
    expect(isoOfEpochDay(nextStart(m("FREQ=MONTHLY"), day("2027-01-31"))!)).toBe("2027-02-28");
    expect(isoOfEpochDay(nextStart(m("FREQ=DAILY;INTERVAL=3"), day("2027-02-10"))!)).toBe("2027-02-13");
    expect(nextStart(m("FREQ=MONTHLY;COUNT=1"), day("2027-01-31"))).toBeUndefined();
    expect(nextStart(m("FREQ=MONTHLY;UNTIL=20270227"), day("2027-01-31"))).toBeUndefined();
    expect(nextStart(m("FREQ=MONTHLY;UNTIL=20270228"), day("2027-01-31"))).toBe(day("2027-02-28"));
  });

  it("today is the device's date for an all-day series, the date in tz for a timed one", () => {
    const now = at("2026-11-17", 3 * 60).epochMilliseconds; // 03:00 Tue in Berlin = 21:00 Mon in New York
    expect(isoOfEpochDay(seriesToday(repeating("a", "FREQ=DAILY", "2026-11-16"), now, BERLIN))).toBe("2026-11-17");
    expect(isoOfEpochDay(seriesToday(repeating("t", "FREQ=DAILY", timed("2026-11-16", 9 * 60, 30, NY)), now, BERLIN))).toBe("2026-11-16");
    // A zone this runtime does not know: the device's date, no throw.
    const unknown = { ...repeating("u", "FREQ=DAILY", timed("2026-11-16", 9 * 60, 30, NY)), tz: "Nowhere/Unknown" } as Task;
    expect(isoOfEpochDay(seriesToday(unknown, now, BERLIN))).toBe("2026-11-17");
  });
});

/** A list with an earlier task, three tags (one trashed) on the series, subtasks: s1 done (child s4 done), s2 open, s3 done in the trash. */
function workspace(series: Task) {
  return fakeEngine({
    lists: [list("l1")],
    tags: [tag(G1, { name: "a" }), tag(G2, { name: "b" }), tag(G3, { name: "c", deletedAt: ts(1) })],
    taskTags: [taskTag(series.id, G1), taskTag(series.id, G2), taskTag(series.id, G3)],
    tasks: [
      task("other", { listId: "l1", sortKey: "m" }),
      series,
      task("s1", { listId: "l1", parentTaskId: series.id, status: TaskStatus.DONE, sortKey: "a" }),
      task("s2", { listId: "l1", parentTaskId: series.id, status: TaskStatus.TODO, sortKey: "b" }),
      task("s3", { listId: "l1", parentTaskId: series.id, status: TaskStatus.DONE, sortKey: "c", deletedAt: ts(1) }),
      task("s4", { listId: "l1", parentTaskId: "s1", status: TaskStatus.DONE, sortKey: "a" }),
    ],
  });
}

describe("closeOccurrence with done", () => {
  const series = () =>
    repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-11-16", { title: "Report", descriptionMd: "notes", priority: 2, sortKey: "c", exdates: ["2026-11-23"] });

  it("the current occurrence: a done copy with its tags, the series advanced (COUNT, exdates), done subtasks reopened", () => {
    const t = series();
    const e = workspace(t);
    const r = closeOccurrence(e, t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    expect(r.next).toBe(day("2026-11-30"));
    const [copy, l1, l2, adv, ...reopen] = r.mutations;
    expect(r.mutations).toHaveLength(6);
    expect(copy!.op).toBe(Op.CREATE);
    expect(copy!.id).toBe(COPY);
    expect(v(copy!)).toMatchObject({
      listId: "l1",
      parentTaskId: "",
      title: "Report",
      descriptionMd: "notes",
      priority: 2,
      status: TaskStatus.DONE,
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-11-16",
      endDate: "2026-11-16",
      rrule: "",
    });
    expect(v(copy!).sortKey > "m").toBe(true); // the end of the list (A17)
    expect(paths(copy!)).toContain("description_md");
    expect(paths(copy!)).not.toContain("parent_task_id");
    expect(paths(copy!)).not.toContain("rrule");
    expect([l1, l2].map((m) => [m!.entity, m!.op, (m!.patch.value as { taskId: string }).taskId, (m!.patch.value as { tagId: string }).tagId])).toEqual([
      [EntityKind.TASK_TAG, Op.CREATE, COPY, G1],
      [EntityKind.TASK_TAG, Op.CREATE, COPY, G2],
    ]);
    expect(adv!.op).toBe(Op.UPDATE);
    expect(adv!.id).toBe("r");
    expect(paths(adv!)).toEqual([...SCHEDULE_PATHS, "rrule", "repeat_mode", "exdates"]);
    expect(v(adv!)).toMatchObject({ startDate: "2026-11-30", endDate: "2026-11-30", rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=1", repeatMode: PbRepeatMode.DUE, exdates: [] });
    expect(reopen.map((m) => [m.id, v(m).status, paths(m)])).toEqual([
      ["s1", TaskStatus.TODO, ["status"]],
      ["s4", TaskStatus.TODO, ["status"]],
    ]);
  });

  it("a virtual occurrence: a done copy at that date and an exdate; the series stays", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { exdates: ["2026-12-14"] });
    const e = workspace(t);
    const r = closeOccurrence(e, t, { date: "2026-11-30", copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    expect(r.mutations.map((m) => [m.entity, m.op, m.id === COPY || m.id === "r" ? m.id : "link"])).toEqual([
      [EntityKind.TASK, Op.CREATE, COPY],
      [EntityKind.TASK_TAG, Op.CREATE, "link"],
      [EntityKind.TASK_TAG, Op.CREATE, "link"],
      [EntityKind.TASK, Op.UPDATE, "r"],
    ]);
    expect(v(r.mutations[0]!)).toMatchObject({ status: TaskStatus.DONE, startDate: "2026-11-30" });
    expect(paths(r.mutations[3]!)).toEqual(["exdates"]);
    expect(v(r.mutations[3]!).exdates).toEqual(["2026-11-30", "2026-12-14"]);
    expect(r.next).toBe(day("2026-12-07")); // the next occurrence after the completed one
  });

  it("the last occurrence completes the task as any task (with its open subtasks)", () => {
    const t = repeating("r", "FREQ=DAILY;COUNT=1", "2026-11-16");
    const e = workspace(t);
    const r = closeOccurrence(e, t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    expect(r.next).toBeUndefined();
    expect(r.mutations.map((m) => [m.id, v(m).status])).toEqual([
      ["r", TaskStatus.DONE],
      ["s2", TaskStatus.DONE],
    ]);
  });

  it("completion mode: the next start is today plus the interval", () => {
    const t = repeating("r", "FREQ=MONTHLY", "2027-01-20", { repeatMode: PbRepeatMode.COMPLETION });
    const e = workspace(t);
    const r = closeOccurrence(e, t, { copyId: COPY, today: day("2027-01-31"), status: TaskStatus.DONE })!;
    expect(isoOfEpochDay(r.next!)).toBe("2027-02-28");
    expect(v(r.mutations[0]!).startDate).toBe("2027-01-20"); // the copy is the occurrence as it was
    expect(v(r.mutations[3]!)).toMatchObject({ startDate: "2027-02-28", endDate: "2027-02-28" });
    expect(paths(r.mutations[3]!)).toEqual(SCHEDULE_PATHS);
  });

  it("completion mode decrements COUNT by one per completion", () => {
    const t = repeating("r", "FREQ=MONTHLY;COUNT=3", "2027-01-20", { repeatMode: PbRepeatMode.COMPLETION });
    const r = closeOccurrence(workspace(t), t, { copyId: COPY, today: day("2027-01-25"), status: TaskStatus.DONE })!;
    expect(v(r.mutations[3]!)).toMatchObject({ startDate: "2027-02-25", rrule: "FREQ=MONTHLY;COUNT=2", repeatMode: PbRepeatMode.COMPLETION });
    expect(paths(r.mutations[3]!)).toEqual([...SCHEDULE_PATHS, "rrule", "repeat_mode"]);
  });

  it("an advance writing the rule keeps it with its mode under LWW (a mode switch on another device)", () => {
    // Device B completes a due COUNT series with BY parts offline; device A meanwhile switched it to a
    // simple completion rule. B's advance arrives later: rule and mode travel together, so the merge
    // is B's due series, never a completion series with BY parts (INVALID, and B's copy kept alone).
    const b = repeating("r", "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", "2026-11-16");
    const r = closeOccurrence(workspace(b), b, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    const a = rebase(b, [setRepeat(b, { rrule: "FREQ=WEEKLY", mode: "completion", today: "2026-11-16" })!]) as Task;
    expect(a.repeatMode).toBe(PbRepeatMode.COMPLETION);
    const merged = rebase(a, [r.mutations.find((m) => m.id === "r")!]) as Task;
    expect(merged).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3", repeatMode: PbRepeatMode.DUE, startDate: "2026-11-19" });
    expect(seriesOf(merged)).toBeDefined();
  });

  it("a timed series that advances onto a spring-forward gap keeps the shifted wall time (known cost: only the current occurrence is stored)", () => {
    let t = repeating("r", "FREQ=DAILY", timed("2027-03-27", 2 * 60 + 30, 30));
    for (const [iso, minute] of [["2027-03-28", 3 * 60 + 30], ["2027-03-29", 3 * 60 + 30]] as const) {
      const r = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
      t = rebase(t, [r.mutations.find((m) => m.id === "r")!]) as Task;
      expect(wall(instantOf(t.startAt!), BERLIN)).toEqual([iso, minute]);
    }
  });

  it("a timed series advances on its own wall clock", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", timed("2026-11-16", 22 * 60, 60, NY));
    const r = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    const adv = rebase(t, [r.mutations[3]!]) as Task;
    expect(wall(instantOf(adv.startAt!), NY)).toEqual(["2026-11-23", 22 * 60]);
    expect(adv.tz).toBe(NY);
    expect(instantOf(v(r.mutations[0]!).startAt!).equals(instantOf(t.startAt!))).toBe(true);
  });

  it("null for a date that is not an occurrence, or a task that is not a series", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const e = workspace(t);
    expect(closeOccurrence(e, t, { date: "2026-11-17", copyId: COPY, today: TODAY, status: TaskStatus.DONE })).toBeNull();
    expect(closeOccurrence(e, task("x"), { copyId: COPY, today: TODAY, status: TaskStatus.DONE })).toBeNull();
  });
});

describe("occurrenceDayIn", () => {
  it("a timed occurrence's date on another clock is its start instant's date there; all-day keeps its date", () => {
    // 09:00 in Tokyo on Tuesday 17 Nov is 19:00 on Monday 16 Nov in New York.
    const s = seriesOf(repeating("t", "FREQ=WEEKLY;BYDAY=TU", timed("2026-11-17", 9 * 60, 60, "Asia/Tokyo")))!;
    expect(isoOfEpochDay(occurrenceDayIn(s, day("2026-11-17"), NY))).toBe("2026-11-16");
    expect(isoOfEpochDay(occurrenceDayIn(s, day("2026-11-24"), NY))).toBe("2026-11-23");
    expect(isoOfEpochDay(occurrenceDayIn(s, day("2026-11-24"), "Asia/Tokyo"))).toBe("2026-11-24");
    const a = seriesOf(repeating("a", "FREQ=DAILY", "2026-11-16"))!;
    expect(isoOfEpochDay(occurrenceDayIn(a, day("2026-11-18"), NY))).toBe("2026-11-18");
  });
});

describe("skipOccurrence", () => {
  it("the current occurrence: the advance alone (no copy), done subtasks reopened", () => {
    const t = repeating("r", "FREQ=DAILY", "2026-11-16", { exdates: ["2026-11-17"] });
    const r = skipOccurrence(workspace(t), t, { today: TODAY })!;
    expect(r.next).toBe(day("2026-11-18"));
    expect(r.mutations.map((m) => m.id)).toEqual(["r", "s1", "s4"]);
    expect(v(r.mutations[0]!)).toMatchObject({ startDate: "2026-11-18", exdates: [] });
  });

  it("an advance keeps the exdates after the next date (exdates not in the mask)", () => {
    const t = repeating("r", "FREQ=DAILY", "2026-11-16", { exdates: ["2026-11-20"] });
    const r = skipOccurrence(workspace(t), t, { today: TODAY })!;
    expect(r.next).toBe(day("2026-11-17"));
    expect(paths(r.mutations[0]!)).toEqual(SCHEDULE_PATHS);
    expect(rebase(t, [r.mutations[0]!])).toMatchObject({ startDate: "2026-11-17", exdates: ["2026-11-20"] });
  });

  it("a virtual occurrence: an exdate", () => {
    const t = repeating("r", "FREQ=DAILY", "2026-11-16");
    const r = skipOccurrence(workspace(t), t, { date: "2026-11-18", today: TODAY })!;
    expect(r.mutations).toHaveLength(1);
    expect(paths(r.mutations[0]!)).toEqual(["exdates"]);
    expect(v(r.mutations[0]!).exdates).toEqual(["2026-11-18"]);
    expect(r.next).toBe(day("2026-11-19"));
  });

  it("completion mode: skipping a current occurrence ahead of today steps from it, not from today (never a no-op or backward)", () => {
    // Just completed: the current occurrence is today + 3. From today it would be today + 2 (backward).
    const t = repeating("r", "FREQ=DAILY;INTERVAL=2;COUNT=5", "2026-11-19", { repeatMode: PbRepeatMode.COMPLETION });
    const r = skipOccurrence(workspace(t), t, { today: TODAY })!;
    expect(isoOfEpochDay(r.next!)).toBe("2026-11-21");
    expect(v(r.mutations[0]!)).toMatchObject({ startDate: "2026-11-21", rrule: "FREQ=DAILY;INTERVAL=2;COUNT=4" });
    // An overdue one still steps from today (A9).
    const late = repeating("r", "FREQ=DAILY;INTERVAL=2", "2026-11-10", { repeatMode: PbRepeatMode.COMPLETION });
    expect(isoOfEpochDay(skipOccurrence(workspace(late), late, { today: TODAY })!.next!)).toBe("2026-11-18");
  });

  it("null at the last occurrence, or for a stale date", () => {
    const t = repeating("r", "FREQ=DAILY;UNTIL=20261116", "2026-11-16");
    expect(skipOccurrence(workspace(t), t, { today: TODAY })).toBeNull();
    expect(skipOccurrence(workspace(t), t, { date: "2026-11-17", today: TODAY })).toBeNull();
  });
});

describe("a copy carries the series' cover (task cover A14)", () => {
  const c = cover({ photoId: "series-photo" });

  it("a completed occurrence's copy: the cover as a copy, masked", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { cover: c });
    for (const date of [undefined, "2026-11-23"]) {
      const copy = closeOccurrence(workspace(t), t, { ...(date ? { date } : {}), copyId: COPY, today: TODAY, status: TaskStatus.DONE })!.mutations[0]!;
      expect(copy.id).toBe(COPY);
      expect(paths(copy)).toContain("cover");
      expect(v(copy).cover).toEqual(c);
      expect(v(copy).cover).not.toBe(t.cover);
    }
  });

  it("a detached occurrence's copy, current or virtual", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { cover: c });
    for (const date of [undefined, "2026-11-30"]) {
      const copy = detachOccurrence(workspace(t), t, { ...(date ? { date } : {}), copyId: COPY, today: TODAY })![0]!;
      expect(paths(copy)).toContain("cover");
      expect(v(copy).cover).toEqual(c);
    }
  });

  it("a NONE cover (the list's hidden) stays NONE on the copy", () => {
    const none = cover({ source: CoverSource.NONE, ref: "", color: "", photoId: "", authorName: "", authorUsername: "", focusX: 0, focusY: 0 });
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { cover: none });
    const copy = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!.mutations[0]!;
    expect(v(copy).cover?.source).toBe(CoverSource.NONE);
  });

  it("a series without a cover leaves the copy without one (no cover path)", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const copy = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!.mutations[0]!;
    expect(paths(copy)).not.toContain("cover");
    expect(v(copy).cover).toBeUndefined();
  });
});

describe("a copy keeps the series' goal (goals spec §4.3: a repeating step's completions count)", () => {
  it("a completed or won't-do occurrence's copy and a detached one link the goal, masked", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { goalId: "goal-1" });
    for (const date of [undefined, "2026-11-23"]) {
      for (const status of [TaskStatus.DONE, TaskStatus.WONT_DO] as const) {
        const closed = closeOccurrence(workspace(t), t, { ...(date ? { date } : {}), copyId: COPY, today: TODAY, status })!.mutations[0]!;
        expect(v(closed).goalId).toBe("goal-1");
        expect(paths(closed)).toContain("goal_id");
      }
      const detached = detachOccurrence(workspace(t), t, { ...(date ? { date } : {}), copyId: COPY, today: TODAY })![0]!;
      expect(v(detached).goalId).toBe("goal-1");
      expect(paths(detached)).toContain("goal_id");
    }
  });

  it("a series without a goal leaves the copy without one (no goal_id path)", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const copy = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!.mutations[0]!;
    expect(paths(copy)).not.toContain("goal_id");
  });
});

describe("detachOccurrence", () => {
  const moved: Schedule = { kind: "allDay", start: "2026-11-19", end: "2026-11-19" };

  it("a virtual occurrence: a todo copy at the new schedule and an exdate", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { title: "Gym" });
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-23", copyId: COPY, schedule: moved, today: TODAY })!;
    expect(ms.map((m) => [m.entity, m.op])).toEqual([
      [EntityKind.TASK, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
      [EntityKind.TASK, Op.UPDATE],
    ]);
    expect(v(ms[0]!)).toMatchObject({ id: COPY, title: "Gym", status: TaskStatus.TODO, startDate: "2026-11-19", rrule: "" });
    expect(v(ms[3]!).exdates).toEqual(["2026-11-23"]);
  });

  it("passes headerSortKey to the copy, written and masked; none when absent", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-23", copyId: COPY, schedule: moved, today: TODAY, headerSortKey: "a5" })!;
    expect(v(ms[0]!).headerSortKey).toBe("a5");
    expect(ms[0]!.mask?.paths).toContain("header_sort_key");
    const plain = detachOccurrence(workspace(t), t, { date: "2026-11-23", copyId: COPY, schedule: moved, today: TODAY })!;
    expect(plain[0]!.mask?.paths).not.toContain("header_sort_key");
  });

  it("the last occurrence takes the header key in its own UPDATE", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16");
    const ms = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: moved, today: TODAY, headerSortKey: "a5" })!;
    expect(ms).toHaveLength(1);
    expect(v(ms[0]!).headerSortKey).toBe("a5");
    expect(ms[0]!.mask?.paths).toContain("header_sort_key");
  });

  it("without a schedule the copy takes the occurrence's own", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-30", copyId: COPY, today: TODAY })!;
    expect(v(ms[0]!)).toMatchObject({ startDate: "2026-11-30", endDate: "2026-11-30" });
  });

  it("the current occurrence: a todo copy and the series' advance", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const ms = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: moved, today: TODAY })!;
    expect(ms.map((m) => m.id === COPY || m.id === "r" || m.id.startsWith("s") ? m.id : "link")).toEqual([COPY, "link", "link", "r", "s1", "s4"]);
    expect(v(ms[0]!)).toMatchObject({ status: TaskStatus.TODO, startDate: "2026-11-19" });
    expect(v(ms[3]!).startDate).toBe("2026-11-23");
  });

  it("completion mode: detaching a current occurrence ahead of today advances from it, not from today", () => {
    const t = repeating("r", "FREQ=DAILY", "2026-11-20", { repeatMode: PbRepeatMode.COMPLETION });
    const ms = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: moved, today: TODAY })!;
    expect(v(ms[3]!).startDate).toBe("2026-11-21"); // from today it would be 17 Nov, before the current one
  });

  it("completion mode: completing keeps today as the base (A9), even ahead of the current occurrence", () => {
    const t = repeating("r", "FREQ=DAILY;INTERVAL=2", "2026-11-19", { repeatMode: PbRepeatMode.COMPLETION });
    expect(isoOfEpochDay(closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!.next!)).toBe("2026-11-18");
  });

  it("the last occurrence: one UPDATE moving the task with the repeat cleared", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16");
    const ms = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: moved, today: TODAY })!;
    expect(ms).toHaveLength(1);
    expect(ms[0]!.id).toBe("r");
    expect(paths(ms[0]!)).toEqual([...SCHEDULE_PATHS, ...REPEAT_PATHS]);
    expect(rebase(t, ms)).toMatchObject({ startDate: "2026-11-19", rrule: "", exdates: [], repeatMode: PbRepeatMode.DUE });
  });

  it("null for no date, a stale occurrence or a non-series", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const e = workspace(t);
    expect(detachOccurrence(e, t, { date: "2026-11-23", copyId: COPY, schedule: { kind: "none" }, today: TODAY })).toBeNull();
    expect(detachOccurrence(e, t, { date: "2026-11-24", copyId: COPY, today: TODAY })).toBeNull();
    expect(detachOccurrence(e, task("x"), { copyId: COPY, today: TODAY })).toBeNull();
  });
});

describe("a repeating subtask (ADR 0068)", () => {
  /** The parent p with the weekly subtask r (Mondays from 16 Nov) between the subtasks a and z; another top-level task late in the list. */
  const tree = (r: Task) =>
    fakeEngine({
      lists: [list("l1")],
      tasks: [
        task("p", { listId: "l1", sortKey: "a" }),
        task("late", { listId: "l1", sortKey: "x" }),
        task("a", { listId: "l1", parentTaskId: "p", sortKey: "a" }),
        r,
        task("z", { listId: "l1", parentTaskId: "p", sortKey: "c", status: TaskStatus.DONE }),
      ],
    });
  const sub = () => repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: "l1", parentTaskId: "p", sortKey: "b" });

  it("completing its current occurrence: the done copy is a sibling at the end of the parent's subtasks; the series advances under the parent", () => {
    const t = sub();
    const r = closeOccurrence(tree(t), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    const [copy, adv] = r.mutations;
    expect(r.mutations).toHaveLength(2);
    expect(v(copy!)).toMatchObject({ id: COPY, listId: "l1", parentTaskId: "p", status: TaskStatus.DONE, startDate: "2026-11-16", rrule: "" });
    expect(paths(copy!)).toContain("parent_task_id");
    expect(v(copy!).sortKey > "c").toBe(true); // after the parent's last subtask
    expect(v(copy!).sortKey < "x").toBe(true); // keyed among the siblings, not at the end of the list
    expect(adv!.id).toBe("r");
    expect(paths(adv!)).not.toContain("parent_task_id");
    expect(v(adv!).startDate).toBe("2026-11-23");
  });

  it("completing or detaching a virtual occurrence: the copy under the same parent and the exdate", () => {
    const t = sub();
    const done = closeOccurrence(tree(t), t, { date: "2026-11-23", copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    expect(v(done.mutations[0]!)).toMatchObject({ parentTaskId: "p", status: TaskStatus.DONE, startDate: "2026-11-23" });
    expect(v(done.mutations[1]!).exdates).toEqual(["2026-11-23"]);
    const moved = detachOccurrence(tree(t), t, { date: "2026-11-30", copyId: COPY, schedule: { kind: "allDay", start: "2026-12-02", end: "2026-12-02" }, today: TODAY })!;
    expect(v(moved[0]!)).toMatchObject({ parentTaskId: "p", status: TaskStatus.TODO, startDate: "2026-12-02", rrule: "" });
    expect(v(moved[1]!).exdates).toEqual(["2026-11-30"]);
  });

  it("a top-level series' copy stays top-level", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: "l1", sortKey: "m" });
    const r = closeOccurrence(tree(task("b", { listId: "l1", parentTaskId: "p", sortKey: "b" })), t, { copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
    expect(v(r.mutations[0]!).parentTaskId).toBe("");
    expect(paths(r.mutations[0]!)).not.toContain("parent_task_id");
    expect(v(r.mutations[0]!).sortKey > "x").toBe(true);
  });

  it("setRepeat sets a rule on a subtask as on any task", () => {
    const m = setRepeat(task("s", { listId: "l1", parentTaskId: "p" }), { rrule: "FREQ=DAILY", mode: "due", today: "2026-11-16" })!;
    expect(v(m)).toMatchObject({ rrule: "FREQ=DAILY", startDate: "2026-11-16", repeatMode: PbRepeatMode.DUE });
  });
});

describe("endBefore", () => {
  it("ends the rule the day before a virtual occurrence (UNTIL, COUNT dropped)", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=5", "2026-11-16");
    const m = endBefore(t, "2026-11-30")!;
    expect(paths(m)).toEqual(["rrule", "repeat_mode"]);
    expect(v(m)).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261129", repeatMode: PbRepeatMode.DUE });
    expect(days(futureOccurrences(seriesOf(rebase(t, [m]) as Task)!, TODAY, TODAY + 60))).toEqual(["2026-11-23"]);
  });

  it("a pre-M5b row (mode unspecified) is written as due, and the rule keeps its mode across a merge", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { repeatMode: PbRepeatMode.UNSPECIFIED });
    const m = endBefore(t, "2026-11-30")!;
    expect(v(m).repeatMode).toBe(PbRepeatMode.DUE);
    const a = rebase(t, [setRepeat(t, { rrule: "FREQ=DAILY", mode: "completion", today: "2026-11-16" })!]) as Task;
    expect(seriesOf(rebase(a, [m]) as Task)?.mode).toBe("due");
  });

  it("null at the current occurrence or a date that is not one", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    expect(endBefore(t, "2026-11-16")).toBeNull();
    expect(endBefore(t, "2026-11-17")).toBeNull();
  });
});

describe("setRepeat", () => {
  const TODAY_ISO = "2026-11-16";

  it("an undated task is dated today (all-day) in the same UPDATE; a backlog one becomes to-do (A8)", () => {
    const m = setRepeat(task("a", { status: TaskStatus.TODO }), { rrule: "FREQ=DAILY", mode: "due", today: TODAY_ISO })!;
    expect(paths(m)).toEqual([...SCHEDULE_PATHS, ...REPEAT_PATHS]);
    expect(v(m)).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: TODAY_ISO, endDate: TODAY_ISO, rrule: "FREQ=DAILY", repeatMode: PbRepeatMode.DUE, exdates: [] });
    const b = setRepeat(task("b", { status: TaskStatus.BACKLOG }), { rrule: "FREQ=DAILY", mode: "due", today: TODAY_ISO })!;
    expect(paths(b)).toEqual([...SCHEDULE_PATHS, "status", ...REPEAT_PATHS]);
    expect(v(b).status).toBe(TaskStatus.TODO);
  });

  it("snaps the start to the first rule date on or after it, keeping time of day and duration (A7)", () => {
    const tue = task("a", { status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-17", endDate: "2026-11-18" });
    const m = setRepeat(tue, { rrule: "FREQ=WEEKLY;BYDAY=MO,WE", mode: "due", today: TODAY_ISO })!;
    expect(v(m)).toMatchObject({ startDate: "2026-11-18", endDate: "2026-11-19" });
    const tt = task("t", { status: TaskStatus.TODO, ...scheduleFields(timed("2026-11-17", 9 * 60 + 15, 45)) });
    const after = rebase(tt, [setRepeat(tt, { rrule: "FREQ=WEEKLY;BYDAY=MO,WE", mode: "due", today: TODAY_ISO })!]) as Task;
    expect(wall(instantOf(after.startAt!), BERLIN)).toEqual(["2026-11-18", 9 * 60 + 15]);
    expect(Number(after.endAt!.seconds - after.startAt!.seconds)).toBe(45 * 60);
    // On a rule date already: no schedule change.
    const mon = task("m", { status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(paths(setRepeat(mon, { rrule: "FREQ=WEEKLY;BYDAY=MO,WE", mode: "due", today: TODAY_ISO })!)).toEqual(REPEAT_PATHS);
  });

  it("a new rule clears exdates; a mode change alone is a change", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { exdates: ["2026-11-23"] });
    const m = setRepeat(t, { rrule: "FREQ=DAILY", mode: "due", today: TODAY_ISO })!;
    expect(v(m).exdates).toEqual([]);
    const d = repeating("d", "FREQ=DAILY", "2026-11-16");
    expect(v(setRepeat(d, { rrule: "FREQ=DAILY", mode: "completion", today: TODAY_ISO })!).repeatMode).toBe(PbRepeatMode.COMPLETION);
  });

  it("clearing writes the three fields cleared; nothing to clear is null", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { exdates: ["2026-11-23"] });
    const m = setRepeat(t, { rrule: "", mode: "due", today: TODAY_ISO })!;
    expect(paths(m)).toEqual(REPEAT_PATHS);
    expect(rebase(t, [m])).toMatchObject({ rrule: "", exdates: [], repeatMode: PbRepeatMode.DUE, startDate: "2026-11-16" });
    expect(setRepeat(task("p"), { rrule: "", mode: "due", today: TODAY_ISO })).toBeNull();
  });

  it("null when unchanged, invalid, completion with BY parts, or no rule date from the start", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    expect(setRepeat(t, { rrule: "FREQ=WEEKLY;BYDAY=MO", mode: "due", today: TODAY_ISO })).toBeNull();
    expect(setRepeat(t, { rrule: "FREQ=DAILY;INTERVAL=1", mode: "due", today: TODAY_ISO })).toBeNull();
    expect(setRepeat(t, { rrule: "FREQ=WEEKLY;BYDAY=MO", mode: "completion", today: TODAY_ISO })).toBeNull();
    expect(setRepeat(t, { rrule: "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261116", mode: "due", today: TODAY_ISO })).toBeNull();
  });
});

describe("repeatPresets", () => {
  it("builds every preset from the start, with every BY part written; none only when it repeats", () => {
    const t = task("a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18", endDate: "2026-11-18" });
    expect(repeatPresets(t, "2026-11-16")).toEqual([
      { preset: "daily", rrule: "FREQ=DAILY" },
      { preset: "weekly", rrule: "FREQ=WEEKLY;BYDAY=WE" },
      { preset: "weekdays", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
      { preset: "monthly", rrule: "FREQ=MONTHLY;BYMONTHDAY=18" },
      { preset: "yearly", rrule: "FREQ=YEARLY;BYMONTHDAY=18;BYMONTH=11" },
    ]);
    const undated = repeatPresets(task("u"), "2026-11-16");
    expect(undated.find((p) => p.preset === "weekly")!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
    const r = repeatPresets(repeating("r", "FREQ=DAILY", timed("2026-11-16", 22 * 60, 60, NY)), "2026-11-20");
    expect(r.find((p) => p.preset === "monthly")!.rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=16"); // the tz date
    expect(r.at(-1)).toEqual({ preset: "none", rrule: "" });
  });
});

describe("closeOccurrence: won't do (Won't do 2026-11-22)", () => {
  const W = TaskStatus.WONT_DO;

  it("the current occurrence: a won't-do copy with its schedule and the series' tags, no reminders, plus the advance", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", timed("2026-11-16", 10 * 60, 30), { title: "Report", reminders: reminders("b15") });
    const r = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: W })!;
    expect(r.next).toBe(day("2026-11-23"));
    const [copy, l1, l2, adv] = r.mutations;
    expect(copy!.op).toBe(Op.CREATE);
    expect(v(copy!)).toMatchObject({ id: COPY, title: "Report", status: W, scheduleKind: ScheduleKind.TIMED, tz: BERLIN, rrule: "" });
    expect(instantOf(v(copy!).startAt!).equals(instantOf(t.startAt!))).toBe(true);
    expect(paths(copy!)).not.toContain("reminders");
    expect(v(copy!).reminders).toEqual([]);
    expect([l1, l2].map((m) => [m!.entity, (m!.patch.value as { tagId: string }).tagId])).toEqual([
      [EntityKind.TASK_TAG, G1],
      [EntityKind.TASK_TAG, G2],
    ]);
    expect(adv!.id).toBe("r");
    expect(paths(adv!)).toEqual(SCHEDULE_PATHS);
    expect(wall(instantOf(v(adv!).startAt!), BERLIN)).toEqual(["2026-11-23", 10 * 60]);
  });

  it("a virtual occurrence: the won't-do copy at that date and its exdate", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16");
    const r = closeOccurrence(workspace(t), t, { date: "2026-11-30", copyId: COPY, today: TODAY, status: W })!;
    expect(r.mutations.map((m) => [m.entity, m.op])).toEqual([
      [EntityKind.TASK, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
      [EntityKind.TASK, Op.UPDATE],
    ]);
    expect(v(r.mutations[0]!)).toMatchObject({ status: W, startDate: "2026-11-30", endDate: "2026-11-30" });
    expect(v(r.mutations[3]!).exdates).toEqual(["2026-11-30"]);
    expect(r.next).toBe(day("2026-12-07"));
  });

  it("the last occurrence: the task's own closeTree with won't do, next undefined", () => {
    const t = repeating("r", "FREQ=DAILY;COUNT=1", "2026-11-16");
    const r = closeOccurrence(workspace(t), t, { copyId: COPY, today: TODAY, status: W })!;
    expect(r.next).toBeUndefined();
    expect(r.mutations.map((m) => [m.id, v(m).status])).toEqual([
      ["r", W],
      ["s2", W],
    ]);
  });

  it("the advance reopens a won't-do subtask as it reopens a done one (Review Focus 3)", () => {
    const t = repeating("r", "FREQ=DAILY", "2026-11-16");
    const e = fakeEngine({
      lists: [list("l1")],
      tasks: [
        t,
        task("d", { listId: "l1", parentTaskId: "r", status: TaskStatus.DONE, sortKey: "a" }),
        task("w", { listId: "l1", parentTaskId: "r", status: W, sortKey: "b" }),
        task("ww", { listId: "l1", parentTaskId: "d", status: W, sortKey: "a" }),
        task("n", { listId: "l1", parentTaskId: "r", status: TaskStatus.NOTE, sortKey: "c" }),
      ],
    });
    for (const status of [TaskStatus.DONE, W] as const) {
      const r = closeOccurrence(e, t, { copyId: COPY, today: TODAY, status })!;
      expect(r.mutations.filter((m) => m.id !== COPY && m.id !== "r").map((m) => [m.id, v(m).status, paths(m)])).toEqual([
        ["d", TaskStatus.TODO, ["status"]],
        ["ww", TaskStatus.TODO, ["status"]],
        ["w", TaskStatus.TODO, ["status"]],
      ]);
    }
  });
});

describe("reminders on copies and repeats (M5c A3, A9, R19)", () => {
  const D: ReminderDefaults = { timed: [reminder("b30")], allDay: [reminder("d1m540")] };
  const header: Schedule = { kind: "allDay", start: "2026-11-24", end: "2026-11-24" };

  it("a detached virtual occurrence keeps the series' reminders; the done copy of a completion has none", () => {
    const t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { reminders: reminders("d0m540") });
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-23", copyId: COPY, schedule: { kind: "allDay", start: "2026-11-25", end: "2026-11-25" }, today: TODAY, defaults: D })!;
    expect(paths(ms[0]!)).toContain("reminders");
    expect(remindersOf(v(ms[0]!).reminders)).toEqual([reminder("d0m540")]);
    const tt = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30), { reminders: reminders("b15") });
    const kept = detachOccurrence(workspace(tt), tt, { date: "2026-11-18", copyId: COPY, today: TODAY })!;
    expect(remindersOf(v(kept[0]!).reminders)).toEqual([reminder("b15")]);
    for (const date of [undefined, "2026-11-18"]) {
      const done = closeOccurrence(workspace(tt), tt, { date, copyId: COPY, today: TODAY, status: TaskStatus.DONE })!;
      expect(v(done.mutations[0]!).status).toBe(TaskStatus.DONE);
      expect(paths(done.mutations[0]!)).not.toContain("reminders");
      expect(v(done.mutations[0]!).reminders).toEqual([]);
    }
  });

  it("Review Focus 4: a timed occurrence detached into the header gets the all-day default (or the basic one), the series an exdate", () => {
    const t = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30), { reminders: reminders("b15") });
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-24", copyId: COPY, schedule: header, today: TODAY, defaults: D })!;
    expect(v(ms[0]!)).toMatchObject({ id: COPY, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-24" });
    expect(remindersOf(v(ms[0]!).reminders)).toEqual([reminder("d1m540")]);
    const series = ms.at(-1)!;
    expect(series.id).toBe("t");
    expect(paths(series)).toEqual(["exdates"]);
    expect(v(series).exdates).toEqual(["2026-11-24"]);
    const basic = detachOccurrence(workspace(t), t, { date: "2026-11-24", copyId: COPY, schedule: header, today: TODAY })!;
    expect(remindersOf(v(basic[0]!).reminders)).toEqual([reminder("d0m540")]);
    // The current occurrence: the copy converts, the series advances with its own reminders untouched.
    const cur = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: header, today: TODAY, defaults: D })!;
    expect(remindersOf(v(cur[0]!).reminders)).toEqual([reminder("d1m540")]);
    expect(cur.filter((m) => m.id === "t").flatMap(paths)).not.toContain("reminders");
  });

  it("a series without reminders detaches into a copy without any, whatever the kind", () => {
    const t = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30));
    const ms = detachOccurrence(workspace(t), t, { date: "2026-11-24", copyId: COPY, schedule: header, today: TODAY, defaults: D })!;
    expect(paths(ms[0]!)).not.toContain("reminders");
  });

  it("the last occurrence detached into the header converts the task's own reminders", () => {
    const t = repeating("t", "FREQ=DAILY;COUNT=1", timed("2026-11-16", 10 * 60, 30), { reminders: reminders("b15") });
    const ms = detachOccurrence(workspace(t), t, { copyId: COPY, schedule: header, today: TODAY, defaults: D })!;
    expect(ms).toHaveLength(1);
    expect(paths(ms[0]!)).toEqual([...SCHEDULE_PATHS, ...REPEAT_PATHS, "reminders"]);
    expect(remindersOf(v(ms[0]!).reminders)).toEqual([reminder("d1m540")]);
  });

  it("setRepeat dating an undated task applies the defaults (R19); a dated one keeps its reminders", () => {
    const m = setRepeat(task("a", { status: TaskStatus.TODO }), { rrule: "FREQ=DAILY", mode: "due", today: "2026-11-16", defaults: D })!;
    expect(paths(m)).toEqual([...SCHEDULE_PATHS, "reminders", ...REPEAT_PATHS]);
    expect(remindersOf(v(m).reminders)).toEqual([reminder("d1m540")]);
    expect(paths(setRepeat(task("a", { status: TaskStatus.TODO }), { rrule: "FREQ=DAILY", mode: "due", today: "2026-11-16" })!)).not.toContain("reminders");
    const tue = task("b", { status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-17", endDate: "2026-11-17" });
    expect(paths(setRepeat(tue, { rrule: "FREQ=WEEKLY;BYDAY=MO", mode: "due", today: "2026-11-16", defaults: D })!)).not.toContain("reminders");
  });
});
