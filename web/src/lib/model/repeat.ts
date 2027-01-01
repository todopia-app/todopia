import { clone } from "@bufbuild/protobuf";
import { RepeatMode as PbRepeatMode, ScheduleKind, TaskSchema, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, civilOfEpochDay, dateOfEpochDay, epochDayOfIso, isoOfEpochDay, wallClock, weekdayOfEpochDay } from "../core/time";
import type { SyncEngine } from "../sync";
import { addInterval, formatRule, isSimple, matches, nextDate, parseRule, type Rule, type Weekday } from "./recurrence";
import { convertReminders, NO_DEFAULTS, remindersFor, remindersOf, toPb, type ReminderDefaults } from "./reminders";
import { NO_REPEAT, REPEAT_PATHS, scheduleFields, scheduleOf, SCHEDULE_PATHS, type Schedule } from "./schedule";
import { closeTree } from "./subtasks";
import { liveTagsOf } from "./tag";
import { createTask, endSortKey, isClosed, setDone, type ClosedStatus, type Priority } from "./task";
import { addTag } from "./task-tag";
import { updateTask, type TaskInit } from "./task-update";

// Repeating series (M5b spec §4.2, ADR 0017): the task is the series, its schedule the current
// occurrence; later occurrences are computed (`model/recurrence` over epoch days on the series'
// wall clock: the floating dates of an all-day series, `tz` for a timed one, invariant 10). Every
// step (complete, skip, detach, end, set) is ordinary mutations of the series and its copies, which
// the command runner makes one undo step. An occurrence is named by its date, `YYYY-MM-DD`.

export { REPEAT_PATHS } from "./schedule";

export type RepeatMode = "due" | "completion";
export type RepeatPreset = "daily" | "weekly" | "weekdays" | "monthly" | "yearly" | "none";

export interface Series {
  task: Task;
  rule: Rule;
  mode: RepeatMode;
  /** The current occurrence's date (epoch day on the series' wall clock: the floating start date, or the local start date in `tz`). */
  anchor: number;
  /** Whole days the occurrence spans after its first (all-day `end − start`; timed: its last wall day − its first in `tz`). */
  spanDays: number;
  /** Timed only: the wall start minute in `tz`, the duration (ms) and the zone. */
  timed?: { startMinute: number; durationMs: number; tz: string };
  exdates: ReadonlySet<number>;
  /** The last allowed occurrence date from COUNT (A2) or UNTIL (A3); undefined = no end. */
  last: number | undefined;
}

type Shape = Pick<Series, "anchor" | "spanDays" | "timed">;
type Repo = Pick<SyncEngine, "tasks" | "tasksIn" | "childrenOf" | "tagsOf" | "tags">;

/** Where a schedule sits on its own wall clock; undefined for no date or one that cannot be read. */
function shapeOf(s: Schedule): Shape | undefined {
  if (s.kind === "allDay") {
    const a = epochDayOfIso(s.start);
    const b = epochDayOfIso(s.end);
    return a === undefined || b === undefined || b < a ? undefined : { anchor: a, spanDays: b - a };
  }
  if (s.kind !== "timed" || s.tz === "") return undefined;
  const start = s.startAt.epochMilliseconds;
  const end = s.endAt.epochMilliseconds;
  if (end <= start) return undefined;
  try {
    const w = wallClock(start, s.tz);
    // An end at midnight closes the day before, it does not start the next one.
    const endDay = wallClock(end - 1, s.tz).day;
    return { anchor: w.day, spanDays: endDay - w.day, timed: { startMinute: w.minute, durationMs: end - start, tz: s.tz } };
  } catch {
    return undefined; // a zone this runtime does not know
  }
}

/** The schedule of the occurrence on `day`: the anchor's shifted by whole days, or its wall start minute in `tz` that day plus the duration. */
function scheduleAt(s: Shape, day: number): Schedule {
  if (s.timed === undefined) return { kind: "allDay", start: isoOfEpochDay(day), end: isoOfEpochDay(day + s.spanDays) };
  const startAt = atWallTime(dateOfEpochDay(day), s.timed.startMinute, s.timed.tz);
  return { kind: "timed", startAt, endAt: startAt.add({ milliseconds: s.timed.durationMs }), tz: s.timed.tz };
}

