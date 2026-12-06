import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { dayBuckets, LONG_BUCKET, MAX_BUCKET_DAYS } from "./day-index";
import { task, ts } from "../../../test/sync-fixtures";

const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
const at = (iso: string) => ts(Date.parse(iso));

describe("dayBuckets", () => {
  it("an all-day task gets one key per day, start and end inclusive", () => {
    const t = task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-18" });
    const d = day("2026-11-16");
    expect(dayBuckets(t)).toEqual([String(d), String(d + 1), String(d + 2)]);
  });

  it("a one-day all-day task has one key", () => {
    const t = task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(dayBuckets(t)).toEqual([String(day("2026-11-16"))]);
  });

  it("a timed task across UTC midnight gets two keys", () => {
    const t = task("t", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: at("2026-11-16T23:00:00Z"),
      endAt: at("2026-11-17T01:00:00Z"),
      tz: "Europe/Berlin",
    });
    expect(dayBuckets(t)).toEqual([String(day("2026-11-16")), String(day("2026-11-17"))]);
  });

  it("a timed task ending exactly at 00:00Z does not reach the next day", () => {
    const t = task("t", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: at("2026-11-16T22:00:00Z"),
      endAt: at("2026-11-17T00:00:00Z"),
    });
    expect(dayBuckets(t)).toEqual([String(day("2026-11-16"))]);
  });

  it("a timed task ending one microsecond past 00:00Z reaches the next day", () => {
    const t = task("t", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: at("2026-11-16T22:00:00Z"),
      endAt: create(TimestampSchema, { seconds: BigInt(Date.parse("2026-11-17T00:00:00Z") / 1000), nanos: 1000 }),
    });
    expect(dayBuckets(t)).toHaveLength(2);
  });

  it("a timed task before 1970 floors to the earlier day", () => {
    const t = task("t", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: at("1969-12-31T10:00:00Z"),
      endAt: at("1969-12-31T11:00:00Z"),
    });
    expect(dayBuckets(t)).toEqual(["-1"]);
  });

  it("a zero-length timed task still sits on its day", () => {
    const t = task("t", { scheduleKind: ScheduleKind.TIMED, startAt: at("2026-11-16T10:00:00Z"), endAt: at("2026-11-16T10:00:00Z") });
    expect(dayBuckets(t)).toEqual([String(day("2026-11-16"))]);
  });

  it("62 days are bucketed, 63 days collapse to the single key long", () => {
    const d = day("2026-01-01");
    const span = (n: number) =>
      task("t", {
        scheduleKind: ScheduleKind.ALL_DAY,
        startDate: "2026-01-01",
        endDate: new Date((d + n - 1) * 86_400_000).toISOString().slice(0, 10),
      });
    expect(dayBuckets(span(MAX_BUCKET_DAYS))).toHaveLength(MAX_BUCKET_DAYS);
    expect(dayBuckets(span(MAX_BUCKET_DAYS + 1))).toEqual([LONG_BUCKET]);
  });

  it("a timed task spanning more than 62 days is long", () => {
    const t = task("t", {
      scheduleKind: ScheduleKind.TIMED,
      startAt: at("2026-01-01T00:00:00Z"),
      endAt: at("2026-04-01T00:00:00Z"),
    });
    expect(dayBuckets(t)).toEqual([LONG_BUCKET]);
  });

  it("an unscheduled task has no keys", () => {
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.NONE }))).toEqual([]);
    expect(dayBuckets(task("t"))).toEqual([]);
  });

  it("a schedule that is not readable has no keys", () => {
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "" }))).toEqual([]);
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "nope" }))).toEqual([]);
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.TIMED }))).toEqual([]);
  });

  it("an all-day task without an end date, or ending before it starts, sits on its start day", () => {
    const one = [String(day("2026-11-16"))];
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16" }))).toEqual(one);
    expect(dayBuckets(task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-10" }))).toEqual(one);
  });

  it("impossible dates are unreadable; leap days and month ends are real", () => {
    const one = (startDate: string) => dayBuckets(task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate, endDate: startDate }));
    for (const bad of ["2026-02-31", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00", "2026-01-32"]) {
      expect(one(bad), bad).toEqual([]);
    }
    expect(one("2024-02-29")).toEqual([String(day("2024-02-29"))]);
    expect(one("2026-04-30")).toEqual([String(day("2026-04-30"))]);
    // An impossible end date is read as missing: the task sits on its start day.
    const t = task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-02-27", endDate: "2026-02-31" });
    expect(dayBuckets(t)).toEqual([String(day("2026-02-27"))]);
  });

  it("years below 100 are not mapped to the 1900s", () => {
    const t = task("t", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "0050-03-01", endDate: "0050-03-02" });
    const expected = Date.parse("0050-03-01T00:00:00Z") / 86_400_000;
    expect(dayBuckets(t)).toEqual([String(expected), String(expected + 1)]);
    expect(expected).toBeLessThan(-700_000);
  });
});
