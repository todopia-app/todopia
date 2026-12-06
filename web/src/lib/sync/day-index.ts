import { ScheduleKind, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso } from "../core/time";

/** The one key of a schedule longer than `MAX_BUCKET_DAYS`; every range query reads it too. */
export const LONG_BUCKET = "long";
/** The longest schedule (in days) that is bucketed day by day. */
export const MAX_BUCKET_DAYS = 62;

const NONE: readonly string[] = [];
const SECONDS_PER_DAY = 86_400;

function range(first: number, last: number): readonly string[] {
  if (last - first + 1 > MAX_BUCKET_DAYS) return [LONG_BUCKET];
  const keys: string[] = [];
  for (let d = first; d <= last; d++) keys.push(String(d));
  return keys;
}

/** The schedule fields a task and an external event (ADR 0045) share. */
export type Scheduled = Pick<Task, "scheduleKind" | "startDate" | "endDate" | "startAt" | "endAt">;

/**
 * The `day` index keys of a task (or of an external event): the UTC epoch days its schedule covers, as strings, so the index
 * needs no time zone (spec §4). Plain arithmetic, never Temporal (R3).
 * - all-day: `start_date … end_date` inclusive, the floating dates read as UTC;
 * - timed: the UTC days from `start_at` to `end_at - 1 µs` (an end exactly at 00:00Z does not
 *   reach that day);
 * - none, or a schedule that cannot be read: no keys;
 * - more than `MAX_BUCKET_DAYS` days: the single key `LONG_BUCKET`.
 * An end before the start (or a missing end) counts as the start day.
 */
export function dayBuckets(t: Scheduled): readonly string[] {
  if (t.scheduleKind === ScheduleKind.ALL_DAY) {
    const first = epochDayOfIso(t.startDate);
    if (first === undefined) return NONE;
    const end = t.endDate === "" ? undefined : epochDayOfIso(t.endDate);
    return range(first, end === undefined ? first : Math.max(first, end));
  }
  if (t.scheduleKind === ScheduleKind.TIMED && t.startAt !== undefined) {
    const first = Math.floor(Number(t.startAt.seconds) / SECONDS_PER_DAY);
    let last = first;
    if (t.endAt !== undefined) {
      // end - 1 µs: a whole-second end steps back into the previous second.
      const sec = Number(t.endAt.seconds) - (t.endAt.nanos >= 1000 ? 0 : 1);
      last = Math.max(first, Math.floor(sec / SECONDS_PER_DAY));
    }
    return range(first, last);
  }
  return NONE;
}