const modeOf = (t: Task): RepeatMode => (t.repeatMode === PbRepeatMode.COMPLETION ? "completion" : "due");

function lastOf(rule: Rule, mode: RepeatMode, anchor: number): number | undefined {
  let last = rule.until === undefined ? undefined : epochDayOfIso(rule.until)!;
  if (rule.count !== undefined) {
    let d = anchor;
    if (mode === "due") {
      // The current occurrence plus COUNT − 1 rule dates after it, exdated ones counting (A2).
      for (let i = 1; i < rule.count; i++) {
        const n = nextDate(rule, anchor, d);
        if (n === undefined) break;
        d = n;
      }
    }
    // Completion mode: a COUNT above 1 ends the series at some completion (`nextStart`), only COUNT=1 here.
    if (mode === "due" || rule.count === 1) last = Math.min(last ?? Infinity, d);
  }
  return last;
}

const memo = new WeakMap<Task, { sig: string; s: Series | undefined }>();

/**
 * A live, not closed (done or won't do), scheduled task with a valid rule as a series (a subtask too, ADR 0068); undefined otherwise.
 * Memoized per task object and its repeat-relevant fields: the signature is read on every call, so a
 * reader tracks those fields and a stale memo is never served (A29).
 */
export function seriesOf(t: Task): Series | undefined {
  if (t.rrule === "") return undefined;
  const sig = [
    t.rrule,
    t.repeatMode,
    t.exdates.join(","),
    t.scheduleKind,
    t.startDate,
    t.endDate,
    t.startAt?.seconds,
    t.startAt?.nanos,
    t.endAt?.seconds,
    t.endAt?.nanos,
    t.tz,
    t.status,
    t.deletedAt?.seconds,
  ].join("|");
  const hit = memo.get(t);
  if (hit?.sig === sig) return hit.s;
  const s = build(t);
  memo.set(t, { sig, s });
  return s;
}

function build(t: Task): Series | undefined {
  if (t.deletedAt !== undefined || isClosed(t)) return undefined;
  const rule = parseRule(t.rrule);
  const mode = modeOf(t);
  if (rule === null || (mode === "completion" && !isSimple(rule))) return undefined;
  const shape = shapeOf(scheduleOf(t));
  if (shape === undefined) return undefined;
  const exdates = new Set<number>();
  for (const x of t.exdates) {
    const d = epochDayOfIso(x);
    if (d !== undefined) exdates.add(d);
  }
  return { task: t, rule, mode, ...shape, exdates, last: lastOf(rule, mode, shape.anchor) };
}

/** The current occurrence's date, `YYYY-MM-DD`; undefined for a non-series. */
export function currentOccurrence(t: Task): string | undefined {
  const s = seriesOf(t);
  return s === undefined ? undefined : isoOfEpochDay(s.anchor);
}

const withinLast = (s: Series, d: number) => s.last === undefined || d <= s.last;

/** Whether `date` names an occurrence of `t` now: its current one, or (due mode) a rule date after it, not an exdate, within `last`. */
export function isOccurrence(t: Task, date: string): boolean {
  const s = seriesOf(t);
  const d = epochDayOfIso(date);
  if (s === undefined || d === undefined) return false;
  if (d === s.anchor) return true;
  return s.mode === "due" && d > s.anchor && withinLast(s, d) && !s.exdates.has(d) && matches(s.rule, s.anchor, d);
}

/** Due mode: the occurrence dates (epoch days) in `from..to` after the anchor, minus exdates, up to `last`; completion mode: none (A9). */
export function futureOccurrences(s: Series, from: number, to: number): number[] {
  const out: number[] = [];
  if (s.mode === "completion") return out;
  const end = s.last === undefined ? to : Math.min(to, s.last);
  for (let d = nextDate(s.rule, s.anchor, Math.max(s.anchor, from - 1)); d !== undefined && d <= end; d = nextDate(s.rule, s.anchor, d)) {
    if (!s.exdates.has(d)) out.push(d);
  }
  return out;
}

