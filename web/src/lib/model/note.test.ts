import { describe, expect, it } from "vitest";
import { ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, parseIsoDate } from "../core/time";
import { reminders, repeating, task, ts } from "../../../test/sync-fixtures";
import { noteFields } from "./note";
import { REPEAT_PATHS, SCHEDULE_PATHS } from "./schedule";

describe("noteFields (notes spec §4)", () => {
  it("a timed repeating task with reminders, a priority and a header key: every path of the invariant, each field cleared", () => {
    const startAt = atWallTime(parseIsoDate("2026-11-20"), 600, "Europe/Berlin");
    const t = repeating("a", "FREQ=DAILY", { kind: "timed", startAt, endAt: startAt.add({ minutes: 30 }), tz: "Europe/Berlin" }, {
      exdates: ["2026-11-21"],
      reminders: reminders("b15"),
      priority: 2,
      headerSortKey: "h",
    });
    const { fields, mask } = noteFields(t);
    expect([...mask].sort()).toEqual(
      ["status", ...SCHEDULE_PATHS, ...REPEAT_PATHS, "reminders", "priority", "header_sort_key"].sort(),
    );
    expect(mask).not.toContain("completed_at");
    expect(fields).toMatchObject({
      status: TaskStatus.NOTE,
      scheduleKind: ScheduleKind.NONE,
      startDate: "",
      endDate: "",
      tz: "",
      rrule: "",
      exdates: [],
      reminders: [],
      priority: 0,
      headerSortKey: "",
    });
    expect(fields.startAt).toBeUndefined();
    expect(fields.endAt).toBeUndefined();
    expect("completedAt" in fields).toBe(false);
  });

  it("an all-day task: the schedule paths as setSchedule clears them", () => {
    const { fields, mask } = noteFields(task("a", { status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-20", endDate: "2026-11-20" }));
    expect(mask).toEqual(["status", ...SCHEDULE_PATHS]);
    expect(fields).toMatchObject({ status: TaskStatus.NOTE, scheduleKind: ScheduleKind.NONE, startDate: "", endDate: "" });
  });

  it("an undated priority-0 task (a done one too): status only", () => {
    expect(noteFields(task("a", { status: TaskStatus.TODO })).mask).toEqual(["status"]);
    expect(noteFields(task("a", { status: TaskStatus.DONE, completedAt: ts(1) }))).toEqual({ fields: { status: TaskStatus.NOTE }, mask: ["status"] });
  });
});
