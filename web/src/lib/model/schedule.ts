import { RepeatMode, ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import {
  atWallTime,
  dateOfEpochDay,
  epochDayOf,
  formatDay,
  formatTime,
  instantOf,
  isoDate,
  localDay,
  minuteOfDay,
  parseIsoDate,
  timestampOf,
  type Instant,
  type PlainDate,
} from "../core/time";
import { NO_DEFAULTS, remindersFor, toPb, type ReminderDefaults } from "./reminders";
import { updateTask, type TaskInit } from "./task-update";

// Schedules (M3a spec §5.2): the value a task's six schedule fields make, its pure panel
// transitions and the one UPDATE that writes it. Every transition of a timed schedule works in
// the wall time of the device zone (`ScheduleCtx.zone`, the zone the task is shown in) and
// writes that zone as `tz`; a schedule merely read is never rewritten. The limits mirror
// `server/internal/planner/task` (`maxAllDayDays`, `maxTimedMinutes`), so the server never sees
// a span this client built that it refuses.

/** `start` / `end` are inclusive ISO dates; a timed schedule is two instants and the zone it was set in. */
export type Schedule =
  | { kind: "none" }
  | { kind: "allDay"; start: string; end: string }
  | { kind: "timed"; startAt: Instant; endAt: Instant; tz: string };

export type Timed = Extract<Schedule, { kind: "timed" }>;

/** What the transitions need besides the schedule: the device zone and clock, and the preferences they use. */
export interface ScheduleCtx {
  zone: string;
  now: Instant;
  /** `Preferences.defaultDurationMin`. */
  defaultDurationMin: number;
  /** ISO weekday, 1 Monday … 7 Sunday (`Preferences.weekStart`). */
  weekStart: number;
}

/** The context of a transition: the device zone and clock plus the two preferences it uses (one place for the panel and `task.schedulePreset`). */
export function scheduleCtx(prefs: Pick<ScheduleCtx, "defaultDurationMin" | "weekStart">, now: Instant, zone: string): ScheduleCtx {
  return { zone, now, defaultDurationMin: prefs.defaultDurationMin, weekStart: prefs.weekStart };
}

export const MS_PER_MINUTE = 60_000;
const MAX_ALL_DAY_DAYS = 366;
const MAX_TIMED_MS = 14 * 24 * 60 * MS_PER_MINUTE;
export const END_OF_DAY = 1440;

export function scheduleOf(t: Task): Schedule {
  if (t.scheduleKind === ScheduleKind.ALL_DAY) return { kind: "allDay", start: t.startDate, end: t.endDate };
  if (t.scheduleKind === ScheduleKind.TIMED && t.startAt && t.endAt) {
    return { kind: "timed", startAt: instantOf(t.startAt), endAt: instantOf(t.endAt), tz: t.tz };
  }
  return { kind: "none" };
}

/** Equal in every stored field, the zone included. */
export function sameSchedule(a: Schedule, b: Schedule): boolean {
  if (a.kind === "allDay") return b.kind === "allDay" && a.start === b.start && a.end === b.end;
  if (a.kind === "timed") return b.kind === "timed" && a.tz === b.tz && a.startAt.equals(b.startAt) && a.endAt.equals(b.endAt);
  return b.kind === "none";
}

/** Whether the planner accepts it: all-day `end ≥ start` ≤ 366 days apart, timed `end > start` ≤ 14 days, with a zone. */
export function validSchedule(s: Schedule): boolean {
  if (s.kind === "none") return true;
  if (s.kind === "allDay") {
    try {
      const span = epochDayOf(parseIsoDate(s.end)) - epochDayOf(parseIsoDate(s.start));
      return span >= 0 && span <= MAX_ALL_DAY_DAYS;
    } catch {
      return false;
    }
  }
  const span = s.endAt.epochMilliseconds - s.startAt.epochMilliseconds;
  return span > 0 && span <= MAX_TIMED_MS && s.tz !== "";
}

/** The proto paths of the six schedule fields: `schedule_kind` and the five it owns. */
export const SCHEDULE_PATHS = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"];

/**
 * The proto paths of the three repeat fields (M5b, ADR 0017; `model/repeat` re-exports it). Here, not in
 * `repeat.ts`, because "no schedule ⇒ no repeat" (A5) is written by `setSchedule` and `intoBacklog`, which
 * `model/repeat` itself builds on (`no-circular`).
 */
export const REPEAT_PATHS = ["rrule", "repeat_mode", "exdates"];

/** The three repeat fields cleared, as `planner.Normalize` leaves an unscheduled task (A5): masked by `REPEAT_PATHS`. */
export const NO_REPEAT: TaskInit = { rrule: "", repeatMode: RepeatMode.DUE, exdates: Object.freeze([]) as unknown as string[] };

/** The six schedule fields of `s` (the other kind's cleared), written under `SCHEDULE_PATHS` by `setSchedule` and `createTask`. */
export function scheduleFields(s: Schedule): TaskInit {
  return {
    scheduleKind: s.kind === "allDay" ? ScheduleKind.ALL_DAY : s.kind === "timed" ? ScheduleKind.TIMED : ScheduleKind.NONE,
    startDate: s.kind === "allDay" ? s.start : "",
    endDate: s.kind === "allDay" ? s.end : "",
    startAt: s.kind === "timed" ? timestampOf(s.startAt) : undefined,
    endAt: s.kind === "timed" ? timestampOf(s.endAt) : undefined,
    tz: s.kind === "timed" ? s.tz : "",
  };
}

/**
 * One UPDATE masking `schedule_kind` and the five schedule fields (the other kind's cleared);
 * a backlog task given a date also becomes todo (mirrors `planner.Normalize`), and a repeating
 * task losing its date loses its repeat in the same UPDATE (A5: written explicitly, so undo
 * restores it). A new date of a series moves its start and keeps the rule (A37). The reminders
 * follow `remindersFor` with the user's defaults `d` (M5c A2, A3, O2: masked only when it writes
 * them). Nothing when unchanged. The caller checks `validSchedule`.
 */
export function setSchedule(t: Task, s: Schedule, d: ReminderDefaults = NO_DEFAULTS): Mutation | null {
  if (sameSchedule(scheduleOf(t), s)) return null;
  const fields: TaskInit = scheduleFields(s);
  const paths = [...SCHEDULE_PATHS];
  if (t.status === TaskStatus.BACKLOG && s.kind !== "none") {
    fields.status = TaskStatus.TODO;
    paths.push("status");
  }
  if (s.kind === "none" && t.rrule !== "") {
    Object.assign(fields, NO_REPEAT);
    paths.push(...REPEAT_PATHS);
  }
  const reminders = remindersFor(t, s, d);
  if (reminders !== undefined) {
    fields.reminders = toPb(reminders);
    paths.push("reminders");
  }
  return updateTask(t, fields, paths);
}

const addDays = (d: PlainDate, n: number): PlainDate => dateOfEpochDay(epochDayOf(d) + n);
export const today = (c: ScheduleCtx): PlainDate => localDay(c.now, c.zone);
export const allDayOn = (a: PlainDate, b: PlainDate): Schedule => ({ kind: "allDay", start: isoDate(a), end: isoDate(b) });

/** A timed schedule on a zone's wall clock: the days and minutes of day its two ends show there. */
export function wallOf(s: Timed, zone: string) {
  const { startAt, endAt } = s;
  // An end at midnight closes the day before (minute 1440), it does not start the next one.
  const endDay = localDay(endAt.subtract({ milliseconds: 1 }), zone);
  return {
    startDay: localDay(startAt, zone),
    startMinute: minuteOfDay(startAt, zone),
    endDay,
    endMinute: endDay.equals(localDay(endAt, zone)) ? minuteOfDay(endAt, zone) : END_OF_DAY,
    durationMs: endAt.epochMilliseconds - startAt.epochMilliseconds,
  };
}

/** The inclusive days a schedule covers on the wall clock of `zone`; `null` for no date. */
export function daysOf(s: Schedule, zone: string): { from: PlainDate; to: PlainDate } | null {
  if (s.kind === "none") return null;
  if (s.kind === "allDay") return { from: parseIsoDate(s.start), to: parseIsoDate(s.end) };
  const w = wallOf(s, zone);
  return { from: w.startDay, to: w.endDay };
}

/**
 * The schedule chip's text on the wall clock of `zone`: `No date`, `Mon 16 Nov`, `16\u201318 Nov` (a range;
 * both months when it crosses one) and, for a timed schedule, its times: after the day
 * on one day (`Mon 16 Nov \u00b7 10:00\u201311:00`), each after its own day across days
 * (`Mon 16 Nov 10:00 \u2013 Wed 18 Nov 11:00`).
 */
export function scheduleLabel(s: Schedule, zone: string, hour12: boolean, today?: PlainDate): string {
  const span = daysOf(s, zone);
  if (span === null) return "No date";
  const { from, to } = span;
  // With `today` a single day near it is named: `Yesterday`, `Today`, `Tomorrow` (a range of dates keeps its dates).
  const near = (d: PlainDate) => (today === undefined ? -2 : epochDayOf(d) - epochDayOf(today));
  const dayName = (d: PlainDate) => ["Yesterday", "Today", "Tomorrow"][near(d) + 1] ?? formatDay(d, "chip");
  const days = from.equals(to)
    ? dayName(from)
    : from.year === to.year && from.month === to.month
      ? `${from.day}\u2013${formatDay(to, "date")}`
      : `${formatDay(from, "date")}\u2013${formatDay(to, "date")}`;
  if (s.kind !== "timed") return days;
  const w = wallOf(s, zone);
  const start = formatTime(w.startMinute, hour12);
  const end = formatTime(w.endMinute, hour12);
  // Across days each end names its own day: `Mon 16 Nov 10:00 \u2013 Wed 18 Nov 11:00`.
  if (!from.equals(to)) return `${dayName(from)} ${start} \u2013 ${dayName(to)} ${end}`;
  return `${days} \u00b7 ${start}\u2013${end}`;
}

export function timedAt(day: PlainDate, minute: number, durationMs: number, zone: string): Timed {
  const startAt = atWallTime(day, minute, zone);
  return { kind: "timed", startAt, endAt: startAt.add({ milliseconds: durationMs }), tz: zone };
}

/** Picking a day: a timed schedule keeps its time of day and duration, anything else becomes that all-day date. */
export function pickDay(s: Schedule, day: PlainDate, c: ScheduleCtx): Schedule {
  if (s.kind !== "timed") return allDayOn(day, day);
  const w = wallOf(s, c.zone);
  return timedAt(day, w.startMinute, w.durationMs, c.zone);
}

/** Today, Tomorrow, Next week (the next week start after today) keep a timed schedule's time of day; Clear removes the date. */
export function preset(p: "today" | "tomorrow" | "nextWeek" | "clear", s: Schedule, c: ScheduleCtx): Schedule {
  if (p === "clear") return { kind: "none" };
  const now = today(c);
  const days = p === "today" ? 0 : p === "tomorrow" ? 1 : ((c.weekStart - now.dayOfWeek + 7) % 7 || 7);
  return pickDay(s, addDays(now, days), c);
}

/** The 15-minute grid of the calendar: the step of a keyboard time move and of a gesture's snap (`calendar-gesture`'s `SNAP_MIN`). */
export const GRID_MIN = 15;

/**
 * The schedule moved by keyboard steps on the wall clock of `zone` (M4c A16): `days` moves a timed
 * or all-day schedule by whole days (a timed one keeps its wall times, DST-safe); `minutes` (its
 * sign gives the direction) moves a timed schedule's start to the next quarter-hour line that way,
 * the end moving by the same time (the duration kept). A timed schedule inside one local day stays
 * inside it. `null` when nothing moves, or the move is not allowed: no date, minutes on an
 * all-day schedule, or a move off the day. The caller checks `validSchedule` and `sameSchedule`.
 */
export function shiftSchedule(s: Schedule, by: { minutes?: number; days?: number }, zone: string): Schedule | null {
  const days = by.days ?? 0;
  const minutes = by.minutes ?? 0;
  if (s.kind === "none" || (days === 0 && minutes === 0)) return null;
  if (s.kind === "allDay") {
    if (minutes !== 0) return null;
    return allDayOn(addDays(parseIsoDate(s.start), days), addDays(parseIsoDate(s.end), days));
  }
  const w = wallOf(s, zone);
  let delta = 0;
  if (minutes !== 0) {
    delta = (minutes > 0 ? (Math.floor(w.startMinute / GRID_MIN) + 1) * GRID_MIN : (Math.ceil(w.startMinute / GRID_MIN) - 1) * GRID_MIN) - w.startMinute;
  }
  // The wall minute may leave the day (a move across midnight): the date plus the minutes carries over.
  const wallStart = addDays(w.startDay, days).toPlainDateTime().add({ minutes: w.startMinute + delta });
  let startAt = wallStart.toZonedDateTime(zone, { disambiguation: "compatible" }).toInstant();
  if (minutes !== 0 && days === 0) {
    // A repeated wall time (the clocks going back) has two instants: take the nearest one in the direction of the step.
    const ahead = (i: Instant) => (minutes > 0 ? i.epochMilliseconds > s.startAt.epochMilliseconds : i.epochMilliseconds < s.startAt.epochMilliseconds);
    const near = (["earlier", "later"] as const)
      .map((disambiguation) => wallStart.toZonedDateTime(zone, { disambiguation }).toInstant())
      .filter(ahead)
      .sort((a, b) => Math.sign(minutes) * (a.epochMilliseconds - b.epochMilliseconds));
    startAt = near[0] ?? startAt;
  }
  // A day move keeps the wall time of the end (an end at midnight stays the end of its day); a minute move keeps the duration.
  const endAt = minutes === 0 ? atWallTime(addDays(w.endDay, days), w.endMinute, zone) : startAt.add({ milliseconds: w.durationMs });
  const next: Timed = { kind: "timed", startAt, endAt, tz: zone };
  if (w.startDay.equals(w.endDay)) {
    // Inside one local day the schedule may not leave it; one that already crosses midnight moves freely.
    const r = wallOf(next, zone);
    const day = addDays(w.startDay, days);
    if (!r.startDay.equals(day) || !r.endDay.equals(day)) return null;
  }
  return next;
}

/**
 * The schedule moved by exactly `days` whole days and `minutes` on the wall clock of `zone` (a group
 * drag or a rigid offset of several items, multi-selection D6): no snap to the grid, unlike `shiftSchedule`;
 * a timed one keeps its wall times across a DST change, both ends moved by the same days and minutes
 * (an end at midnight, minute 1440, carries over to the next day's midnight); an all-day one moves by
 * `days` only; `null` for no date. Writes `zone` as `tz`. The caller checks `validSchedule`.
 */
export function offsetSchedule(s: Schedule, by: { days: number; minutes: number }, zone: string): Schedule | null {
  if (s.kind === "none") return null;
  if (s.kind === "allDay") return allDayOn(addDays(parseIsoDate(s.start), by.days), addDays(parseIsoDate(s.end), by.days));
  const w = wallOf(s, zone);
  const wall = (day: PlainDate, minute: number) =>
    addDays(day, by.days).toPlainDateTime().add({ minutes: minute + by.minutes }).toZonedDateTime(zone, { disambiguation: "compatible" }).toInstant();
  return { kind: "timed", startAt: wall(w.startDay, w.startMinute), endAt: wall(w.endDay, w.endMinute), tz: zone };
}

/** A timed schedule on `day` at `minute` (0-1439) for `durationMin` in `zone` (the keyboard draft's slot, M4c A20); the end may be 24:00. */
export function slotSchedule(day: PlainDate, minute: number, durationMin: number, zone: string): Schedule {
  return timedAt(day, minute, durationMin * MS_PER_MINUTE, zone);
}