/**
 * The schedule of the occurrence on `day`: the anchor's shifted by whole days (all-day), or the wall
 * start minute in `tz` on that day plus the duration (timed; DST `compatible`). The current
 * occurrence is the task's own schedule.
 */
export function occurrenceSchedule(s: Series, day: number): Schedule {
  return day === s.anchor ? scheduleOf(s.task) : scheduleAt(s, day);
}

/**
 * The date (epoch day) the occurrence on `day` is drawn on in `zone` (the device's): an all-day
 * occurrence's own floating date; a timed one's start instant's local date there — a 09:00 Tokyo
 * occurrence on a Tuesday is Monday evening in New York. For the notices and the editor's line.
 */
export function occurrenceDayIn(s: Series, day: number, zone: string): number {
  const o = occurrenceSchedule(s, day);
  return o.kind === "timed" ? wallClock(o.startAt.epochMilliseconds, zone).day : day;
}

/** The task as it would look at that occurrence (a plain copy with the occurrence's schedule), for gestures' `propose` and the copies; `t` itself when it is not a series. */
export function occurrenceTask(t: Task, day: number): Task {
  const s = seriesOf(t);
  if (s === undefined) return t;
  return Object.assign(clone(TaskSchema, t), scheduleFields(occurrenceSchedule(s, day)));
}

/** The first occurrence after `after` (not an exdate, within `last`) and how many rule dates that passes, exdated ones counting (A2). */
function nextOccurrence(s: Series, after: number): { day: number; passed: number } | undefined {
  let passed = 0;
  for (let d = nextDate(s.rule, s.anchor, after); d !== undefined && withinLast(s, d); d = nextDate(s.rule, s.anchor, d)) {
    passed++;
    if (!s.exdates.has(d)) return { day: d, passed };
  }
  return undefined;
}

/**
 * The series' next start after completing / skipping the current occurrence on `today`: due mode
 * the next occurrence after the current one; completion mode `today` plus the interval (A9) —
 * undefined when the series ends (COUNT=1, past UNTIL).
 */
export function nextStart(s: Series, today: number): number | undefined {
  if (s.mode === "due") return nextOccurrence(s, s.anchor)?.day;
  if (s.rule.count === 1) return undefined;
  const d = addInterval(s.rule, today);
  return s.rule.until !== undefined && d > epochDayOfIso(s.rule.until)! ? undefined : d;
}

/** "Today" for a series (A9, C1): the device's date for an all-day series, the date in `tz` for a timed one (epoch day). */
export function seriesToday(t: Task, nowMs: number, deviceZone: string): number {
  if (t.scheduleKind === ScheduleKind.TIMED && t.tz !== "") {
    try {
      return wallClock(nowMs, t.tz).day;
    } catch {
      // a zone this runtime does not know: such a task is no series (`seriesOf`), the device's date will do
    }
  }
  return wallClock(nowMs, deviceZone).day;
}

/**
 * One `setDone(…, false)` per closed (done or won't do) live descendant, parents first; a trashed subtree
 * is skipped (A16: the occurrence's checklist starts again, a won't-do item with it, Won't do 2026-11-22).
 */
function reopenClosed(e: Pick<SyncEngine, "childrenOf">, t: Task): Mutation[] {
  const out: Mutation[] = [];
  const seen = new Set([t.id]);
  const walk = (id: string) => {
    for (const c of e.childrenOf(id)) {
      if (c.deletedAt || seen.has(c.id)) continue;
      seen.add(c.id);
      if (isClosed(c)) out.push(setDone(c, false));
      walk(c.id);
    }
  };
  walk(t.id);
  return out;
}

/**
 * A rule written without the other two repeat fields carries the series' own mode (`RULE_PATHS`), so
 * field-level LWW keeps the rule with its mode across devices: a switch to a simple completion rule
 * elsewhere never merges into a completion series with BY parts (INVALID, spec §7.3).
 */
const RULE_PATHS = ["rrule", "repeat_mode"];
const ruleFields = (s: Series, rule: Rule): TaskInit => ({ rrule: formatRule(rule), repeatMode: s.mode === "completion" ? PbRepeatMode.COMPLETION : PbRepeatMode.DUE });

