import { ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { NO_REPEAT, REPEAT_PATHS, scheduleFields, SCHEDULE_PATHS } from "./schedule";
import type { TaskInit } from "./task-update";

// The notes invariant's builder (notes spec §4), a module of its own so that it reaches the app only through
// the lazy `convert` chunk (`commands/convert-step.ts`, its only importer; `scripts/check-entry.mjs`).

/**
 * The notes invariant (spec §4) as one UPDATE's fields and mask paths: `status` NOTE, and every field a
 * note cannot have cleared — the schedule as `setSchedule` clears it (`scheduleFields` of none under
 * `SCHEDULE_PATHS`), the repeat (`NO_REPEAT` under `REPEAT_PATHS`), the reminders, the priority and the
 * header key — each only when it differs from `t`, so undo restores exactly what the conversion took.
 * `completed_at` is server-written: never masked (the server clears it for a note).
 */
export function noteFields(t: Task): { fields: TaskInit; mask: string[] } {
  const fields: TaskInit = { status: TaskStatus.NOTE };
  const mask = ["status"];
  if (t.scheduleKind === ScheduleKind.ALL_DAY || t.scheduleKind === ScheduleKind.TIMED) {
    Object.assign(fields, scheduleFields({ kind: "none" }));
    mask.push(...SCHEDULE_PATHS);
  }
  if (t.rrule !== "" || t.exdates.length > 0) {
    Object.assign(fields, NO_REPEAT);
    mask.push(...REPEAT_PATHS);
  }
  if (t.reminders.length > 0) {
    fields.reminders = [];
    mask.push("reminders");
  }
  if (t.priority !== 0) {
    fields.priority = 0;
    mask.push("priority");
  }
  if (t.headerSortKey !== "") {
    fields.headerSortKey = "";
    mask.push("header_sort_key");
  }
  return { fields, mask };
}
