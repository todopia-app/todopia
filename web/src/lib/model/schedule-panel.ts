import { atWallTime, epochDayOf, minuteOfDay, parseIsoDate, type PlainDate } from "../core/time";
import { allDayOn, END_OF_DAY, MS_PER_MINUTE, pickDay, timedAt, today, wallOf, type Schedule, type ScheduleCtx } from "./schedule";

// The date panel's transitions (M3a spec §5.2) that only the task editor's lazy chunk uses: a range, the
// All day switch, a start and an end. Kept out of `schedule.ts` so the shell, which has the rest, does not
// carry them (M5 covers R1). Same rules as there: wall time of `ScheduleCtx.zone`, the caller checks `validSchedule`.

const DEFAULT_START_MINUTE = 9 * 60;
const LAST_HOUR_MINUTE = 23 * 60;

/** An all-day or empty schedule as the single day it stands for (empty: today), for the transitions that need one. */
function firstDay(s: Schedule, c: ScheduleCtx): PlainDate {
  return s.kind === "allDay" ? parseIsoDate(s.start) : today(c);
}

/**
 * Picking a range (either order): all-day dates, or a timed schedule from the first day at its
 * start time to the last day at its end time (one task that crosses midnight). A single day is
 * `pickDay`. The result may break the limits: the caller checks `validSchedule`.
 */
export function pickRange(s: Schedule, from: PlainDate, to: PlainDate, c: ScheduleCtx): Schedule {
  const [first, last] = epochDayOf(from) <= epochDayOf(to) ? [from, to] : [to, from];
  if (epochDayOf(first) === epochDayOf(last)) return pickDay(s, first, c);
  if (s.kind !== "timed") return allDayOn(first, last);
  const w = wallOf(s, c.zone);
  return { kind: "timed", startAt: atWallTime(first, w.startMinute, c.zone), endAt: atWallTime(last, w.endMinute, c.zone), tz: c.zone };
}

/**
 * The All day switch. On: a timed schedule becomes the local dates it covers. Off: an all-day
 * schedule becomes its first day at the next round hour after now when that day is today (not
 * past 23:00, so it stays on the day), else at 09:00, for the default duration. With no date the
 * day is today.
 */
export function setAllDay(s: Schedule, on: boolean, c: ScheduleCtx): Schedule {
  if (on) {
    if (s.kind === "allDay") return s;
    if (s.kind === "none") return allDayOn(today(c), today(c));
    const w = wallOf(s, c.zone);
    return allDayOn(w.startDay, w.endDay);
  }
  if (s.kind === "timed") return s;
  const day = firstDay(s, c);
  const nextHour = (Math.floor(minuteOfDay(c.now, c.zone) / 60) + 1) * 60;
  const minute = day.equals(today(c)) ? Math.min(nextHour, LAST_HOUR_MINUTE) : DEFAULT_START_MINUTE;
  return timedAt(day, minute, c.defaultDurationMin * MS_PER_MINUTE, c.zone);
}

/** A new start minute of day (0-1439); the duration is kept. A non-timed schedule or an invalid minute returns `s` as it is. */
export function setStart(s: Schedule, minute: number, c: ScheduleCtx): Schedule {
  if (s.kind !== "timed" || !Number.isInteger(minute) || minute < 0 || minute >= END_OF_DAY) return s;
  const w = wallOf(s, c.zone);
  return timedAt(w.startDay, minute, w.durationMs, c.zone);
}

/**
 * A new end minute of day (0-1440, 1440 = the end of the day) on the end's own day. `null` when
 * that is not after the start (the field shows the error). Anything but a timed schedule is
 * returned as it is.
 */
export function setEnd(s: Schedule, minute: number, c: ScheduleCtx): Schedule | null {
  if (s.kind !== "timed") return s;
  if (!Number.isInteger(minute) || minute < 0 || minute > END_OF_DAY) return null;
  const endAt = atWallTime(wallOf(s, c.zone).endDay, minute, c.zone);
  return endAt.epochMilliseconds > s.startAt.epochMilliseconds ? { kind: "timed", startAt: s.startAt, endAt, tz: c.zone } : null;
}