/**
 * The advance of the current occurrence (spec §4.2): one UPDATE of the series moving it to the next
 * occurrence (`SCHEDULE_PATHS`), with `rrule` (and its mode) when COUNT is decremented by the rule dates passed and
 * `exdates` when some on or before the next one are dropped (A4), then the closed subtasks' reopens.
 * Undefined when the series ends.
 */
function advance(e: Repo, t: Task, s: Series, today: number): { mutations: Mutation[]; next: number } | undefined {
  let next: number | undefined;
  let passed = 1;
  if (s.mode === "due") {
    const n = nextOccurrence(s, s.anchor);
    next = n?.day;
    passed = n?.passed ?? 0;
  } else next = nextStart(s, today);
  if (next === undefined) return undefined;
  const fields = scheduleFields(scheduleAt(s, next));
  const paths = [...SCHEDULE_PATHS];
  if (s.rule.count !== undefined) {
    Object.assign(fields, ruleFields(s, { ...s.rule, count: s.rule.count - passed }));
    paths.push(...RULE_PATHS);
  }
  const kept = t.exdates.filter((x) => (epochDayOfIso(x) ?? -Infinity) > next);
  if (kept.length !== t.exdates.length) {
    fields.exdates = kept;
    paths.push("exdates");
  }
  return { mutations: [updateTask(t, fields, paths), ...reopenClosed(e, t)], next };
}

/**
 * A copy of the occurrence (A14, A16): a new task beside the series — at the end of its list, or for a
 * repeating subtask at the end of its parent's subtasks (ADR 0068) — with its fields (cover included,
 * task cover A14; its goal, so a repeating step's completions count, goals spec §4.3) and live tags, no subtasks, no rule. `detached` (the user's defaults) makes a todo copy that
 * keeps the series' reminders, converted when `schedule` is of the other kind (M5c A9, A2); `null`
 * a closed copy with the status `closed` (done, or won't do: Won't do 2026-11-22), which has none (a
 * closed task never fires, O2). `headerSortKey`: the copy's header key (ADR 0021).
 */
function copyOf(
  e: Repo,
  t: Task,
  id: string,
  schedule: Schedule,
  detached: ReminderDefaults | null,
  headerSortKey = "",
  closed: ClosedStatus = TaskStatus.DONE,
  goalId = t.goalId,
): Mutation[] {
  const done = detached === null;
  const reminders = done || schedule.kind === "none" ? undefined : convertReminders(remindersOf(t.reminders), schedule.kind, detached);
  const parent = t.parentTaskId;
  const create = createTask({
    id,
    listId: t.listId,
    ...(parent === "" ? {} : { parentTaskId: parent }),
    title: t.title,
    descriptionMd: t.descriptionMd,
    priority: t.priority as Priority,
    cover: t.cover,
    sortKey: endSortKey(parent === "" ? e.tasksIn(t.listId) : e.childrenOf(parent)),
    schedule,
    headerSortKey,
    goalId,
    ...(done ? { status: closed } : {}),
    ...(reminders === undefined ? {} : { reminders }),
  });
  return [create, ...liveTagsOf(e, t.id).map((g) => addTag(id, g.id))];
}

/** The occurrence's date inserted into `exdates` (sorted ISO dates sort by day). */
const exdate = (t: Task, day: number): Mutation => updateTask(t, { exdates: [...t.exdates, isoOfEpochDay(day)].sort() }, ["exdates"]);

/**
 * The base day of a skip or detach of the current occurrence (completion mode; due mode ignores it):
 * today, or the current occurrence when it lies ahead (a series just completed), so the series never
 * stays put nor moves backward. Completing keeps today (A9).
 */
const notBefore = (s: Series, today: number): number => Math.max(today, s.anchor);

/** The series and the occurrence's day: `date`, or the current occurrence when omitted; undefined when either is not one. */
function resolve(t: Task, date: string | undefined): { s: Series; day: number } | undefined {
  const s = seriesOf(t);
  if (s === undefined) return undefined;
  if (date === undefined) return { s, day: s.anchor };
  return isOccurrence(t, date) ? { s, day: epochDayOfIso(date)! } : undefined;
}

