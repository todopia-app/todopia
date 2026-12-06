import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ReminderSchema, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { reminder, reminders, settings, task, ts } from "../../../test/sync-fixtures";
import {
  basicReminder,
  canonical,
  convertReminders,
  MAX_REMINDERS,
  NO_DEFAULTS,
  presets,
  reminderCode,
  reminderDefaults,
  reminderLabel,
  remindersFor,
  remindersOf,
  sameReminders,
  toPb,
  type Reminder,
  type ReminderDefaults,
} from "./reminders";

const r = reminder;
const codes = (list: readonly Reminder[] | null | undefined) => list?.map(reminderCode);
const undated = (over: Parameters<typeof task>[1] = {}) => task("t", { scheduleKind: ScheduleKind.NONE, ...over });
const allDay = (over: Parameters<typeof task>[1] = {}) =>
  task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16", ...over });
const timed = (over: Parameters<typeof task>[1] = {}) =>
  task("t", { scheduleKind: ScheduleKind.TIMED, startAt: ts(1_800_000_000_000), endAt: ts(1_800_003_600_000), tz: "Europe/Berlin", ...over });
const defaults = (timedCodes: string[], allDayCodes: string[]): ReminderDefaults => ({ timed: timedCodes.map(r), allDay: allDayCodes.map(r) });

describe("reminderLabel (R22)", () => {
  it("timed: At start, else the non-zero day / h / min parts and `before`", () => {
    expect(["b0", "b5", "b60", "b90", "b1440", "b3060"].map((c) => reminderLabel(r(c), false))).toEqual([
      "At start",
      "5 min before",
      "1 h before",
      "1 h 30 min before",
      "1 day before",
      "2 days 3 h before",
    ]);
    expect(reminderLabel(r("b1501"), true)).toBe("1 day 1 h 1 min before");
  });

  it("all-day: the day offset (weeks for 7, 14, 21, 28) and the time in the user's clock", () => {
    const list = ["d0m540", "d1m540", "d2m540", "d7m540", "d14m1020"];
    expect(list.map((c) => reminderLabel(r(c), false))).toEqual([
      "On the day · 09:00",
      "The day before · 09:00",
      "2 days before · 09:00",
      "1 week before · 09:00",
      "2 weeks before · 17:00",
    ]);
    expect(list.map((c) => reminderLabel(r(c), true))).toEqual([
      "On the day · 9:00 AM",
      "The day before · 9:00 AM",
      "2 days before · 9:00 AM",
      "1 week before · 9:00 AM",
      "2 weeks before · 5:00 PM",
    ]);
    expect(reminderLabel(r("d28m0"), false)).toBe("4 weeks before · 00:00");
    expect(reminderLabel(r("d8m0"), false)).toBe("8 days before · 00:00");
  });
});

describe("codes, presets, basic reminders", () => {
  it("codes are b<before_min> / d<days_before>m<minute>", () => {
    expect(reminderCode({ kind: "timed", beforeMin: 15 })).toBe("b15");
    expect(reminderCode({ kind: "allDay", daysBefore: 1, minute: 540 })).toBe("d1m540");
  });

  it("presets per kind (spec §4.1)", () => {
    expect(presets("timed").map((p) => reminderLabel(p, false))).toEqual([
      "At start",
      "5 min before",
      "10 min before",
      "15 min before",
      "30 min before",
      "1 h before",
      "2 h before",
      "1 day before",
    ]);
    expect(codes(presets("allDay"))).toEqual(["d0m540", "d1m540", "d2m540", "d7m540"]);
  });

  it("the basic reminders and the empty defaults", () => {
    expect(basicReminder("timed")).toEqual({ kind: "timed", beforeMin: 0 });
    expect(basicReminder("allDay")).toEqual({ kind: "allDay", daysBefore: 0, minute: 540 });
    expect(NO_DEFAULTS).toEqual({ timed: [], allDay: [] });
    expect(MAX_REMINDERS).toBe(5);
  });
});

describe("canonical (A1)", () => {
  it("sorts by the earliest fire first", () => {
    expect(codes(canonical(["b0", "b60", "b15"].map(r)))).toEqual(["b60", "b15", "b0"]);
    expect(codes(canonical(["d0m540", "d1m600", "d1m540", "d7m0"].map(r)))).toEqual(["d7m0", "d1m540", "d1m600", "d0m540"]);
    expect(canonical([])).toEqual([]);
  });

  it("refuses 6 reminders, duplicates, mixed kinds and out-of-bounds values", () => {
    expect(canonical(["b0", "b5", "b10", "b15", "b30"].map(r))).toHaveLength(5);
    expect(canonical(["b0", "b5", "b10", "b15", "b30", "b60"].map(r))).toBeNull();
    expect(canonical(["b15", "b15"].map(r))).toBeNull();
    expect(canonical(["b15", "d0m540"].map(r))).toBeNull();
    expect(canonical([r("b40320")])).not.toBeNull();
    expect(canonical([r("b40321")])).toBeNull();
    expect(canonical([r("d28m1439")])).not.toBeNull();
    expect(canonical([r("d29m540")])).toBeNull();
    expect(canonical([r("d0m1440")])).toBeNull();
    expect(canonical([{ kind: "timed", beforeMin: -1 }])).toBeNull();
    expect(canonical([{ kind: "timed", beforeMin: 1.5 }])).toBeNull();
    expect(canonical([{ kind: "allDay", daysBefore: 0, minute: Number.NaN }])).toBeNull();
  });

  it("sameReminders compares by code, in order", () => {
    expect(sameReminders([r("b15")], [r("b15")])).toBe(true);
    expect(sameReminders([r("b15"), r("b0")], [r("b0"), r("b15")])).toBe(false);
    expect(sameReminders([], [r("b0")])).toBe(false);
  });
});