/**
 * A16: close the occurrence `date` (the current one when omitted) as `status` (done, or won't do: Won't
 * do 2026-11-22); `copyId` is the client-made id of the closed copy; `today` the closing day (A9). The
 * current one: the copy, the series' advance and its closed subtasks reopened, or at the last occurrence
 * the task's own closing (`closeTree`); a virtual one: the copy and its exdate. `next` is the series'
 * next occurrence (after a virtual one: the first occurrence after it). Null when `date` is not an occurrence.
 */
export function closeOccurrence(
  e: Repo,
  t: Task,
  o: { date?: string; copyId: string; today: number; status: ClosedStatus; /** The goal counts its steps (ADR 0100): a completed occurrence is none of them. */ uncounted?: boolean },
): { mutations: Mutation[]; next: number | undefined } | null {
  const r = resolve(t, o.date);
  if (r === undefined) return null;
  const { s, day } = r;
  const goal = o.uncounted ? "" : t.goalId;
  if (day !== s.anchor) return { mutations: [...copyOf(e, t, o.copyId, scheduleAt(s, day), null, "", o.status, goal), exdate(t, day)], next: nextOccurrence(s, day)?.day };
  const a = advance(e, t, s, o.today);
  if (a === undefined) return { mutations: closeTree(e, t, o.status), next: undefined };
  return { mutations: [...copyOf(e, t, o.copyId, scheduleOf(t), null, "", o.status, goal), ...a.mutations], next: a.next };
}

/**
 * A19 / A18 "Only this": skip the occurrence (an exdate, or the advance of the current one); `next`
 * as `closeOccurrence`. Null at the last occurrence (the current one with no next) or when `date`
 * is not one.
 */
export function skipOccurrence(e: Repo, t: Task, o: { date?: string; today: number }): { mutations: Mutation[]; next: number | undefined } | null {
  const r = resolve(t, o.date);
  if (r === undefined) return null;
  const { s, day } = r;
  if (day !== s.anchor) return { mutations: [exdate(t, day)], next: nextOccurrence(s, day)?.day };
  return advance(e, t, s, notBefore(s, o.today)) ?? null;
}

/**
 * A14: detach the occurrence `date` into a todo copy `copyId` with `schedule` (default: the
 * occurrence's own), plus its exdate (virtual) or the series' advance (current); the last occurrence
 * takes the change itself and drops its repeat (one UPDATE). The copy keeps the series' reminders,
 * converted with the user's `defaults` when `schedule` changes their kind (M5c A9, A2; the last
 * occurrence's own UPDATE likewise); the exdate or the advance stops the series' own fire for that
 * occurrence (Review Focus 4). Null when `date` is not an occurrence or the schedule is `none` (the
 * caller checks `validSchedule`). `headerSortKey` (ADR 0021): the holder's header key (a drop at a
 * place in the header), written on the copy or on the last occurrence's UPDATE.
 */
export function detachOccurrence(
  e: Repo,
  t: Task,
  o: { date?: string; copyId: string; schedule?: Schedule; today: number; defaults?: ReminderDefaults; headerSortKey?: string },
): Mutation[] | null {
  const r = resolve(t, o.date);
  if (r === undefined) return null;
  const { s, day } = r;
  const schedule = o.schedule ?? occurrenceSchedule(s, day);
  if (schedule.kind === "none") return null;
  const defaults = o.defaults ?? NO_DEFAULTS;
  const key = o.headerSortKey ?? "";
  if (day !== s.anchor) return [...copyOf(e, t, o.copyId, schedule, defaults, key), exdate(t, day)];
  const a = advance(e, t, s, notBefore(s, o.today));
  if (a === undefined) {
    const fields: TaskInit = { ...scheduleFields(schedule), ...NO_REPEAT };
    const paths = [...SCHEDULE_PATHS, ...REPEAT_PATHS];
    const reminders = remindersFor(t, schedule, defaults);
    if (reminders !== undefined) {
      fields.reminders = toPb(reminders);
      paths.push("reminders");
    }
    if (key !== "") {
      fields.headerSortKey = key;
      paths.push("header_sort_key");
    }
    return [updateTask(t, fields, paths)];
  }
  return [...copyOf(e, t, o.copyId, schedule, defaults, key), ...a.mutations];
}

/** A18 "All future" at a virtual occurrence: the rule ends the day before `date` (UNTIL, COUNT dropped; with its mode). Null at the current occurrence or a date that is not one. */
export function endBefore(t: Task, date: string): Mutation | null {
  const r = resolve(t, date);
  if (r === undefined || r.day === r.s.anchor) return null;
  const { count: _, ...rule } = r.s.rule;
  return updateTask(t, ruleFields(r.s, { ...rule, until: isoOfEpochDay(r.day - 1) }), RULE_PATHS);
}

/**
 * A7 / A8 / A27: set (or with `rrule` "" clear) the repeat. An undated task is dated `today`
 * (all-day; a backlog one becomes to-do, as `planner.Normalize`) and gets the user's `defaults` like
 * any first date (M5c A3, R19); the start snaps to the first rule date on or after it, keeping its
 * time of day and duration; `exdates` are cleared. Null when unchanged or invalid: not in the
 * subset, completion mode with a non-simple rule, or no rule date from the start on
 * (UNTIL before it). A subtask repeats as any task (ADR 0068).
 */
export function setRepeat(t: Task, o: { rrule: string; mode: RepeatMode; today: string; defaults?: ReminderDefaults }): Mutation | null {
  if (o.rrule === "") return t.rrule === "" ? null : updateTask(t, NO_REPEAT, REPEAT_PATHS);
  const rule = parseRule(o.rrule);
  if (rule === null || (o.mode === "completion" && !isSimple(rule))) return null;
  if (t.rrule === o.rrule && modeOf(t) === o.mode) return null;
  const current = scheduleOf(t);
  const undated = current.kind === "none";
  const shape = shapeOf(undated ? { kind: "allDay", start: o.today, end: o.today } : current);
  if (shape === undefined) return null;
  const first = matches(rule, shape.anchor, shape.anchor) ? shape.anchor : nextDate(rule, shape.anchor, shape.anchor);
  if (first === undefined || (rule.until !== undefined && first > epochDayOfIso(rule.until)!)) return null;
  const fields: TaskInit = {};
  const paths: string[] = [];
  if (undated || first !== shape.anchor) {
    const next = scheduleAt(shape, first);
    Object.assign(fields, scheduleFields(next));
    paths.push(...SCHEDULE_PATHS);
    if (t.status === TaskStatus.BACKLOG) {
      fields.status = TaskStatus.TODO;
      paths.push("status");
    }
    const reminders = remindersFor(t, next, o.defaults ?? NO_DEFAULTS);
    if (reminders !== undefined) {
      fields.reminders = toPb(reminders);
      paths.push("reminders");
    }
  }
  Object.assign(fields, { rrule: o.rrule, repeatMode: o.mode === "completion" ? PbRepeatMode.COMPLETION : PbRepeatMode.DUE, exdates: [] });
  paths.push(...REPEAT_PATHS);
  return updateTask(t, fields, paths);
}

const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];

/** The palette presets for a task (A23): `{preset, rrule}` built from its start on its wall clock (`today` when undated), every BY part written (A1); "none" only when it repeats. */
export function repeatPresets(t: Task, today: string): { preset: RepeatPreset; rrule: string }[] {
  const current = scheduleOf(t);
  const anchor = current.kind === "none" ? epochDayOfIso(today) : shapeOf(current)?.anchor;
  if (anchor === undefined) return [];
  const { month, day } = civilOfEpochDay(anchor);
  const out: { preset: RepeatPreset; rrule: string }[] = [
    { preset: "daily", rrule: formatRule({ freq: "daily", interval: 1 }) },
    { preset: "weekly", rrule: formatRule({ freq: "weekly", interval: 1, byDay: [weekdayOfEpochDay(anchor)] }) },
    { preset: "weekdays", rrule: formatRule({ freq: "weekly", interval: 1, byDay: WEEKDAYS }) },
    { preset: "monthly", rrule: formatRule({ freq: "monthly", interval: 1, monthDay: day }) },
    { preset: "yearly", rrule: formatRule({ freq: "yearly", interval: 1, month, monthDay: day }) },
  ];
  if (t.rrule !== "") out.push({ preset: "none", rrule: "" });
  return out;
}