describe("remindersOf / toPb", () => {
  it("round-trips both kinds", () => {
    const list = ["d1m540", "d0m600"].map(r);
    expect(remindersOf(toPb(list))).toEqual(list);
    const pb = toPb([r("b15")]);
    expect(pb[0]!.kind).toEqual({ case: "beforeMin", value: 15 });
    expect(remindersOf(pb)).toEqual([r("b15")]);
  });

  it("skips an arm-less entry", () => {
    expect(remindersOf([create(ReminderSchema), ...reminders("b5")])).toEqual([r("b5")]);
  });
});

describe("reminderDefaults", () => {
  it("is empty while the settings row is absent or there is no user", () => {
    expect(reminderDefaults(fakeEngine(), "u1")).toEqual(NO_DEFAULTS);
    expect(reminderDefaults(fakeEngine({ settings: [settings("s1", "u1", { defaultRemindersTimed: reminders("b15") })] }), undefined)).toEqual(NO_DEFAULTS);
  });

  it("reads both lists of the user's row", () => {
    const e = fakeEngine({ settings: [settings("s1", "u1", { defaultRemindersTimed: reminders("b15"), defaultRemindersAllDay: reminders("d1m540") })] });
    expect(reminderDefaults(e, "u1")).toEqual(defaults(["b15"], ["d1m540"]));
  });

  it("drops a list that is not valid for its kind", () => {
    const e = fakeEngine({ settings: [settings("s1", "u1", { defaultRemindersTimed: reminders("d1m540"), defaultRemindersAllDay: reminders("d1m540", "d1m540") })] });
    expect(reminderDefaults(e, "u1")).toEqual(NO_DEFAULTS);
  });
});

describe("convertReminders (R18, A2)", () => {
  const d = defaults(["b15"], ["d1m540"]);

  it("[] stays []; a list of the kind is itself", () => {
    expect(convertReminders([], "allDay", d)).toEqual([]);
    expect(codes(convertReminders([r("b30"), r("b0")], "timed", d))).toEqual(["b30", "b0"]);
  });

  it("another kind becomes the kind's default, or the basic reminder when it is empty", () => {
    expect(codes(convertReminders([r("b30")], "allDay", d))).toEqual(["d1m540"]);
    expect(codes(convertReminders([r("d0m540")], "timed", d))).toEqual(["b15"]);
    expect(codes(convertReminders([r("b30")], "allDay", NO_DEFAULTS))).toEqual(["d0m540"]);
    expect(codes(convertReminders([r("d0m540")], "timed", NO_DEFAULTS))).toEqual(["b0"]);
  });
});

describe("remindersFor (A2, A3, O2)", () => {
  const d = defaults(["b15"], ["d1m540"]);

  it("a first date of a task with none: the kind's default, nothing when it is empty", () => {
    expect(codes(remindersFor(undated(), { kind: "timed" }, d))).toEqual(["b15"]);
    expect(codes(remindersFor(undated(), { kind: "allDay" }, d))).toEqual(["d1m540"]);
    expect(remindersFor(undated(), { kind: "timed" }, NO_DEFAULTS)).toBeUndefined();
  });

  it("a move within a kind leaves them alone, with or without reminders", () => {
    expect(remindersFor(timed({ reminders: reminders("b15") }), { kind: "timed" }, d)).toBeUndefined();
    expect(remindersFor(timed(), { kind: "timed" }, d)).toBeUndefined();
    expect(remindersFor(allDay({ reminders: reminders("d0m540") }), { kind: "allDay" }, d)).toBeUndefined();
  });

  it("a kind change of a task with reminders: the new kind's default, else the basic one", () => {
    expect(codes(remindersFor(timed({ reminders: reminders("b15") }), { kind: "allDay" }, d))).toEqual(["d1m540"]);
    expect(codes(remindersFor(timed({ reminders: reminders("b15") }), { kind: "allDay" }, NO_DEFAULTS))).toEqual(["d0m540"]);
    expect(codes(remindersFor(allDay({ reminders: reminders("d1m540") }), { kind: "timed" }, NO_DEFAULTS))).toEqual(["b0"]);
  });

  it("a kind change of a task with none writes nothing (no defaults on a move, A3)", () => {
    expect(remindersFor(timed(), { kind: "allDay" }, d)).toBeUndefined();
    expect(remindersFor(allDay(), { kind: "timed" }, d)).toBeUndefined();
  });

  it("no date: [] when the task has reminders, nothing otherwise", () => {
    expect(remindersFor(timed({ reminders: reminders("b15") }), { kind: "none" }, d)).toEqual([]);
    expect(remindersFor(timed(), { kind: "none" }, d)).toBeUndefined();
    expect(remindersFor(undated(), { kind: "none" }, d)).toBeUndefined();
  });
});
